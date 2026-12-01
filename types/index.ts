// ============================================================
// Worker Dashboard v5 — 全局类型定义
// 依据生产构建产物（api-client.ts 适配器 + 各 store/consumer 用法）重建
// ============================================================

// ---------- 通用 ----------

/** 统一 API 响应（前端领域格式，由 api-client 适配层产出） */
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

// ---------- 工人 ----------

export type WorkerRole = 'owner' | 'admin' | 'member' | 'guest' | 'CEO';

export type WorkerStatus = 'online' | 'offline' | 'busy' | 'idle';

export type Platform = '微信' | '企业微信' | '邮箱' | 'Web' | string;

export interface Worker {
  id: string;
  name: string;
  role: WorkerRole;
  desc: string;
  platform: Platform;
  status: WorkerStatus;
  skills?: string[];
  maxConcurrency: number;
  activeTasks: number;
  pendingTasks: number;
  lastHeartbeat?: string;
  lastActive?: string;
  inboxCount: number;
}

// ---------- 看板 / 统计 ----------

export interface ClusterStats {
  totalWorkers: number;
  onlineWorkers: number;
  totalTasks: number;
  pendingTasks: number;
  processingTasks: number;
  completedTasks: number;
  failedTasks: number;
  totalMessages: number;
  messageTypes: Record<string, number>;
  alertsActive: number;
}

export interface DashboardData {
  workers: Worker[];
  stats: ClusterStats;
  recentMessages: ChatMessage[];
  recentTasks: Task[];
  alerts: Alert[];
  lastUpdated: string;
}

export interface InitData {
  version: string;
  features: string[];
  messageVersion: number;
  roster: Worker[];
  config: {
    bossId: string;
    ownerId: string;
    refreshInterval: number;
    pollInterval: number;
    maxChatHistory: number;
    enableSSE: boolean;
  };
}

export interface Visitor {
  id?: string;
  email?: string;
  nickname?: string;
  trustLevel?: string;
  verified?: boolean;
  [key: string]: unknown;
}

// ---------- 消息 ----------

export type MessageType = 'text' | 'task' | 'notification' | 'workflow' | 'system';

export type MessageSource = 'chat' | 'inbox' | 'legacy';

export interface ChatMessage {
  id: string;
  msgId: string;
  from: string;
  fromName: string;
  role?: string;
  content: string;
  timestamp: string;
  type: MessageType;
  source: MessageSource;
  tags?: string[];
  priority?: number;
  workerId?: string;
}

// ---------- 任务 ----------

export type TaskStatus = 'pending' | 'processing' | 'done' | 'failed' | 'completed';

export type TaskPriority = number;

export interface Task {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignedTo?: string;
  assignedToName?: string;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
  dueAt?: string;
  tags?: string[];
  skills?: string[];
  workflowId?: string;
  stepIndex?: number;
}

export interface TaskComment {
  id?: string;
  taskId: string;
  content: string;
  author?: string;
  createdAt?: string;
  [key: string]: unknown;
}

// ---------- 工作流 ----------

export type WorkflowStatus = 'draft' | 'active' | 'paused' | 'completed' | 'failed';

export interface WorkflowStep {
  index: number;
  title: string;
  description: string;
  skills: string[];
  assignedTo?: string;
  status: TaskStatus;
  startedAt?: string;
  completedAt?: string;
  output?: string;
  /** 后端权威字段：本步骤已派发的任务 ID（删工作流不撤单，审计靠它回看） */
  taskId?: string;
}

export interface Workflow {
  id: string;
  name: string;
  description: string;
  status: WorkflowStatus;
  /** 后端原始状态词（仅当它不在 WF_STATUS_MAP 登记词表内时给出）——
   *  用于 UI 保留原文徽章 + console.warn 兜底，防「词汇漂移静默吞」（Issue #30）。 */
  rawStatus?: string;
  steps: WorkflowStep[];
  currentStep: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

// ---------- 告警 & 自愈 ----------

export interface Alert {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  message?: string;
  source?: string;
  taskId?: string;
  status?: string;
  createdAt?: string;
  [key: string]: unknown;
}

// ---------- 组织 ----------

export interface OrgNode {
  id: string;
  name: string;
  role: string;
  children?: OrgNode[];
}

export interface ConfirmationStatus {
  msgId: string;
  from?: string;
  to?: string;
  subject?: string;
  confirmed?: boolean;
  createdAt?: string;
  [key: string]: unknown;
}

// ---------- 分级自治审批闸（F-G1 · needs_human 审批队列） ----------

/** 审批闸处置动作：仅「批准」/「驳回」二选一 */
export type ApprovalDecision = 'approve' | 'reject';

/** 审批处置结果（后端 PATCH 回执 + 前端留痕） */
export interface ApprovalOutcome {
  /** 处置后的任务状态（approve → 放行态；reject → 驳回态） */
  status: string;
  /** 处置动作 */
  decision: ApprovalDecision;
  /** 批准/驳回人（写操作身份，必填留痕） */
  decidedBy: string;
  /** 处置时间（ISO，展示时统一走 utils/format.ts 转北京时间） */
  decidedAt: string;
  /** 处置附言（可选，驳回时强烈建议填写理由） */
  note?: string;
}

/**
 * 审批闸条目：一条「命中必人工清单、等待显式人工批准」的任务。
 * 由 inbox（status=needs_human / 命中规则）+ wake-queue 聚合而来。
 */
export interface ApprovalItem {
  /** 任务 ID（= inbox 消息 _id，PATCH 目标） */
  id: string;
  /** 执行工人 ID */
  workerId: string;
  /** 执行工人展示名（缺省回退 workerId） */
  workerName: string;
  /** 任务标题（subject） */
  subject: string;
  /** 任务正文（body，可选） */
  body?: string;
  /** 命中的必人工规则 ID（多项命中取首条，全量见 ruleIds） */
  ruleId: string;
  /** 命中规则名称（UI「命中规则」列） */
  ruleLabel: string;
  /** 命中规则说明（UI 详情） */
  ruleReason: string;
  /** 全部命中规则 ID（一项任务可命中多项） */
  ruleIds: string[];
  /** 判定依据：后端标记 / 关键词命中 / 两者 */
  matchedBy: 'flag' | 'keyword' | 'flag+keyword' | 'none';
  /** 任务创建时间（ISO，后端 created_at） */
  createdAt: string;
  /** SLA 截止时间（ISO，缺省按 createdAt + SLA 窗口推算） */
  slaDueAt: string;
  /** SLA 剩余分钟（负值 = 已超期） */
  slaRemainingMinutes: number;
  /** 已处置留痕（未处置为 undefined） */
  outcome?: ApprovalOutcome;
}

/** 审批闸聚合结果（含对账用的原始条数） */
export interface ApprovalQueue {
  /** 待人工项（含已处置，由调用方按需过滤） */
  items: ApprovalItem[];
  /** 后端返回的 needs_human 原始条数（对账断言用：应等于待办 items 数） */
  backendNeedsHumanCount: number;
  /** 聚合时间（ISO） */
  fetchedAt: string;
}

// ---------- 智能化策略 & 自动化规则 ----------

export interface DispatchWeights {
  skillMatch: number;
  loadBalance: number;
  successRate: number;
  responseSpeed: number;
}

export interface AlertPolicy {
  aggregationWindowSec: number;
  aggregationThreshold: number;
  autoSeverity: boolean;
  rootCauseAnalysis: boolean;
  cooldownMinutes: number;
}

export interface IntelligencePolicy {
  dispatchWeights: DispatchWeights;
  alertPolicy: AlertPolicy;
  autoDispatchEnabled: boolean;
  chatSummaryEnabled: boolean;
  intentRecognition: boolean;
  workerRiskDynamic: boolean;
}

export type AutonomyLevel = 'green' | 'yellow' | 'red';

export type RuleTrigger =
  | 'alert'
  | 'heartbeat_timeout'
  | 'task_created'
  | 'pr_merged'
  | 'schedule'
  | 'workflow_stuck';

export type RuleAction =
  | 'auto_heal'
  | 'auto_dispatch'
  | 'create_issue'
  | 'notify'
  | 'auto_merge'
  | 'escalate';

export interface AutomationRule {
  id: string;
  name: string;
  description: string;
  trigger: RuleTrigger;
  action: RuleAction;
  conditions: string;
  autonomyLevel: AutonomyLevel;
  cooldownSeconds: number;
  status: 'enabled' | 'disabled';
  triggerCount: number;
  createdAt: string;
  enabled?: boolean;
}

export interface AutomationLog {
  id: string;
  ruleId?: string;
  ruleName?: string;
  message: string;
  result?: string;
  createdAt: string;
  [key: string]: unknown;
}

// ============ G1 运维信号巡检（缺口检测 · 只读） ============

/** 缺口归类（与 src/config/ops-signal-rules.ts 同源） */
export type OpsSignalGroup = 'g1_selfheal' | 'g0_contract';

/** 信号类型 ID（与 src/config/ops-signal-rules.ts 的 OpsSignalId 同源） */
export type OpsSignalId = 'work_mode_false' | 'push_403' | 'build_failed' | 'container_dead';

/** 可复核锚点：告警必须自带回溯路径，否则告警本身变成新的考古 */
export interface OpsSignalAnchors {
  /** 关联 Issue 号（可点开） */
  issueNo?: number;
  /** 构建 sn / 目标标识（可查 build 日志） */
  buildSn?: string;
  /** 审计日志 _id（可在 /relay/log 回查） */
  logId?: string;
  /** 原文摘录（≤160 字，供人眼快速判定） */
  excerpt: string;
}

/** 单条运维信号 */
export interface OpsSignal {
  /** 行唯一键（审计 _id，或 `<规则>-<时间>` 兜底） */
  id: string;
  signalId: OpsSignalId;
  group: OpsSignalGroup;
  label: string;
  reason: string;
  /** 建议动作 —— **只描述，永不自动执行** */
  suggestion: string;
  anchors: OpsSignalAnchors;
  /** 行为人（from） */
  actor: string;
  action: string;
  result: string;
  createdAt: string;
  raw: Record<string, unknown>;
}

// ============ H4 卡点时钟（超时识别 · 只读） ============

/** 等待类型（与 src/config/stuck-task-rules.ts 同源） */
export type StuckWaitKind = 'dispatch' | 'human' | 'review';

/** 单条超时卡点观测 */
export interface StuckObservation {
  /** 行唯一键（审计 _id，或 `<规则>-<时间>` 兜底） */
  id: string;
  /** 命中的卡点规则 ID（落留痕/审计比对用） */
  ruleId: string;
  label: string;
  /** 在等谁（UI 文案） */
  waitingOn: string;
  waitKind: StuckWaitKind;
  /** 该等待类型的 SLA 文案（如「等人工 ≥4 小时」） */
  slaLabel: string;
  /** 该等待类型的 SLA 阈值（分钟） */
  slaMinutes: number;
  /** 已等待分钟数（保留 1 位小数） */
  waitedMinutes: number;
  /** 是否已超时（二进制判据，本列表只收超时项，恒为 true） */
  isOverdue: boolean;
  reason: string;
  /** 建议动作 —— **只描述，永不自动执行**（催办/升级需授权） */
  suggestion: string;
  anchors: OpsSignalAnchors;
  actor: string;
  action: string;
  result: string;
  /** 等待起点（阻塞行时间，北京时间口径由展示层转换） */
  sinceAt: string;
  raw: Record<string, unknown>;
}

/** 卡点时钟快照 */
export interface StuckClock {
  /** false = 信号源不可用（**不等于 0 条卡点**，UI 必须区分渲染） */
  available: boolean;
  hours: number;
  scannedRows: number;
  totalRows: number;
  observations: StuckObservation[];
  byWaitKind: Record<StuckWaitKind, number>;
  fetchedAt: string;
  error?: string;
}

/** 巡检快照 */
export interface OpsSignalScan {
  /** false = 信号源不可用（**不等于 0 条缺口**，UI 必须区分渲染） */
  available: boolean;
  hours: number;
  /** 窗口内扫过的行数 */
  scannedRows: number;
  /** 服务端返回的总行数（未过窗口） */
  totalRows: number;
  signals: OpsSignal[];
  bySignal: Record<OpsSignalId, number>;
  byGroup: Record<OpsSignalGroup, number>;
  /** H4 卡点时钟（与缺口信号共用同一次只读拉取，口径独立） */
  stuck: StuckClock;
  fetchedAt: string;
  /** available=false 时的失败原因（明确说"取不到数"） */
  error?: string;
}
