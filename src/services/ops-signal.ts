// ============================================================
// Worker Dashboard v5 — 运维信号服务层（G1 缺口检测 · 只读）
// ============================================================
// 职责边界（红线，与 AGENTS.md 红线 6 / Issue #25 R2 一致）：
//   ✅ 认出来：从可观测信号源（relay 审计日志 / 评论体）识别缺口签名
//   ✅ 说出来：归类 + 给可复核锚点 + 给建议动作（人可读、可 grep）
//   ❌ 绝不代持权身份补发（补发 = 持权高危动作，动作权归人工/审批闸）
//   ❌ 绝不自动重试（Issue #25 R2：自动补发死循环烧预算，硬限 ≤2 次/24h 须先落闸）
//   ❌ 绝不伪造数据（信号源不可用时返回空 + 明确说明，不假装"一切正常"）
//
// 数据源：relay-gateway `GET /relay/log`（**只读**，审计集合 cnb_relay_log）
//   实测（2026-09-12）：`GET /relay/log?limit=N` → { ok, data: [{_id, created_at,
//   from, action, result, reason, issue, summary, ...}], total }
//   —— 与 /digest 同源同集合，无需新增后端接口、无需浏览器凭证。
//
// 判定内核 evaluateOpsSignal() 是**纯函数**（无网络、无副作用、可单测），
// 全部判定规则吃 src/config/ops-signal-rules.ts（唯一真源）。
// ============================================================

import { apiClient } from '@services/api-client';
import platform from '../../config/platform.json';
import {
  OPS_SIGNAL_RULES,
  OPS_SIGNAL_RULES_BY_ID,
  OPS_SIGNAL_DEFAULT_HOURS,
  OPS_SIGNAL_MAX_HOURS,
  type OpsSignalGroup,
  type OpsSignalId,
} from '@config/ops-signal-rules';
import { buildStuckClock } from '@services/stuck-clock';
import type { OpsSignal, OpsSignalScan } from '@app-types/index';

/** relay-gateway 审计日志单条（字段宽松兼容演进） */
export interface RelayLogRow {
  _id?: string;
  latency_ms?: number;
  created_at?: string;
  from?: string;
  target?: string | null;
  action?: string;
  result?: string;
  reason?: string;
  issue?: number | string | null;
  summary?: string;
  status?: number;
  /** G0（Issue #36 §2.1）：派发侧透传的「替我上班」布尔位，缺省即只读 */
  work_mode?: boolean;
  [key: string]: unknown;
}

/** relay-gateway 基址（与 issue-comments 服务同一真源 config/platform.json） */
export const RELAY_BASE = platform.urls.workerDashboardGateway;

/** 巡检拉取条数（服务端硬限 100，超出会被静默夹断） */
export const RELAY_LOG_LIMIT = 100;

/** 服务端硬限（与 relay-gateway `/log` 的 Math.min(...,100) 对齐） */
export const RELAY_LOG_LIMIT_MAX = 100;

/**
 * 把一条审计行压成「可匹配文本」。
 * 关键：**必须把 reason/summary/result 一起纳入**——缺口签名常出现在 reason 里
 * （实测：`"from \"CodeBuddy\" not registered"`、`"speak_channel not allowed: local"`）。
 * 只匹配 action 会漏掉全部失败因，等于没检测。
 */
export function rowToHaystack(row: RelayLogRow): string {
  // G0（Issue #36 §2.1）：派发侧透传的 work_mode 布尔位落进审计行后，消费侧才能复核。
  // 关键口径（防误报风暴）：**只有失败行才把 work_mode:false 拼成签名**——
  // 只读通道（journal 简报 / 公告跟帖）本就该是 work_mode:false 且 result=success，
  // 若不加 result 条件，全部正常只读行都会被判成"带权失配"（狼来了，比漏报更伤信任）。
  // 判据：work_mode === false 且该行是失败（error/reject）→ 才算带权失配证据。
  const isFailure = row.result === 'error' || row.result === 'reject';
  const workModePart = row.work_mode === false && isFailure ? 'work_mode false' : undefined;
  const parts = [row.action, row.result, row.reason, row.summary, row.from, row.target, workModePart];
  return parts
    .filter((v) => v !== undefined && v !== null)
    .map((v) => String(v))
    .join(' \u0001 ')
    .toLowerCase();
}

/**
 * 判定内核（纯函数）：一条审计行 → 命中的信号规则列表（可能同时命中多条）。
 *
 * 命中口径：规则的 `patterns` 里**任一组合**的全部子串都出现 → 命中该规则。
 * 用「组合（逻辑与）」而不是单关键词，是为了压住误报——403 单独出现不算，
 * 必须与 `repo-code:rw` / `permission to push` 语境同现。
 */
export function matchOpsRules(haystack: string, action?: string): OpsSignalId[] {
  const hits: OpsSignalId[] = [];
  for (const rule of OPS_SIGNAL_RULES) {
    // 构建失败类信号只对「构建结果行」生效，避免评论内容里出现 result=error 就误判
    if (rule.id === 'build_failed' && action !== undefined && action !== 'build' && action !== 'push') {
      continue;
    }
    const matched = rule.patterns.some((combo) => combo.every((sub) => haystack.includes(sub.toLowerCase())));
    if (matched) hits.push(rule.id);
  }
  return hits;
}

/** 北京时间（UTC+8）口径：仓库全站时间基准，与 utils/format.ts 同源 */
export function toBeijingIso(raw: unknown): string {
  if (typeof raw === 'number') return new Date(raw).toISOString();
  if (typeof raw === 'string' && raw) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

/** 审计行 → 巡检信号（未命中任何规则时返回空数组，绝不凑数） */
export function toOpsSignals(row: RelayLogRow): OpsSignal[] {
  const haystack = rowToHaystack(row);
  const ids = matchOpsRules(haystack, row.action);
  if (ids.length === 0) return [];

  const createdAt = toBeijingIso(row.created_at);
  const issue = row.issue !== undefined && row.issue !== null && row.issue !== '' ? Number(row.issue) : undefined;

  return ids.map((id) => {
    const rule = OPS_SIGNAL_RULES_BY_ID[id];
    return {
      id: String(row._id || `${id}-${createdAt}`),
      signalId: id,
      group: rule.group,
      label: rule.label,
      reason: rule.reason,
      suggestion: rule.suggestion,
      // 可复核锚点：没有锚点的告警 = 新的考古（E2/E4 复发）
      anchors: {
        issueNo: Number.isFinite(issue) ? issue : undefined,
        buildSn: typeof row.target === 'string' ? row.target : undefined,
        logId: row._id,
        excerpt: String(row.reason || row.summary || '').slice(0, 160),
      },
      actor: String(row.from || '未知'),
      action: String(row.action || 'unknown'),
      result: String(row.result || 'unknown'),
      createdAt,
      raw: row as unknown as Record<string, unknown>,
    };
  });
}

/** 从 relay 响应里取出审计行列表（兼容 data / rows / list 三种形态） */
export function pickRows(raw: Record<string, unknown>): RelayLogRow[] {
  const candidate = raw.data || raw.rows || raw.list;
  if (Array.isArray(candidate)) return candidate as RelayLogRow[];
  if (candidate && typeof candidate === 'object') return Object.values(candidate) as RelayLogRow[];
  return [];
}

/** 窗口过滤（纯函数）：只保留窗口内的行；无时间字段的行**保留**（宁可多报不可漏报） */
export function filterByWindow(rows: RelayLogRow[], hours: number, now = Date.now()): RelayLogRow[] {
  const since = now - clampHours(hours) * 3600_000;
  return rows.filter((row) => {
    if (!row.created_at) return true;
    const t = new Date(row.created_at).getTime();
    if (Number.isNaN(t)) return true;
    return t >= since;
  });
}

/** 窗口夹紧（服务端 /digest 硬限 168h，超出会被静默夹断 → 前端先夹，口径可见） */
export function clampHours(hours: number): number {
  if (!Number.isFinite(hours) || hours <= 0) return OPS_SIGNAL_DEFAULT_HOURS;
  return Math.min(hours, OPS_SIGNAL_MAX_HOURS);
}

/** 按信号类型计数（UI 概览用；顺序稳定，便于断言） */
export function countBySignal(signals: OpsSignal[]): Record<OpsSignalId, number> {
  const base = {} as Record<OpsSignalId, number>;
  for (const rule of OPS_SIGNAL_RULES) base[rule.id] = 0;
  for (const s of signals) base[s.signalId] = (base[s.signalId] || 0) + 1;
  return base;
}

/** 按归类计数（G0/G1 分流展示） */
export function countByGroup(signals: OpsSignal[]): Record<OpsSignalGroup, number> {
  const base: Record<OpsSignalGroup, number> = { g1_selfheal: 0, g0_contract: 0 };
  for (const s of signals) base[s.group] = (base[s.group] || 0) + 1;
  return base;
}

/**
 * 拉取巡检快照（**只读**）。
 *
 * 安全降级（绝不伪造"一切正常"）：
 *   - relay 不可达 / ok:false → 返回 available:false + 明确 error 文案，signals 为空数组；
 *   - UI 必须把 available:false 渲染成「巡检不可用」，**不是**「0 条缺口」。
 *     这两种语义混淆就是 CASEBOOK frontend #8 的「取不到数等于没验收」换个马甲复发。
 */
export async function fetchOpsSignalScan(params?: { hours?: number }): Promise<OpsSignalScan> {
  const hours = clampHours(params?.hours ?? OPS_SIGNAL_DEFAULT_HOURS);
  const url = `${RELAY_BASE}/relay/log?limit=${RELAY_LOG_LIMIT}`;

  let raw: Record<string, unknown>;
  try {
    const resp = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' } });
    if (!resp.ok) {
      return unavailable(hours, `relay 审计日志不可用：HTTP ${resp.status}`);
    }
    raw = (await resp.json()) as Record<string, unknown>;
  } catch (e: unknown) {
    return unavailable(hours, `relay 审计日志不可用：${e instanceof Error ? e.message : String(e)}`);
  }

  if (raw?.ok === false) {
    return unavailable(hours, `relay 审计日志返回失败：${String(raw.error || 'unknown')}`);
  }

  const allRows = pickRows(raw);
  const rows = filterByWindow(allRows, hours);
  const signals = rows.flatMap(toOpsSignals).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  // H4 卡点时钟：与缺口信号**共用同一次只读拉取**（零额外请求），
  // 口径独立（卡点≠缺口：缺口是"失败了"，卡点是"失败了且等了很久没人接"）。
  const stuck = buildStuckClock({ available: true, rows, scannedRows: rows.length, totalRows: allRows.length, hours });

  return {
    available: true,
    hours,
    scannedRows: rows.length,
    totalRows: allRows.length,
    signals,
    bySignal: countBySignal(signals),
    byGroup: countByGroup(signals),
    stuck,
    fetchedAt: new Date().toISOString(),
  };
}

/** 不可用态（明确的"取不到数"，与"0 条缺口"严格区分） */
function unavailable(hours: number, error: string): OpsSignalScan {
  return {
    available: false,
    hours,
    scannedRows: 0,
    totalRows: 0,
    signals: [],
    bySignal: countBySignal([]),
    byGroup: countByGroup([]),
    // 卡点时钟同为不可用：取不到数绝不被渲染成"0 条卡点"（与缺口同款三态纪律）
    stuck: buildStuckClock({ available: false, rows: [], scannedRows: 0, totalRows: 0, hours, error }),
    fetchedAt: new Date().toISOString(),
    error,
  };
}

/** 仅用于隔离测试：把 apiClient 是否被误用暴露出来（本服务**不应**走云函数） */
export const __usesApiClient = Boolean(apiClient);
