// ============================================================
// Worker Dashboard v5 — 配置: 运维信号清单（G1 缺口检测 · 唯一真源）
// ============================================================
// 第一性原理（承接 Issue #25 G1 / G3）：
//   1. 「带权失配」与「容器死亡」是**有签名的事实**，不是需要人来"感觉"的状态 ——
//      既然有签名，就能被自动检测、自动归类、自动出人可读的告警；
//   2. 检测与处置必须分离：本清单只负责「认出来」，**一律不代持权身份补发**；
//      补发是持权动作（高危），必须先经人工/审批闸显式放行；
//   3. 告警必须自带**可复核锚点**（issue 号 / build sn / 评论摘录），
//      否则告警本身又会变成新的"考古"（E2/E4 的复发）。
//
// 本文件是「什么算缺口」的唯一真源（前端可配置常量）：
//   - 判定纯函数 evaluateOpsSignal() 只吃这里；
//   - 巡检面板展示的「信号类型 / 归类 / 建议动作」文案亦取自这里；
//   - 新增/调整信号 = 改这一个文件，禁止散落硬编码。
// ============================================================

/** 信号类型 ID（稳定标识，用于留痕/审计比对，勿随意改） */
export type OpsSignalId =
  | 'work_mode_false'
  | 'push_403'
  | 'build_failed'
  | 'container_dead';

/** 缺口归类（决定「谁该动手」，不决定"动手做什么"） */
export type OpsSignalGroup = 'g1_selfheal' | 'g0_contract';

/** 巡检基线来源（UI 上必须标注，防把 0 条误读成"一切正常"） */
export type OpsSignalSource = 'relay_log' | 'cnb_issue';

/** 单条运维信号规则 */
export interface OpsSignalRule {
  /** 规则 ID（落留痕/审计比对用） */
  id: OpsSignalId;
  /** 信号名称（UI「信号」列展示） */
  label: string;
  /** 缺口归类（G1 自愈闭环 / G0 接口契约） */
  group: OpsSignalGroup;
  /** 一句话解释「为什么这条算缺口」 */
  reason: string;
  /** 命中关键词（大小写不敏感的**逻辑与**匹配：每条 pattern 内全部子串都出现才算命中） */
  patterns: string[][];
  /** 建议动作（**只描述，不执行** —— 动作权归人工/审批闸） */
  suggestion: string;
}

/**
 * 运维信号清单（4 类）
 *
 * 命中口径：`patterns` 内任一**子串组合**全部出现在被检文本中 → 命中。
 *   - 用「组合」而非单词，是为了压住误报（如单独出现 `403` 不算，必须与
 *     `repo-code:rw` / `push` 语境同现）—— 误报比漏报更伤信任（狼来了）。
 *   - 匹配一律大小写不敏感（英文术语大小写不稳）。
 */
export const OPS_SIGNAL_RULES: OpsSignalRule[] = [
  {
    id: 'work_mode_false',
    label: '带权失配（work_mode:false）',
    group: 'g0_contract',
    reason:
      '触发上下文 npc.work_mode 为 false 时 NPC 只有只读令牌，任何写操作（push/建 PR）必然 403 卡死；这是「替我上班」布尔位未在派发接口一等支持的直接后果',
    patterns: [
      ['work_mode', 'false'],
      ['workmode', 'false'],
      ['npc.work_mode: "false"'],
    ],
    suggestion: '由持权身份（管理员）以 work_mode:true 补发开工指令，附本任务交接锚点',
  },
  {
    id: 'push_403',
    label: '推送被拒（403 · 无写权限）',
    group: 'g0_contract',
    reason:
      '代码已实现但推不上去 = 劳动成果留在即将回收的沙箱里，任务事实上丢失；必须当作缺口上报，不能静默重试',
    patterns: [
      ['403', 'repo-code:rw'],
      ['403', 'permission to push'],
      ['your token does not have'],
    ],
    suggestion: '核对触发上下文是否带权；确认后按带权失配流程补发，勿原地重试烧预算',
  },
  {
    id: 'build_failed',
    label: '构建终态失败',
    group: 'g1_selfheal',
    reason:
      '构建 failed 且无后续重试 = 任务停在半途无人认领，巡检应显式挂出而非等人工刷日志（E2 守门动作人肉化）',
    // 注意：匹配的是**值文本**（action/result/reason/summary 等字段的值），
    // 不包含字段名本身 —— 故这里不能用 ['result','error'] 这类"字段名+值"组合，
    // 必须写成失败因里真实出现的语句（首版即栽在这：规则看着合理，永远匹配不到）。
    patterns: [
      ['build', 'fail'],
      ['build', 'error'],
      ['构建', '失败'],
      ['build_ok', 'missing'],
    ],
    suggestion: '查看 build 日志定位失败因；属环境型失败则补发，属代码型失败则转派返工',
  },
  {
    id: 'container_dead',
    label: '容器/会话死亡',
    group: 'g1_selfheal',
    reason:
      '会话在交付中途回收 = 上下文与未推送成果一并丢失（#23 首单即此型），续跑只能靠台账考古',
    patterns: [
      ['container', 'dead'],
      ['container', 'recycled'],
      ['容器', '回收'],
      ['会话', '中断'],
      ['会话', '死亡'],
    ],
    suggestion: '按交接摘要锚点重新拉起本任务；补发评论必须显式附上锚点（G5），否则续跑仍从头开始',
  },
];

/** 按 ID 索引（UI / 审计按 ID 取文案） */
export const OPS_SIGNAL_RULES_BY_ID: Record<OpsSignalId, OpsSignalRule> = OPS_SIGNAL_RULES.reduce(
  (acc, rule) => {
    acc[rule.id] = rule;
    return acc;
  },
  {} as Record<OpsSignalId, OpsSignalRule>,
);

/** 缺口归类 → UI 文案（分组展示/徽标用） */
export const OPS_SIGNAL_GROUP_LABEL: Record<OpsSignalGroup, string> = {
  g1_selfheal: 'G1 自愈闭环',
  g0_contract: 'G0 接口契约',
};

/**
 * 巡检基线说明（**必须在 UI 上展示**）：
 * 检测窗口只覆盖「可观测信号源」——relay 审计日志 + 评论体扫读。
 * 因此 **0 条缺口 ≠ 一切正常**，只代表"在被观测的窗口里没看见缺口签名"。
 * 把这句话印在界面上，是为了防「假绿」（CASEBOOK frontend #8 的同类教训：
 * 取不到数的判据等于没判据）。
 */
export const OPS_SIGNAL_SOURCE_LABEL: Record<OpsSignalSource, string> = {
  relay_log: 'relay 审计日志（cnb_relay_log）',
  cnb_issue: 'Issue 评论体扫读',
};

/** 默认巡检窗口（小时）—— 与 relay /digest 上限（24*7）保持一致口径 */
export const OPS_SIGNAL_DEFAULT_HOURS = 24;

/** 巡检窗口上限（小时）：relay /digest 服务端硬限 168h，超出会被静默夹断 */
export const OPS_SIGNAL_MAX_HOURS = 168;
