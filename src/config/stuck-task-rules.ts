// ============================================================
// Worker Dashboard v5 — 配置: 卡点超时规则（H4 卡点时钟 · 唯一真源）
// ============================================================
// 立项来源：Issue #29【诏令·提案】H4「卡点超时升级链」（P0）。
// 第一性原理（承接 #29 §〇 / H4 实证）：
//   1. 「卡点没有时钟，等待没有出口」是 #29 H4 的原话 —— #81 交付终报等 Owner、
//      #23 等 mochi 补发数小时、#25/#28 两次 402 冻结，共同点是**没人知道等了多久**；
//   2. 时钟的第一性需求是「先让等待可见」，而不是「先替人催办」：
//      本文件只提供**判定阈值与阻塞签名**，动作权（催办/升级）一律不在本模块；
//   3. 判定必须建立在**有签名的事实**上（#25 G1 同款纪律）：
//      「某条阻塞型失败之后再无接续」是签名，「我觉得这个任务好像卡住了」不是。
//
// 与 H4 提案的对应关系（阈值逐条对齐，可核对）：
//   - 等派发 / 等通道：≥ 30 分钟
//   - 等人工（需人决策）：≥ 4 小时
//   - 等评审（等质量门）：≥ 24 小时
// ============================================================

/** 等待类型（决定用哪条 SLA 阈值，也决定 UI 上「在等谁」的文案） */
export type StuckWaitKind = 'dispatch' | 'human' | 'review';

/** 单条卡点规则（阻塞签名 → 等待类型 + SLA） */
export interface StuckRule {
  /** 规则 ID（落留痕/审计比对用，勿随意改） */
  id: string;
  /** 卡点名称（UI「信号」列展示） */
  label: string;
  /** 在等谁（UI 文案） */
  waitingOn: string;
  /** 等待类型（对应 SLA） */
  waitKind: StuckWaitKind;
  /** 一句话解释「为什么这条算卡点」 */
  reason: string;
  /** 阻塞签名（大小写不敏感的**逻辑与**匹配：每条 pattern 内全部子串都出现才算命中） */
  patterns: string[][];
  /** 建议动作（**只描述，不执行** —— 催办/升级动作权归人工与审批闸） */
  suggestion: string;
}

/**
 * SLA 阈值（分钟）。逐条对齐 #29 H4 提案：
 *   等派发 ≥30min / 等人工 ≥4h=240min / 等评审 ≥24h=1440min。
 * 集中放这里，禁止散落硬编码 —— 阈值变更须同步提案与验收断言。
 */
export const STUCK_SLA_MINUTES: Record<StuckWaitKind, number> = {
  dispatch: 30,
  human: 240,
  review: 1440,
};

/** SLA 阈值 → UI 文案（人可读，便于核对提案） */
export const STUCK_SLA_LABEL: Record<StuckWaitKind, string> = {
  dispatch: '等派发 ≥30 分钟',
  human: '等人工 ≥4 小时',
  review: '等评审 ≥24 小时',
};

/**
 * 卡点规则清单（4 类阻塞签名）
 *
 * 命中口径与 ops-signal-rules 一致：`patterns` 内任一**子串组合**全部出现在被检文本中 → 命中。
 * 用「组合」压误报：单独出现 `not allowed` 不算，必须与 `speak_channel` 语境同现。
 *
 * ⚠️ 匹配对象是**字段值文本**（action/result/reason/summary/from/target），
 *    **不含字段名本身** —— 不能写 ['result','error'] 这类"字段名+值"组合（永远匹配不到，
 *    见 CASEBOOK frontend #11）。组合里只写值域里真实会出现的语句。
 */
export const STUCK_RULES: StuckRule[] = [
  {
    id: 'relay_channel_down',
    label: '通知通道故障（relay 未配置）',
    waitingOn: '运维（通道自身坏了）',
    waitKind: 'dispatch',
    reason:
      'relay 通道未配置令牌时，任何转发/通知都发不出去 —— 这条最危险：它意味着「升级链自己发不出升级」，沉默会自我强化（#29 §〇 静默故障的典型）',
    patterns: [
      ['relay not configured'],
      ['cnb_api_token missing'],
      ['token missing'],
    ],
    suggestion: '由运维恢复 relay-gateway 的 CNB_API_TOKEN 环境变量；恢复前所有通知/升级均不可达，勿依赖其送达',
  },
  {
    id: 'permission_blocked',
    label: '权限受阻未接续（无写权/未登记）',
    waitingOn: '人工（补权/登记）',
    waitKind: 'human',
    reason:
      '带权失配或未登记导致的失败若无后续成功行 = 任务停在「等补权」且无人推进（#23 首单等 mochi 补发数小时即此型）—— 等待必须有时钟，否则没人知道等了多久',
    patterns: [
      ['not in registry'],
      ['speak_channel not allowed'],
      ['unauthorized'],
      ['permission denied'],
    ],
    suggestion: '按 ops-signal 的带权失配流程由管理员补权/登记；本卡点只报"等了多久"，催办动作需人工或审批闸放行',
  },
  {
    id: 'build_blocked',
    label: '构建失败未接续',
    waitingOn: '人工（返工/补发）',
    waitKind: 'review',
    reason:
      '构建终态失败后无重试、无返工、无补发 = 任务停在半途无人认领，且随着时间推移越来越没人记得（#29 H4「等待没有出口」）',
    patterns: [
      ['build failed'],
      ['build fail'],
      ['构建失败'],
      ['build error'],
    ],
    suggestion: '定位失败因：环境型补发、代码型返工；超过 SLA 升级至 Owner 告警面（升级动作需授权）',
  },
  {
    id: 'unclaimed_orphan',
    label: '投递后无接续（孤儿投递）',
    waitingOn: '人工（认领/派发）',
    waitKind: 'dispatch',
    reason:
      '消息/派发投递成功后长时间无人接续动作 = 派了但没人干（#29 H4「等派发」），静默等待的解药是先把「没动」这件事显式化',
    patterns: [
      ['delivered', 'no follow-up'],
      ['unclaimed'],
      ['无人认领'],
      ['孤儿'],
    ],
    suggestion: '确认接收方是否在岗；派发链路补一次带权提醒（提醒动作需授权，本模块不自动发）',
  },
];

/** 按 ID 索引（UI / 审计按 ID 取文案） */
export const STUCK_RULES_BY_ID: Record<string, StuckRule> = STUCK_RULES.reduce(
  (acc, rule) => {
    acc[rule.id] = rule;
    return acc;
  },
  {} as Record<string, StuckRule>,
);

/**
 * 卡点识别的**数据源覆盖边界**（必须对操作者明说，防"0 条卡点 = 一切正常"假绿）：
 * 本模块只能从 relay 审计日志推断「阻塞型失败之后是否还有接续」，
 * 因此 **测不到**：不落 relay 审计的等待（如纯 Issue 评论里等评审）、
 * 窗口外的历史卡点、以及 relay 日志之外的业务状态。
 */
export const STUCK_SOURCE_COVERAGE_NOTE =
  '卡点时钟基于 relay 审计日志推断「阻塞型失败之后有无接续」；不落 relay 审计的等待（如纯 Issue 评论里等评审）不在覆盖范围 —— 0 条卡点 ≠ 无人在等。';

/** 默认判定窗口（小时）—— 与 ops-signal 巡检窗口同口径（24h），上限同 168h */
export const STUCK_DEFAULT_HOURS = 24;

/** 判定窗口上限（小时）：与 relay /digest 服务端硬限 168h 对齐，超出静默夹断 */
export const STUCK_MAX_HOURS = 168;
