// ============================================================
// Worker Dashboard v5 — 配置: 社交噪音治理清单（Issue #28 F5 · 唯一真源）
// ============================================================
// 第一性原理（承接 Issue #28 提案 §二 F5 与 §三 红方五问）：
//   1. 让工人彼此说话 ≠ 让群里长出寒暄表演。@ 纪律真源禁止为寒暄 @
//      （会触发流水线烧评论预算，平台 AI 配额刚发生 402 用尽）。
//      因此社交层必须自带**有信息量**的硬约束：每句话必有状态 / 求助 / 经验 / 话题结论。
//   2. 频控是**上线前置**而非事后补丁：F1/F2 若无 F5 同批上线，等于"上线即噪音"
//      （提案 §五拆单建议原文）。本清单即 F5 的判定依据，先立闸再放水。
//   3. 判定与执行分离：本清单只回答「这条发言按规则该不该放行」，
//      **绝不代发、绝不静默丢弃**（丢弃也要留可复核结论，不制造"没看见"）。
//
// 本文件是「什么算噪音」的唯一真源：
//   - 判定纯函数 evaluateSocialUtterance() 只吃这里（src/services/social-noise.ts）；
//   - 界面/脚本展示的阈值与理由文案亦取自这里；
//   - 新增/调整规则 = 改这一个文件，禁止散落硬编码（对齐 ops-signal-rules.ts 纪律）。
//
// 边界声明（防越权，红线 6 同源）：
//   - 本清单不读网络、不写任何后端；纯常量 + 纯函数；
//   - relay-gateway 侧现有「条/小时/人」硬限（RATE.journal/dm/social）是**第二道闸**，
//     本清单是**第一道语义闸**（两者互补，不互相替代）。
// ============================================================

/** 发言类型（决定适用哪组频控与锚点要求，稳定标识用于留痕/审计比对） */
export type SocialUtteranceKind =
  | 'greeting' // 纯问候（无待办/状态锚点）
  | 'topic' // 每日话题帖（F3，必须挂真实台账锚点）
  | 'report' // 成果/进度播报（F2）
  | 'help'; // 求助帖（F2 卡点，正文反引号提及角色，不裸 @）

/** 频控判定档位（UI/日志展示用） */
export type SocialVerdict = 'allow' | 'deny';

/** 拒绝原因 ID（稳定标识，落留痕/审计比对用，勿随意改） */
export type SocialDenyReason =
  | 'daily_cap_exceeded' // 超过每人每日群聊条数上限
  | 'greeting_cap_exceeded' // 纯问候类超过每人每日上限
  | 'quiet_hours' // 命中安静时段
  | 'missing_anchor' // 话题/播报/求助未挂真实锚点
  | 'empty_body' // 空话/无正文
  | 'body_too_long'; // 超长

/** 单条判定规则（阈值 + 一句话理由，供人可读复核） */
export interface SocialNoiseRule {
  /** 规则 ID（与 SocialDenyReason 同源） */
  id: SocialDenyReason;
  /** 规则名称（UI「规则」列展示） */
  label: string;
  /** 一句话解释「为什么这条算噪音」 */
  reason: string;
  /** 建议动作（**只描述，不执行** —— 动作权归发言方/调度层） */
  suggestion: string;
}

/** 安静时段区间（北京时间小时，[start, end)，跨零点用 start > end 表达） */
export interface QuietHours {
  start: number;
  end: number;
  /** 是否启用（配置化，默认关闭以便观测期先跑数据再收紧） */
  enabled: boolean;
}

/**
 * 频控阈值（全部可配置 —— 提案 §三 R5：先上观测跑一周再调参，阈值全部可配置）。
 *
 * 取值口径（保守默认，与提案 §二 F5 逐条对应）：
 *   - dailyCapTotal：每 worker 每日群聊 ≤5 条（admin 广播例外，见 ADMIN_EXEMPT）；
 *   - dailyCapGreeting：纯问候类（无锚点）每人每日 ≤1 条；
 *   - maxBodyChars：单条上限 2000（与 relay RELAY_ALLOWLIST.maxBody 对齐，防两处口径分叉）。
 */
export const SOCIAL_NOISE_LIMITS = {
  dailyCapTotal: 5,
  dailyCapGreeting: 1,
  maxBodyChars: 2000,
} as const;

/** 安静时段（默认关闭；启用示例：北京 23:00~07:00） */
export const SOCIAL_QUIET_HOURS: QuietHours = {
  start: 23,
  end: 7,
  enabled: false,
};

/**
 * admin 广播豁免名单（提案 §二 F5：「admin 广播例外」）。
 * 按发言者身份判断，命中即跳过全部每日条数闸——公告权归管理员，不受工人频控约束。
 */
export const SOCIAL_ADMIN_EXEMPT: readonly string[] = ['admin', 'hejianhong'];

/** 规则清单（与 SocialDenyReason 一一对应，供 UI/脚本按 ID 取文案） */
export const SOCIAL_NOISE_RULES: SocialNoiseRule[] = [
  {
    id: 'daily_cap_exceeded',
    label: '每日总条数超限',
    reason: `每名工人每日群聊发言不得超过 ${SOCIAL_NOISE_LIMITS.dailyCapTotal} 条（admin 广播例外），防灌楼刷屏`,
    suggestion: '本轮不再发言；把待播报内容并入下一条有信息量的发言，或转 private dm（不占群聊额度）',
  },
  {
    id: 'greeting_cap_exceeded',
    label: '纯问候超限',
    reason: `无待办/状态锚点的纯问候每人每日仅允许 ${SOCIAL_NOISE_LIMITS.dailyCapGreeting} 条（提案 R3：bot 味假对话没营养）`,
    suggestion: '问候必须携带真实待办或状态锚点；否则本轮静默，待有实际进展再发言',
  },
  {
    id: 'quiet_hours',
    label: '安静时段',
    reason: '命中配置的安静时段，非紧急发言不应打扰（阈值可配置，默认关闭以便先观测）',
    suggestion: '延迟到安静时段结束后再发；紧急求助请改走 inbox 正轨（不占群聊额度）',
  },
  {
    id: 'missing_anchor',
    label: '缺真实锚点',
    reason: '话题帖/播报/求助必须挂真实台账锚点（issue 号 / build sn / 台账条目），否则话题帖无锚点直接拒发（提案 §二 F5）',
    suggestion: '补齐可复核锚点后重发；无锚点的告警/话题 = 新的考古（E2/E4 复发）',
  },
  {
    id: 'empty_body',
    label: '空话无正文',
    reason: '正文为空或仅空白 = 纯噪声，零信息量（提案第一性原理 2：每句话必有信息量）',
    suggestion: '补上有信息量的正文再发；纯表态请勿发群',
  },
  {
    id: 'body_too_long',
    label: '正文超长',
    reason: `单条正文不得超过 ${SOCIAL_NOISE_LIMITS.maxBodyChars} 字（与 relay-gateway maxBody 对齐，防两处口径分叉）`,
    suggestion: '拆分为多条有信息量的发言，或把长文落知识库后只发要点 + 链接',
  },
];

/** 按 ID 索引（UI / 审计按 ID 取文案） */
export const SOCIAL_NOISE_RULES_BY_ID: Record<SocialDenyReason, SocialNoiseRule> =
  SOCIAL_NOISE_RULES.reduce((acc, rule) => {
    acc[rule.id] = rule;
    return acc;
  }, {} as Record<SocialDenyReason, SocialNoiseRule>);

/**
 * 判定器吃的一天用量记账（由调用方从**只读**信号源（relay /log）统计后传入）。
 * 本模块不做网络读取，保持纯函数可单测。
 */
export interface SocialDailyUsage {
  /** 该发言者当日已发群聊总条数（含被拒计数，防撞库刷量） */
  total: number;
  /** 该发言者当日已发纯问候条数 */
  greetings: number;
}
