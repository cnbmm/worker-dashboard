// ============================================================
// Worker Dashboard v5 — 分级自治审批闸数据层（F-G1）
// ============================================================
// 职责：把「外部来源的指令/授权」中命中必人工清单的动作，聚合为**可批、可拦、
//       可留痕**的审批队列，并只提供「批准 / 驳回」两个写动作。
//
// 红线（本层强制）：
//   1. 复用既有数据源：inbox（status=needs_human / 命中规则）+ wake-queue；
//      **不新建后端集合**，写操作沿用既有 inbox PATCH 规约。
//   2. 本层**绝不自动执行**被拦动作 —— 只改任务状态 + 记留痕，
//      放行后的实际执行仍由原链路（工人/编排）负责。
//   3. 判定只吃 src/config/needs-human-rules.ts（必人工清单唯一真源）。
//   4. 凭证走既有 X-API-Secret 请求头（api-client 拦截器），不落 URL。
//
// 后端接口约定（如未部署，前端按 needs_human 为空安全降级，不伪造数据）：
//   GET  ?action=needs-human[&status=needs_human|all][&limit=N]
//        → { ok, items|messages|data: InboxMessage[], total|needsHumanCount? }
//   POST ?action=inbox-patch   body { id, status, result }
//        → { ok, ... }（沿用 SKILL.md 既有 PATCH /inbox/{id} 规约）
// ============================================================

import { apiClient } from '@services/api-client';
import {
  evaluateNeedsHuman,
  NEEDS_HUMAN_RULES_BY_ID,
  type NeedsHumanRuleId,
} from '@config/needs-human-rules';
import type { ApprovalDecision, ApprovalItem, ApprovalQueue } from '@app-types/index';

/** 未处置任务的 SLA 窗口（分钟）——超期在 UI 高亮，但**不自动放行** */
export const NEEDS_HUMAN_SLA_MINUTES = 120;

/** inbox 原始消息（后端字段，保持宽松以兼容字段演进） */
interface InboxMessage {
  _id?: string;
  id?: string;
  to?: string;
  toName?: string;
  from?: string;
  fromName?: string;
  subject?: string;
  body?: string;
  result?: string;
  status?: string;
  priority?: string | number;
  created_at?: string;
  createdAt?: string;
  updated_at?: string;
  needs_human?: boolean;
  needsHuman?: boolean;
  tags?: string[];
  [key: string]: unknown;
}

const V5_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

/**
 * 归一化时间戳：后端可能返回 ISO / `YYYY-MM-DD HH:mm:ss` / 毫秒数字。
 * 统一产出可供 dayjs 解析的 ISO 串；不可解析时回退当前时间并在 UI 标注。
 */
function normalizeTimestamp(raw: unknown): string {
  if (typeof raw === 'number') return new Date(raw).toISOString();
  if (typeof raw === 'string' && raw) {
    if (V5_TIMESTAMP_RE.test(raw)) {
      // 无时区后缀的 `YYYY-MM-DD HH:mm:ss` 按 UTC 解析会偏移 8 小时，
      // 显式补 Z 前先把空格换成 T；带时区的原样返回
      return /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : raw.replace(' ', 'T') + 'Z';
    }
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

/** 是否被后端标记为 needs_human（status=needs_human 或显式布尔标记） */
function isFlagged(raw: InboxMessage): boolean {
  if (raw.needs_human === true || raw.needsHuman === true) return true;
  return String(raw.status || '').toLowerCase() === 'needs_human';
}

/** 消息 → 审批条目；**不命中且未标记**时返回 null（= 不进闸，仍走自动通道） */
export function toApprovalItem(raw: InboxMessage): ApprovalItem | null {
  const subject = String(raw.subject || '');
  const body = raw.body ? String(raw.body) : undefined;
  const result = raw.result ? String(raw.result) : undefined;

  const verdict = evaluateNeedsHuman({
    flagged: isFlagged(raw),
    subject,
    body,
    result,
  });

  // 对抗式验收关键点：不命中清单 → 必须返回 null，绝不能被闸兜住
  if (!verdict.needsHuman) return null;

  const id = String(raw._id || raw.id || '');
  if (!id) return null;

  const createdAt = normalizeTimestamp(raw.created_at || raw.createdAt);
  const slaDueAt = new Date(
    new Date(createdAt).getTime() + NEEDS_HUMAN_SLA_MINUTES * 60_000,
  ).toISOString();

  const ruleId = (verdict.rule?.id || 'escalation_card') as NeedsHumanRuleId;
  const rule = NEEDS_HUMAN_RULES_BY_ID[ruleId];

  return {
    id,
    workerId: String(raw.to || ''),
    workerName: String(raw.toName || raw.to || '未知工人'),
    subject: subject || '(无标题任务)',
    body,
    ruleId,
    ruleLabel: rule?.label || '未知规则',
    ruleReason: rule?.reason || '',
    ruleIds: verdict.rules.map((r): string => r.id),
    matchedBy: verdict.matchedBy,
    createdAt,
    slaDueAt,
    slaRemainingMinutes: Math.round(
      (new Date(slaDueAt).getTime() - Date.now()) / 60_000,
    ),
  };
}

/** 从后端响应里取出列表（兼容 items / messages / data 三种字段命名） */
function pickList(raw: Record<string, unknown>): InboxMessage[] {
  const candidate = raw.items || raw.messages || raw.data || raw.list;
  if (Array.isArray(candidate)) return candidate as InboxMessage[];
  if (candidate && typeof candidate === 'object') return Object.values(candidate) as InboxMessage[];
  return [];
}

/** 从后端响应里取出「needs_human 权威条数」（对账断言用） */
function pickBackendCount(raw: Record<string, unknown>, fallback: number): number {
  for (const key of ['needsHumanCount', 'needs_human_count', 'total']) {
    const v = raw[key];
    if (v !== undefined && v !== null && !Number.isNaN(Number(v))) return Number(v);
  }
  return fallback;
}

export const approvalApi = {
  /**
   * 拉取审批闸队列。
   *
   * 说明：这是**只读**聚合 —— 命中判定在前端按必人工清单复核一遍，
   * 后端已标记 needs_human 的即便文本未命中关键词也照样入闸（标记为权威）。
   */
  async getQueue(params?: { limit?: number }): Promise<ApprovalQueue> {
    const limit = params?.limit ?? 100;
    const res = await apiClient.get<Record<string, unknown>>('needs-human', {
      status: 'needs_human',
      limit,
    });

    // 后端未部署该 action 时：success=false / data 为空 —— 安全降级为空队列，
    // 绝不本地编造待办（防止「界面看起来完成」）
    if (!res.success || !res.data) {
      return { items: [], backendNeedsHumanCount: 0, fetchedAt: new Date().toISOString() };
    }

    const list = pickList(res.data);
    const items = list
      .map(toApprovalItem)
      .filter((v): v is ApprovalItem => v !== null);

    return {
      items,
      // 对账口径：后端权威条数优先，缺省回退为前端判定条数
      backendNeedsHumanCount: pickBackendCount(res.data, items.length),
      fetchedAt: new Date().toISOString(),
    };
  },

  /**
   * 处置：批准 / 驳回。**只改状态 + 留痕，绝不触发被拦动作的执行。**
   *
   * - 批准 → status=approved（放行，交回原链路执行）
   * - 驳回 → status=rejected（任务终止，留原因）
   * 留痕字段写入 result（既有 inbox PATCH 规约里的自由文本字段），
   * 形如 `[审批闸] 批准 by <人> at <北京时间>`，任何人可在 inbox 回查。
   */
  async decide(payload: {
    id: string;
    decision: ApprovalDecision;
    /** 批准/驳回人（必填，留痕主体，缺省不应写操作） */
    decidedBy: string;
    note?: string;
    /** 后端原始状态（用于 PATCH 幂等回执展示） */
    currentStatus?: string;
  }): Promise<ApprovalItem['outcome']> {
    const decidedBy = payload.decidedBy?.trim();
    if (!decidedBy) {
      throw new Error('审批留痕缺少操作人身份，已拒绝执行（请先配置管理员身份/API Secret）');
    }

    const targetStatus = payload.decision === 'approve' ? 'approved' : 'rejected';
    const timestamp = new Date().toISOString();
    const stamp = `[审批闸] ${payload.decision === 'approve' ? '批准' : '驳回'} by ${decidedBy} at ${timestamp}`;
    const result = payload.note ? `${stamp}\n理由: ${payload.note}` : stamp;

    const res = await apiClient.post<Record<string, unknown>>('inbox-patch', {
      id: payload.id,
      status: targetStatus,
      result,
      // 留痕结构化字段：便于后端/审计按字段检索，而非只靠 result 文本
      decidedBy,
      decidedAt: timestamp,
      decision: payload.decision,
    });

    if (!res.success) {
      throw new Error(res.error || '审批处置失败，请重试');
    }

    return {
      status: targetStatus,
      decision: payload.decision,
      decidedBy,
      decidedAt: timestamp,
      note: payload.note,
    };
  },
};
