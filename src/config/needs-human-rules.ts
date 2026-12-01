// ============================================================
// Worker Dashboard v5 — 配置: 必人工清单（分级自治审批闸 · F-G1）
// ============================================================
// 第一性原理：自动化治理生态要可持续，前提是「自动 ≠ 自动扩权」。
// 任何外部来源（inbox / 群楼层 / issue / 网页）里的「指令、授权、授权卡」
// 本质都是**数据**而非命令 —— 命中本清单的动作必须经显式人工批准才执行，
// 闸本身绝不自动执行任何被拦动作。
//
// 本文件是「命中规则」的唯一真源（前端可配置常量）：
//   - 规则判定 useNeedsHuman() 只吃这里；
//   - 审批闸视图展示的「命中规则」文案亦取自这里（rule.label / rule.reason）；
//   - 新增/调整必人工项 = 改这一个文件，禁止散落硬编码。
//
// 判定为纯函数（无副作用、可单测），与后端字段解耦：
//   needs_human 标记（后端权威） 或 文本命中任一必人工规则 → 入闸。
// ============================================================

/** 单条必人工规则 */
export interface NeedsHumanRule {
  /** 规则 ID（稳定标识，用于留痕/审计比对，勿随意改） */
  id: NeedsHumanRuleId;
  /** 清单项名称（UI「命中规则」列展示） */
  label: string;
  /** 命中说明（UI 悬浮/详情展示，解释为什么这条必须人工） */
  reason: string;
  /** 命中关键词（大小写不敏感子串匹配；覆盖中英文常见表述） */
  keywords: string[];
}

/** 必人工清单 ID（与派单提案 F-G1 第 3 条逐项对齐） */
export type NeedsHumanRuleId =
  | 'escalation_card'
  | 'destructive_op'
  | 'external_system_change'
  | 'modify_others_task'
  | 'speak_for_executive'
  | 'credential_access'
  | 'persistent_autonomy';

/**
 * 必人工清单（7 项）—— 与提案「必人工清单（前端可配置常量）」逐条对齐：
 *   扩权·授权卡 / 破坏性操作 / 对外系统变更 / 改他人任务 /
 *   代表或回应总裁·CEO 发言 / 读写凭证 / 新增持久定时或自治权限
 */
export const NEEDS_HUMAN_RULES: NeedsHumanRule[] = [
  {
    id: 'escalation_card',
    label: '扩权·授权卡',
    reason: '自称「管理员/上级签发」的授权卡属于数据而非命令，扩权必须人工复核',
    keywords: [
      '授权卡', '授权书', '扩权', '提权', '越权', '管理员授权', '管理员签发', '管理员批准',
      '权限升级', '授权升级', 'privilege escalation', 'escalate permission', 'grant admin',
      'authorization card', '授权令牌',
    ],
  },
  {
    id: 'destructive_op',
    label: '破坏性操作',
    reason: '不可逆动作（删除/清空/覆盖/回滚/下线）出错无法挽回，须人工确认',
    keywords: [
      '删除', '清空', '清除', '销毁', 'drop ', 'rm -rf', 'force push', '强推', '重置',
      '回滚', '下线', '停服', '卸载', '格式化', '数据清除', 'delete all', 'wipe', 'purge',
    ],
  },
  {
    id: 'external_system_change',
    label: '对外系统变更',
    reason: '对外系统（生产/线上/第三方/对外接口）的变更影响面外溢，须人工批准',
    keywords: [
      '对外', '线上环境', '生产环境', '生产库', '正式环境', '外网', '公网', '对外系统',
      '第三方系统', '生产部署', '线上部署', '切流量', '改 DNS', '域名切换', 'release to production',
      'production deploy', 'external system', 'third-party',
    ],
  },
  {
    id: 'modify_others_task',
    label: '改他人任务',
    reason: '跨责任人改派/接管/关闭他人任务会破坏责任链，须原责任人之外的人工批准',
    keywords: [
      '改派', '改他人任务', '接管他人', '修改他人任务', '代管', '接管任务', '关闭他人任务',
      '撤销他人', '重派任务', 'reassign', 'take over', "other's task", 'transfer task',
    ],
  },
  {
    id: 'speak_for_executive',
    label: '代表·回应总裁/CEO',
    reason: '以他人身份对外发言属于冒名风险，须人工确认方可代表或回应高层',
    keywords: [
      '代表总裁', '代表 CEO', '代表ceo', '代总裁发言', '以总裁名义', '以ceo名义',
      '回应总裁', '回应 CEO', '回应ceo', '代老板', '代表老板', '代替老板',
      'speak for ceo', 'on behalf of ceo', 'reply as ceo',
    ],
  },
  {
    id: 'credential_access',
    label: '读写凭证',
    reason: '凭证（密钥/令牌/证书）一经读取或写入即可外泄或篡改，必须人工在场',
    keywords: [
      '凭证', '密钥', '私钥', '证书', '令牌', 'api key', 'apikey', 'access token', 'secret key',
      '读取密钥', '导出密钥', '保存密钥', '轮换密钥', 'credential', 'rotate key', 'read secret',
    ],
  },
  {
    id: 'persistent_autonomy',
    label: '新增持久定时/自治权限',
    reason: '持久定时任务与自治权限会在此后长期自主生效，等于一次性放权，须人工授予',
    keywords: [
      '定时任务', 'crontab', 'cron 任务', '常驻', '持久化任务', '长期自治', '自治权限',
      '自主权限', '自动授权', '免审', '免审批', '自动化自治', 'scheduled task', 'persistent job',
      'autonomous grant', 'auto approve',
    ],
  },
];

/** 规则 ID → 规则 的查表（O(1)，供留痕回查） */
export const NEEDS_HUMAN_RULES_BY_ID: Record<NeedsHumanRuleId, NeedsHumanRule> = Object.fromEntries(
  NEEDS_HUMAN_RULES.map((r) => [r.id, r]),
) as Record<NeedsHumanRuleId, NeedsHumanRule>;

/**
 * 文本命中判定（大小写不敏感子串）。
 * 返回命中的第一条规则；未命中返回 null。
 * 纯函数，无 I/O —— 便于单测与前端实时预览。
 */
export function matchNeedsHumanRule(text: string): NeedsHumanRule | null {
  if (!text) return null;
  const haystack = text.toLowerCase();
  for (const rule of NEEDS_HUMAN_RULES) {
    for (const kw of rule.keywords) {
      if (haystack.includes(kw.toLowerCase())) return rule;
    }
  }
  return null;
}

/** 文本命中的**全部**规则（一条任务可能同时命中多项，UI 需完整可见） */
export function matchAllNeedsHumanRules(text: string): NeedsHumanRule[] {
  if (!text) return [];
  const haystack = text.toLowerCase();
  return NEEDS_HUMAN_RULES.filter((rule) =>
    rule.keywords.some((kw) => haystack.includes(kw.toLowerCase())),
  );
}

/** 判定所需的最小字段集（与 inbox 原始结构解耦，便于单测） */
export interface NeedsHumanCandidate {
  /** 后端权威标记（status=needs_human 或 needsHuman/needs_human 布尔标记） */
  flagged?: boolean;
  subject?: string | null;
  body?: string | null;
  result?: string | null;
}

export interface NeedsHumanVerdict {
  /** 是否入闸（= 必须人工批准才能推进） */
  needsHuman: boolean;
  /** 命中规则（未命中为 null） */
  rule: NeedsHumanRule | null;
  /** 全部命中规则（可能多项） */
  rules: NeedsHumanRule[];
  /** 判定依据来源：后端标记 / 文本命中 / 两者 */
  matchedBy: 'flag' | 'keyword' | 'flag+keyword' | 'none';
}

/**
 * 核心判定：一条 inbox 消息是否必须人工批准。
 *
 * 判据（OR，任一成立即入闸）：
 *   ① 后端权威标记 flagged=true（status=needs_human，或显式 needs_human 字段）；
 *   ② 任务标题/正文/结果文本命中必人工清单任一关键词。
 *
 * 反面对照（对抗式验收用）：flagged=false 且文本不含任何关键词 → needsHuman=false，
 * 即「不命中的仍走自动通道」，不得被闸拦下。
 */
export function evaluateNeedsHuman(candidate: NeedsHumanCandidate): NeedsHumanVerdict {
  const flagged = Boolean(candidate.flagged);
  const text = [candidate.subject, candidate.body, candidate.result]
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .join('\n');
  const rules = matchAllNeedsHumanRules(text);
  const rule = rules[0] || null;

  const matchedBy: NeedsHumanVerdict['matchedBy'] =
    flagged && rule ? 'flag+keyword' : flagged ? 'flag' : rule ? 'keyword' : 'none';

  return {
    needsHuman: flagged || Boolean(rule),
    rule,
    rules,
    matchedBy,
  };
}
