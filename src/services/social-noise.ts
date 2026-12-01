// ============================================================
// Worker Dashboard v5 — 社交噪音治理服务层（Issue #28 F5 · 判定内核纯函数）
// ============================================================
// 职责边界（红线，与 ops-signal.ts 同源纪律 + 提案 §三 R2）：
//   ✅ 判定：给定「候选发言 + 当日用量」，按 SOCIAL_NOISE_RULES 给出 allow/deny 与逐条理由
//   ✅ 解释：拒绝也必须带可复核理由（不制造"没看见"，不静默丢弃）
//   ❌ 绝不代发 / 代删任何发言（动作权归发言方；本模块零网络、零写动作）
//   ❌ 绝不改 @ 纪律（社交层零裸 @ 是提案硬边界，本模块不引入任何 @ 触发）
//   ❌ 绝不静默：deny 必须返回 reasons，调用方可留痕
//
// 定位：这是**第一道语义闸**（有没有信息量）；relay-gateway 侧的「条/小时/人」硬限
//   （RATE.journal/dm/social）是**第二道机械闸**，两者互补，不互相替代。
//
// 判定内核 evaluateSocialUtterance() 是**纯函数**：
//   无网络、无副作用、无全局状态 —— 输入相同则输出相同，可直接单测/对抗式验收。
//   全部阈值与文案吃 src/config/social-noise-rules.ts（唯一真源）。
// ============================================================

import {
  SOCIAL_ADMIN_EXEMPT,
  SOCIAL_NOISE_LIMITS,
  SOCIAL_NOISE_RULES_BY_ID,
  SOCIAL_QUIET_HOURS,
  type QuietHours,
  type SocialDailyUsage,
  type SocialDenyReason,
  type SocialUtteranceKind,
  type SocialVerdict,
} from '@config/social-noise-rules';

/** 候选发言（判定输入） */
export interface SocialUtterance {
  /** 发言者工号/ID（用于 admin 豁免判定） */
  from: string;
  /** 发言类型 —— 决定适用哪组频控与锚点要求 */
  kind: SocialUtteranceKind;
  /** 正文（用于空话 / 超长 / 锚点检测） */
  body: string;
  /**
   * 可复核锚点（话题/播报/求助必需）：issue 号 / build sn / 台账条目等，
   * 形如 `#28`、`build cnb-abc-1k29it117`、`CASEBOOK frontend #12`。
   * 空数组或无有效锚点 → 命中 missing_anchor。
   */
  anchors?: string[];
  /** 判定时刻的北京时间小时（0~23，缺省由 nowBeijingHour() 取） */
  beijingHour?: number;
  /** 安静时段覆盖（缺省吃配置 SOCIAL_QUIET_HOURS；供评测/单测注入，不改变线上语义） */
  quietHours?: QuietHours;
}

/** 单条拒绝理由（带规则原文，人可读、可 grep） */
export interface SocialDenial {
  id: SocialDenyReason;
  label: string;
  reason: string;
  suggestion: string;
}

/** 判定结论 */
export interface SocialDecision {
  verdict: SocialVerdict;
  /** 拒绝理由逐条（allow 时为空数组） */
  denials: SocialDenial[];
  /** 是否 admin 豁免（true 时跳过每日条数闸，仅保留内容硬约束） */
  adminExempt: boolean;
  /** 本条的噪音归类（供 UI/日志展示） */
  kind: SocialUtteranceKind;
}

// ---------- 锚点识别（防"装饰性规则"：必须真的能认出真实锚点） ----------

/**
 * 有效锚点的判定：正文里出现「可回溯到台账/工单/构建」的引用即算。
 * 口径（CASEBOOK「必须有一条『规则存在 → 真实样本命中』的成对断言」）：
 *   - `#<数字>`：issue/PR 号（如 #28、#12）；
 *   - `build <sn>` / `构建 <sn>`：构建号；
 *   - `CASEBOOK <域> #<n>`：经验卡定位；
 *   - 显式传入的 anchors 数组里非空字符串也算。
 * 只认"能拿去回查"的形态，不认自说自话的形容词。
 */
export const ANCHOR_PATTERNS: RegExp[] = [
  /#\d+/, // issue / PR 号
  /build[\s:：]*[a-z0-9][a-z0-9-]{3,}/i, // 构建 sn（cnb- 前缀形态）
  /构建[\s:：]*[a-z0-9][a-z0-9-]{3,}/i,
  /casebook\s+[a-z-]+\s*#\d+/i, // CASEBOOK 域 #n
  /\bT-\d{3,}\b/i, // 台账任务号
];

/** 正文是否含真实锚点（纯函数） */
export function hasRealAnchor(utterance: Pick<SocialUtterance, 'body' | 'anchors'>): boolean {
  const explicit = (utterance.anchors || []).some((a) => typeof a === 'string' && a.trim().length > 0);
  if (explicit) return true;
  const body = String(utterance.body || '');
  return ANCHOR_PATTERNS.some((re) => re.test(body));
}

/** 需要挂锚点的发言类型（话题/播报/求助；纯问候反过来要求"无锚点才算纯问候"） */
export const ANCHOR_REQUIRED_KINDS: readonly SocialUtteranceKind[] = ['topic', 'report', 'help'];

/** 北京小时（UTC+8）—— 仓库全站时间基准，与 utils/format.ts 同源 */
export function nowBeijingHour(now = Date.now()): number {
  return new Date(now + 8 * 3600_000).getUTCHours();
}

/** 是否落在安静时段（北京时间小时；支持跨零点区间；未启用恒 false） */
export function inQuietHours(hour: number, q = SOCIAL_QUIET_HOURS): boolean {
  if (!q.enabled) return false;
  const h = ((hour % 24) + 24) % 24;
  if (q.start === q.end) return false;
  if (q.start < q.end) return h >= q.start && h < q.end;
  return h >= q.start || h < q.end; // 跨零点，如 23→7
}

/** 是否享 admin 广播豁免（提案 §二 F5：「admin 广播例外」） */
export function isAdminExempt(from: string): boolean {
  const id = String(from || '').trim().toLowerCase();
  return SOCIAL_ADMIN_EXEMPT.some((a) => a.toLowerCase() === id);
}

function denial(id: SocialDenyReason): SocialDenial {
  const rule = SOCIAL_NOISE_RULES_BY_ID[id];
  return { id, label: rule.label, reason: rule.reason, suggestion: rule.suggestion };
}

/**
 * 判定内核（纯函数）：候选发言 + 当日用量 → 放行/拒绝（附逐条理由）。
 *
 * 判定顺序（先内容后额度，理由更具体优先）：
 *   ① 空话 → empty_body；② 超长 → body_too_long；
 *   ③ 需锚点类型缺锚点 → missing_anchor；
 *   ④ 安静时段 → quiet_hours（admin 豁免）；
 *   ⑤ 每日总条数 → daily_cap_exceeded（admin 豁免）；
 *   ⑥ 纯问候条数 → greeting_cap_exceeded。
 *
 * admin 豁免只放行「条数/时段」闸，**内容硬约束（空话/超长/缺锚点）对他同样生效**
 * —— 豁免的是"发言额度"，不是"发言质量"（防 admin 用广播权灌水）。
 */
export function evaluateSocialUtterance(
  utterance: SocialUtterance,
  usage: SocialDailyUsage,
): SocialDecision {
  const kind = utterance.kind;
  const body = String(utterance.body || '');
  const adminExempt = isAdminExempt(utterance.from);
  const denials: SocialDenial[] = [];

  // ① 空话无正文
  if (body.trim().length === 0) {
    denials.push(denial('empty_body'));
  }

  // ② 正文超长
  if (body.length > SOCIAL_NOISE_LIMITS.maxBodyChars) {
    denials.push(denial('body_too_long'));
  }

  // ③ 需锚点类型缺锚点
  if (ANCHOR_REQUIRED_KINDS.includes(kind) && !hasRealAnchor(utterance)) {
    denials.push(denial('missing_anchor'));
  }

  // ④ 安静时段（admin 豁免）
  if (!adminExempt) {
    const hour = utterance.beijingHour ?? nowBeijingHour();
    if (inQuietHours(hour, utterance.quietHours ?? SOCIAL_QUIET_HOURS)) denials.push(denial('quiet_hours'));

    // ⑤ 每日总条数（admin 豁免）
    if ((usage.total || 0) >= SOCIAL_NOISE_LIMITS.dailyCapTotal) {
      denials.push(denial('daily_cap_exceeded'));
    }

    // ⑥ 纯问候条数
    if (kind === 'greeting' && (usage.greetings || 0) >= SOCIAL_NOISE_LIMITS.dailyCapGreeting) {
      denials.push(denial('greeting_cap_exceeded'));
    }
  }

  return {
    verdict: denials.length === 0 ? 'allow' : 'deny',
    denials,
    adminExempt,
    kind,
  };
}

/**
 * 从**已发发言**列表回算当日用量（纯函数）。
 * 口径：按北京时间**当日**（00:00 起）切窗口；greeting 计数只认 kind==='greeting'。
 * `beijingDayKey()` 是当日口径真源，与全站时间基准一致。
 */
export function beijingDayKey(createdAt: string | number | Date, now = Date.now()): string {
  const t = createdAt instanceof Date ? createdAt.getTime() : new Date(createdAt).getTime();
  const base = Number.isNaN(t) ? now : t;
  return new Date(base + 8 * 3600_000).toISOString().slice(0, 10);
}

/** 当日北京时间起始毫秒（用于窗口过滤） */
export function beijingDayStartMs(now = Date.now()): number {
  const key = beijingDayKey(now, now); // YYYY-MM-DD（北京）
  // 北京当日 00:00 = UTC 前一日 16:00
  return Date.parse(`${key}T00:00:00Z`) - 8 * 3600_000;
}

/** 已发发言（回算用量用的最小形态） */
export interface SentUtterance {
  from: string;
  kind: SocialUtteranceKind;
  createdAt: string | number | Date;
}

/**
 * 统计某发言者当日用量（纯函数）。
 * 关键：**被拒发言也应计入 usage.total**（防撞库刷量，对齐 relay countRecent 口径），
 * 调用方把已发 + 已拒一起喂进来即可。
 */
export function computeDailyUsage(
  sent: readonly SentUtterance[],
  from: string,
  now = Date.now(),
): SocialDailyUsage {
  const dayStart = beijingDayStartMs(now);
  let total = 0;
  let greetings = 0;
  for (const item of sent) {
    if (item.from !== from) continue;
    const t = item.createdAt instanceof Date ? item.createdAt.getTime() : new Date(item.createdAt).getTime();
    if (Number.isNaN(t) || t < dayStart) continue;
    total += 1;
    if (item.kind === 'greeting') greetings += 1;
  }
  return { total, greetings };
}

/** 仅用于隔离测试：标记本模块为纯判定模块（零网络、零写动作，可单测） */
export const __pureModule = true;
