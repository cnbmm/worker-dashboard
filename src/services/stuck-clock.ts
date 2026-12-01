// ============================================================
// Worker Dashboard v5 — 卡点时钟服务层（H4 卡点超时识别 · 只读）
// ============================================================
// 立项来源：Issue #29【诏令·提案】H4「卡点超时升级链」（P0）。
//
// 职责边界（红线，与 #29 H4 / #25 R2 一致）：
//   ✅ 认出来：从 relay 审计日志识别「阻塞型失败之后无接续」的等待并**计时**
//   ✅ 说出来：归属等待类型 + 超时时长 + 可复核锚点 + 建议动作（人可读、可 grep）
//   ❌ 绝不自动催办 / 绝不自动升级（催办=写动作，升级=通知链，动作权归人工与审批闸）
//   ❌ 绝不发任何写请求、绝不伪造卡点（信号源不可用 → 显式报"取不到数"）
//
// 第一性原理：H4 痛点是「卡点没有时钟，等待没有出口」。时钟的**第一性需求**是
//   先让「等了多久、在等谁」可见（本模块），而不是先替人催办（另行授权立项）。
//
// 判定形态：**纯函数**（无网络、无副作用、可单测）——
//   evaluateStuck(rows, now) 吃审计行列表，产出超时卡点观测。
//   全部阈值与阻塞签名吃 src/config/stuck-task-rules.ts（唯一真源）。
// ============================================================

import {
  STUCK_RULES,
  STUCK_RULES_BY_ID,
  STUCK_SLA_MINUTES,
  STUCK_SLA_LABEL,
  type StuckWaitKind,
} from '@config/stuck-task-rules';
import type { RelayLogRow } from '@services/ops-signal';
import type { StuckObservation, StuckClock } from '@app-types/index';

/** 阻塞终态：判定为「失败/被拒」的 result 取值（正常成功行走不到卡点判定） */
export const STUCK_TERMINAL_RESULTS = ['reject', 'error', 'fail', 'failed'];

/** 是否阻塞型终态（大小写不敏感） */
export function isBlockingTerminal(result: unknown): boolean {
  const r = String(result ?? '').toLowerCase();
  return STUCK_TERMINAL_RESULTS.some((t) => r === t || r.includes(t));
}

/** 把审计行压成可匹配文本（与 ops-signal 同款：字段值文本，不含字段名） */
export function stuckHaystack(row: RelayLogRow): string {
  const parts = [row.action, row.result, row.reason, row.summary, row.from, row.target];
  return parts
    .filter((v) => v !== undefined && v !== null)
    .map((v) => String(v))
    .join(' \u0001 ')
    .toLowerCase();
}

/** 一行审计行命中的卡点规则 ID 列表（可能同时命中多条规则） */
export function matchStuckRules(row: RelayLogRow): string[] {
  const hay = stuckHaystack(row);
  const ids: string[] = [];
  for (const rule of STUCK_RULES) {
    const matched = rule.patterns.some((combo) => combo.every((sub) => hay.includes(sub.toLowerCase())));
    if (matched) ids.push(rule.id);
  }
  return ids;
}

/** 聚合键：同一 issue 优先；无 issue 时按 (from, action) 归并（同一个人在同一条通道上的等待） */
export function stuckKeyOf(row: RelayLogRow): string {
  const issue = row.issue;
  if (issue !== undefined && issue !== null && issue !== '') return `issue:${issue}`;
  return `actor:${String(row.from ?? 'unknown')}:${String(row.action ?? 'unknown')}`;
}

/** 时间戳解析（不可解析返回 NaN，由调用方决定丢弃/保留） */
function parseTime(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string' && raw) {
    const t = new Date(raw).getTime();
    return Number.isNaN(t) ? NaN : t;
  }
  if (raw instanceof Date) return raw.getTime();
  return NaN;
}

/** 分钟差（保留 1 位小数，UI 友好） */
function minutesBetween(fromMs: number, toMs: number): number {
  return Math.round((toMs - fromMs) / 6000) / 10;
}

/** 超时判据（二进制）：已等分钟数 ≥ 该等待类型的 SLA 阈值 */
export function isOverdue(waitKind: StuckWaitKind, waitedMinutes: number): boolean {
  return waitedMinutes >= STUCK_SLA_MINUTES[waitKind];
}

/**
 * 卡点时钟内核（纯函数）：审计行列表 → 超时卡点观测列表。
 *
 * 判定逻辑（全部建立在**有签名的事实**上，不猜测）：
 *   1. 对每个聚合键（issue / actor+action），按时间倒序取**最新一条**审计行；
 *   2. 该行必须是**阻塞型终态**（reject/error/fail），且命中**阻塞签名**（stuck-task-rules）；
 *   3. 从该行时间起计时至 `now`，超过该等待类型的 SLA 阈值 → 判为超时卡点。
 *
 * 为什么只取"最新一条"：若失败行之后已有更新行（成功或另一次尝试），说明等待已被接续，
 *   不构成"无接续的卡点" —— 宁可少报，不可把已恢复的任务报成卡点（误报比漏报更伤信任）。
 *
 * @param rows 审计行（已过窗口过滤）
 * @param now  当前时刻（epoch ms，注入以便单测）
 */
export function evaluateStuck(rows: RelayLogRow[], now = Date.now()): StuckObservation[] {
  // 1) 每键取最新一行
  const latest = new Map<string, RelayLogRow>();
  for (const row of rows) {
    const key = stuckKeyOf(row);
    const t = parseTime(row.created_at);
    const prev = latest.get(key);
    const prevT = prev ? parseTime(prev.created_at) : -Infinity;
    // 无时间的行不参与"最新"竞争（不能证明它是最近的，丢弃以免误报）
    if (Number.isNaN(t)) continue;
    if (!prev || Number.isNaN(prevT) || t > prevT) latest.set(key, row);
  }

  const out: StuckObservation[] = [];
  for (const row of latest.values()) {
    // 2) 必须是阻塞型终态
    if (!isBlockingTerminal(row.result)) continue;
    const ruleIds = matchStuckRules(row);
    if (ruleIds.length === 0) continue;

    const startedAt = parseTime(row.created_at);
    const waitedMinutes = minutesBetween(startedAt, now);

    for (const ruleId of ruleIds) {
      const rule = STUCK_RULES_BY_ID[ruleId];
      if (!rule) continue;
      // 3) 超时判据（二进制：达阈值即报，未达不报）
      if (!isOverdue(rule.waitKind, waitedMinutes)) continue;

      const issue = row.issue !== undefined && row.issue !== null && row.issue !== '' ? Number(row.issue) : undefined;
      out.push({
        id: String(row._id || `${ruleId}-${row.created_at}`),
        ruleId,
        label: rule.label,
        waitingOn: rule.waitingOn,
        waitKind: rule.waitKind,
        slaLabel: STUCK_SLA_LABEL[rule.waitKind],
        slaMinutes: STUCK_SLA_MINUTES[rule.waitKind],
        waitedMinutes,
        isOverdue: true,
        reason: rule.reason,
        suggestion: rule.suggestion,
        anchors: {
          issueNo: Number.isFinite(issue) ? issue : undefined,
          buildSn: typeof row.target === 'string' ? row.target : undefined,
          logId: row._id,
          excerpt: String(row.reason || row.summary || '').slice(0, 160),
        },
        actor: String(row.from || '未知'),
        action: String(row.action || 'unknown'),
        result: String(row.result || 'unknown'),
        sinceAt: new Date(startedAt).toISOString(),
        raw: row as unknown as Record<string, unknown>,
      });
    }
  }

  // 等得最久的排最前（时钟的第一性用途：谁等最久先看谁）
  return out.sort((a, b) => b.waitedMinutes - a.waitedMinutes);
}

/** 按等待类型计数（UI 概览用，顺序稳定便于断言） */
export function countByWaitKind(obs: StuckObservation[]): Record<StuckWaitKind, number> {
  const base: Record<StuckWaitKind, number> = { dispatch: 0, human: 0, review: 0 };
  for (const o of obs) base[o.waitKind] = (base[o.waitKind] || 0) + 1;
  return base;
}

/**
 * 卡点时钟快照（**只读**）。
 *
 * 与 fetchOpsSignalScan 共用同一只读数据源（relay /relay/log）与窗口口径，
 * 但**不合并**为一次调用：本函数可被独立测试与独立渲染，
 * 且明确自带 `available` 三态（防把"取不到数"渲染成"0 条卡点"）。
 */
export function buildStuckClock(params: {
  available: boolean;
  rows: RelayLogRow[];
  scannedRows: number;
  totalRows: number;
  hours: number;
  now?: number;
  error?: string;
}): StuckClock {
  const now = params.now ?? Date.now();
  const observations = params.available ? evaluateStuck(params.rows, now) : [];
  return {
    available: params.available,
    hours: params.hours,
    scannedRows: params.scannedRows,
    totalRows: params.totalRows,
    observations,
    byWaitKind: countByWaitKind(observations),
    fetchedAt: new Date(now).toISOString(),
    error: params.error,
  };
}
