// ============================================================
// Worker Dashboard v5 — API 请求客户端（含云函数响应适配）
// ============================================================

import axios, { type AxiosInstance } from 'axios';
import type { ApiResponse, Worker, DashboardData, ClusterStats, InitData, WorkerRole, WorkerStatus, Platform, Task, TaskStatus, TaskPriority, Workflow, WorkflowStatus, WorkflowStep, ChatMessage, MessageType, MessageSource } from '@types/index';
import { getStoredApiBase, getStoredApiSecret } from '@stores/settings-store';

export function getApiBase(): string {
  return getStoredApiBase();
}

// 云函数原始返回类型
type CfResponse = Record<string, unknown> & { ok?: boolean; error?: string };

// ---- 响应适配器：云函数 {ok, ...} → 前端 {success, data} ----

function adaptResponse<T>(raw: CfResponse, action: string): ApiResponse<T> {
  if (raw.error) {
    return { success: false, error: String(raw.error) };
  }

  // 根据 action 类型做数据适配
  const adapter = ADAPTERS[action];
  const data = adapter ? adapter(raw) : raw;

  return { success: true, data: data as T };
}

// ---- 各 action 的数据适配函数 ----

function adaptInit(raw: CfResponse): InitData {
  return {
    version: String(raw.version || '4.3'),
    features: (raw.features as string[]) || [],
    messageVersion: Number(raw.messageVersion) || 0,
    roster: [], // init 不返回 roster，后续由 meta action 加载
    config: {
      bossId: 'CEO',
      ownerId: 'mochi',
      refreshInterval: 10000,
      pollInterval: 5000,
      maxChatHistory: 500,
      enableSSE: true,
    },
  };
}

function adaptMeta(raw: CfResponse): { roster: Worker[]; visitors: unknown[]; trustLevels: Record<string, string> } {
  // 云函数返回 members 字段（非 roster）
  const members = (raw.members || raw.roster || []) as Array<Record<string, unknown>>;
  return {
    roster: members.map(w => adaptWorker(w)),
    visitors: (raw.visitors || raw.preAuthorizedVisitors || []) as unknown[],
    trustLevels: (raw.trustLevels as Record<string, string>) || {},
  };
}

function adaptDashboard(raw: CfResponse): DashboardData {
  const workers = toList<Record<string, unknown>>(raw.workers || raw.data?.workers).map(w => {
    const tasks = (w.recentTasks as Array<Record<string, unknown>>) || [];
    return adaptWorker({
      ...w,
      pendingTasks: Number(w.pending) || 0,
      activeTasks: Number(w.inProgress) || 0,
      lastActive: w.lastActive,
    });
  });

  const stats: ClusterStats = {
    totalWorkers: workers.length,
    onlineWorkers: workers.filter(w => w.status !== 'offline').length,
    totalTasks: workers.reduce((s, w) => s + (w.pendingTasks || 0) + (w.activeTasks || 0) + Number((raw.workers as Array<Record<string, unknown>>)?.[workers.indexOf(w)]?.done || 0), 0),
    pendingTasks: workers.reduce((s, w) => s + (w.pendingTasks || 0), 0),
    processingTasks: workers.reduce((s, w) => s + (w.activeTasks || 0), 0),
    completedTasks: workers.reduce((s, w) => s + Number((raw.workers as Array<Record<string, unknown>>)?.[workers.indexOf(w)]?.done || 0), 0),
    failedTasks: 0,
    totalMessages: Number(raw.totalMessages) || 0,
    messageTypes: {},
    alertsActive: 0,
  };

  return {
    workers,
    stats,
    recentMessages: [],
    recentTasks: [],
    alerts: [],
    lastUpdated: String(raw.timestamp || new Date().toISOString()),
  };
}

// G9: 后端部分 action 的列表字段可能是「对象 map」而非数组（实测 action=load 返回
// workers: { <id>: {...} }），统一归一为数组，防御 Map/Array 混用导致的运行时崩溃
function toList<T>(v: unknown): T[] {
  if (Array.isArray(v)) return v as T[];
  if (v && typeof v === 'object') return Object.values(v) as T[];
  return [];
}

function adaptWorkers(raw: CfResponse): Worker[] {
  const workers = toList<Record<string, unknown>>(raw.workers || raw.members || raw.roster || raw.data?.workers);
  return workers.map(w => adaptWorker(w));
}

// G9: action=load 实测返回 { ok, workers: { <id>: { pending, processing, total, name,
// skills, maxConcurrent, id } } }（对象 map），适配为 Worker[] —— 含真实任务负载
function adaptLoad(raw: CfResponse): Worker[] {
  const map = (raw.workers || raw.data?.workers || {}) as Record<string, Record<string, unknown>>;
  return toList<Record<string, unknown>>(map).map(w =>
    adaptWorker({
      ...w,
      status: 'active',
      activeTasks: Number(w.processing) || 0,
      pendingTasks: Number(w.pending) || 0,
      maxConcurrency: Number(w.maxConcurrent) || 3,
    }),
  );
}

// 在线状态：云函数返回 { ok, statuses: { id: { online, lastActive } } }
// 前端期望扁平的 { id: { online, lastSeen } }
function adaptOnlineStatus(raw: CfResponse): Record<string, { online: boolean; lastSeen: string }> {
  const map = (raw.statuses || raw.workers || raw.data || {}) as Record<string, Record<string, unknown>>;
  const result: Record<string, { online: boolean; lastSeen: string }> = {};
  for (const [id, v] of Object.entries(map)) {
    if (v && typeof v === 'object') {
      result[id] = {
        online: Boolean(v.online),
        lastSeen: String(v.lastSeen || v.lastActive || ''),
      };
    }
  }
  return result;
}

// 任务看板：云函数返回 { ok, board: { pending, processing, done } }
// 每个任务字段：id/to/toName/from/fromName/subject/priority/created_at/updated_at
// 需解开 board 嵌套，并将字段名映射为前端 Task 类型，同时按所在列补全 status
function adaptTask(raw: Record<string, unknown>, status: TaskStatus): Task {
  return {
    id: String(raw.id || ''),
    title: String(raw.subject || raw.title || ''),
    description: String(raw.description || ''),
    status,
    priority: (Number(raw.priority) || 5) as TaskPriority,
    assignedTo: raw.assignedTo ? String(raw.assignedTo) : (raw.to ? String(raw.to) : undefined),
    assignedToName: raw.assignedToName ? String(raw.assignedToName) : (raw.toName ? String(raw.toName) : undefined),
    createdBy: String(raw.createdBy || raw.from || ''),
    createdByName: raw.createdByName ? String(raw.createdByName) : (raw.fromName ? String(raw.fromName) : undefined),
    createdAt: String(raw.createdAt || raw.created_at || ''),
    updatedAt: String(raw.updatedAt || raw.updated_at || ''),
    dueAt: raw.dueAt ? String(raw.dueAt) : (raw.due_at ? String(raw.due_at) : undefined),
    tags: raw.tags as string[] | undefined,
    skills: raw.skills as string[] | undefined,
    workflowId: raw.workflowId ? String(raw.workflowId) : undefined,
    stepIndex: raw.stepIndex !== undefined ? Number(raw.stepIndex) : undefined,
  };
}

function adaptTaskBoard(raw: CfResponse): { pending: Task[]; processing: Task[]; done: Task[] } {
  const board = (raw.board || raw) as Record<string, unknown>;
  const pick = (key: string, status: TaskStatus): Task[] =>
    ((board[key] || []) as Array<Record<string, unknown>>).map(t => adaptTask(t, status));
  return {
    pending: pick('pending', 'pending'),
    processing: pick('processing', 'processing'),
    done: pick('done', 'done'),
  };
}

// 工作流：云函数 status "running" → 前端 "active"
// step 字段：index/worker/task/status/result/taskId → assignedTo/description/output
//
// Issue #30 断点 2：原表漏了后端真实存在的 `done`（实测 5 条现存工作流里
// `running×4` + `done×1`），done 态回落为 draft → 操作列亮「启动」按钮，
// 可把跑完的流程再启动一遍（误重启风险）。
//
// 同时补「未知词不静默吞」机制（防词汇漂移复发，Issue #30 六节第 2 条）：
// 后端将来新增 cancelled / archived 等词汇时，此处显式 warn 并保留原文，
// 不再悄悄回落成 draft 假装是草稿；未知态由页面按「终态未知」保守处理
// （见 workflow-panel 的操作列白名单），徽章里直接显示后端原文。
export const WF_STATUS_MAP: Record<string, WorkflowStatus> = {
  pending: 'draft',
  draft: 'draft',
  running: 'active',
  active: 'active',
  paused: 'paused',
  done: 'completed',
  completed: 'completed',
  failed: 'failed',
};

/** 后端工作流状态 → 前端 WorkflowStatus；未知词 warn + 回退 draft 并保留原文
 *  返回值第二个成员 = 是否为「未登记词」（供 UI 判定是否走原文徽章）。 */
export function mapWorkflowStatus(rawStatus: string): { status: WorkflowStatus; unknown: boolean } {
  const mapped = WF_STATUS_MAP[rawStatus];
  if (mapped) return { status: mapped, unknown: false };
  // 空状态按「未知」处理，不伪装成 draft
  console.warn(
    `[api-client] 未登记的工作流状态「${rawStatus || '(空)'}」——WF_STATUS_MAP 需要补充映射（Issue #30 词汇漂移防线）`,
  );
  return { status: 'draft', unknown: true };
}

function adaptWorkflowStep(raw: Record<string, unknown>): WorkflowStep {
  return {
    index: Number(raw.index) || 0,
    title: String(raw.title || raw.task || `步骤 ${(Number(raw.index) || 0) + 1}`),
    description: String(raw.description || raw.task || ''),
    skills: (raw.skills as string[]) || [],
    assignedTo: raw.assignedTo ? String(raw.assignedTo) : (raw.worker ? String(raw.worker) : undefined),
    status: (String(raw.status) as TaskStatus) || 'pending',
    startedAt: raw.startedAt as string | undefined,
    completedAt: raw.completedAt as string | undefined,
    output: raw.output ? String(raw.output) : (raw.result ? String(raw.result) : undefined),
    taskId: raw.taskId ? String(raw.taskId) : undefined,
  };
}

function adaptWorkflow(raw: Record<string, unknown>): Workflow {
  const rawStatus = String(raw.status || 'draft');
  const { status, unknown } = mapWorkflowStatus(rawStatus);
  return {
    id: String(raw.id || ''),
    name: String(raw.name || ''),
    description: String(raw.description || ''),
    status,
    // 后端原始状态：未知词时 UI 直接显示原文（不静默吞），已知词时与 status 一致
    rawStatus: unknown ? rawStatus : undefined,
    steps: ((raw.steps || []) as Array<Record<string, unknown>>).map(s => adaptWorkflowStep(s)),
    currentStep: Number(raw.currentStep) || 0,
    createdBy: String(raw.createdBy || ''),
    createdAt: String(raw.createdAt || raw.created_at || ''),
    updatedAt: String(raw.updatedAt || raw.updated_at || raw.createdAt || ''),
    completedAt: raw.completedAt as string | undefined,
  };
}

// workflow-list: { ok, workflows: [...], total } → Workflow[]
function adaptWorkflowList(raw: CfResponse): Workflow[] {
  const list = (raw.workflows || raw.data || []) as Array<Record<string, unknown>>;
  return list.map(w => adaptWorkflow(w));
}

// workflow-status: { ok, workflow: {...} } → Workflow
function adaptWorkflowStatus(raw: CfResponse): Workflow {
  const wf = (raw.workflow || raw.data || raw) as Record<string, unknown>;
  return adaptWorkflow(wf);
}

/** 「后端 action 未部署」的确定性判定（Issue #30 §3.1-5 诚实降级，零假成功）。
 *  云函数对未注册 action 的实测响应形态：`{ok:false, error:"Unknown action: <name>"}`。
 *  仅供 UI 文案分流使用；判定本身不掩盖错误，只把「后端未升级」与「业务规则拒绝」
 *  （如 running 不可删）区分开，避免笼统「失败」误导。 */
export function isUnknownActionError(message?: string): boolean {
  if (!message) return false;
  return /unknown action/i.test(message) || /未(注册|部署|升级)/.test(message);
}

function adaptWorker(raw: Record<string, unknown>): Worker {
  // 云函数 status: "active" → 前端 "online"
  const rawStatus = String(raw.status || 'offline');
  const statusMap: Record<string, WorkerStatus> = {
    active: 'online',
    online: 'online',
    offline: 'offline',
    busy: 'busy',
    idle: 'idle',
  };
  return {
    id: String(raw.id || ''),
    name: String(raw.name || raw.id || ''),
    role: (raw.role as WorkerRole) || 'member',
    desc: String(raw.desc || raw.description || ''),
    platform: (raw.platform as Platform) || '微信',
    status: statusMap[rawStatus] || 'offline',
    skills: raw.skills as string[] | undefined,
    maxConcurrency: Number(raw.maxConcurrency) || 3,
    activeTasks: Number(raw.activeTasks || raw.inProgress || 0),
    pendingTasks: Number(raw.pendingTasks || raw.pending || 0),
    lastHeartbeat: raw.lastHeartbeat as string | undefined,
    lastActive: raw.lastActive as string | undefined,
    inboxCount: Number(raw.inboxCount) || 0,
  };
}

// 群聊消息：云函数返回 { ok, messages: [...] }，每条消息字段为
// _id/from/to/subject/body/result/status/created_at/_bucket/tags/role 等
// 前端 ChatMessage 期望 id/content/timestamp/type/source 等，需做字段映射。
// 同时供 SSE 实时推送的单条消息适配使用。
export function adaptChatMessage(raw: Record<string, unknown>): ChatMessage {
  const bucket = String(raw._bucket || 'chat');
  const source: MessageSource = bucket === 'inbox' ? 'inbox' : bucket === 'legacy' ? 'legacy' : 'chat';
  const status = String(raw.status || '').toLowerCase();
  // 推断消息类型：inbox 消息视为 task；已完成状态视为 task
  let type: MessageType = 'text';
  if (source === 'inbox' || status === 'done' || status === 'completed') {
    type = 'task';
  }
  return {
    id: String(raw._id || raw.id || ''),
    msgId: String(raw._id || raw.id || ''),
    from: String(raw.from || ''),
    fromName: String(raw.fromName || raw.from || ''),
    role: raw.role ? String(raw.role) : undefined,
    content: String(raw.body || raw.subject || raw.result || ''),
    timestamp: String(raw.created_at || raw.updated_at || raw.timestamp || new Date().toISOString()),
    type,
    source,
    tags: (raw.tags as string[]) || undefined,
    priority: raw.priority !== undefined ? Number(raw.priority) : undefined,
    workerId: raw.to ? String(raw.to) : undefined,
  };
}

// P-01: 透传后端分页信号（total/hasMore/filteredCount），
// 后端未部署游标分页时字段缺省 → hasMore=false，前端安全降级
function adaptChat(raw: CfResponse): {
  messages: ChatMessage[];
  total: number;
  hasMore: boolean;
  filteredCount?: number;
  since?: string;
  version?: number;
} {
  const messages = (raw.messages || []) as Array<Record<string, unknown>>;
  return {
    messages: messages.map(adaptChatMessage),
    total: raw.total !== undefined ? Number(raw.total) : messages.length,
    hasMore: Boolean(raw.hasMore),
    filteredCount: raw.filteredCount !== undefined ? Number(raw.filteredCount) : undefined,
    since: raw.since ? String(raw.since) : undefined,
    version: raw.version !== undefined ? Number(raw.version) : undefined,
  };
}

// P-02: send 响应适配 —— 静默回执（silent/silentReason）与 warning 透传，
// 后端尚未部署写侧回执时字段缺省，不影响现有成功/失败判定
function adaptSend(raw: CfResponse): {
  ok: boolean;
  silent?: boolean;
  silentReason?: string;
  warning?: string;
  id?: string;
} {
  return {
    ok: raw.ok !== undefined ? Boolean(raw.ok) : true,
    silent: raw.silent !== undefined ? Boolean(raw.silent) : undefined,
    silentReason: raw.silentReason ? String(raw.silentReason) : undefined,
    warning: raw.warning ? String(raw.warning) : undefined,
    id: raw._id || raw.id ? String(raw._id || raw.id) : undefined,
  };
}


// 群成员列表：云函数 { ok, members: [{ id, name, role, desc, platform, status,
// skills, kickedAt, restoredAt }], total } —— total 为「群成员总数」，
// 实测踢出/软删后仍计入，不能作为分页依据（分页由页面按过滤后长度处理）。
function adaptGroupMembers(raw: CfResponse): { members: Worker[]; total: number } {
  const members = toList<Record<string, unknown>>(raw.members || raw.workers || raw.data);
  return {
    members: members.map(w => adaptWorker(w)),
    total: Number(raw.total) || members.length,
  };
}

// 组织架构：云函数 { ok, tree: { boss: [], vp: [], admins: [], members: [] } }
// 各分组均为 Worker[]，展开为扁平列表（供跨源核对角色分层，非名册真源）
function adaptOrgChart(raw: CfResponse): { nodes: Worker[]; groups: Record<string, Worker[]> } {
  const tree = (raw.tree || raw.data || {}) as Record<string, unknown>;
  const groups: Record<string, Worker[]> = {};
  const nodes: Worker[] = [];
  for (const key of Object.keys(tree)) {
    const list = toList<Record<string, unknown>>(tree[key]).map(w => adaptWorker(w));
    groups[key] = list;
    nodes.push(...list);
  }
  return { nodes, groups };
}

// 适配器映射表
const ADAPTERS: Record<string, (raw: CfResponse) => unknown> = {
  init: adaptInit,
  meta: adaptMeta,
  dashboard: adaptDashboard,
  workers: adaptWorkers,
  chat: adaptChat,
  send: adaptSend,
  load: adaptLoad,
  'online-status': adaptOnlineStatus,
  'task-board': adaptTaskBoard,
  'workflow-list': adaptWorkflowList,
  'workflow-status': adaptWorkflowStatus,
  'group-members': adaptGroupMembers,
  'org-chart': adaptOrgChart,
};

// ---- API 客户端 ----

class ApiClient {
  private instance: AxiosInstance;

  constructor() {
    this.instance = axios.create({
      baseURL: getApiBase(),
      timeout: 15000,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    // 请求拦截器
    this.instance.interceptors.request.use(
      (config) => {
        config.baseURL = getApiBase();
        const secret = getStoredApiSecret();
        if (secret && config.method?.toLowerCase() === 'post') {
          // P-08: 凭证仅走 X-API-Secret 请求头（后端 checkSendAuth 本就支持），
          // 不再拼进 query —— query 会进入网关/代理访问日志，扩大泄漏面
          config.headers = config.headers || {};
          config.headers['X-API-Secret'] = secret;
        }
        return config;
      },
      (error) => Promise.reject(error),
    );

    // 响应拦截器：云函数原始响应 → 统一 ApiResponse 格式
    this.instance.interceptors.response.use(
      (response) => {
        const raw = response.data as CfResponse;
        const action = (response.config.params?.action as string) || '';
        return adaptResponse(raw, action);
      },
      (error) => {
        if (error.response) {
          const msg = error.response.data?.error || error.message;
          return Promise.reject(new Error(msg));
        }
        if (error.code === 'ECONNABORTED') {
          return Promise.reject(new Error('请求超时，请检查网络连接'));
        }
        return Promise.reject(error);
      },
    );
  }

  async get<T = unknown>(action: string, params?: Record<string, unknown>): Promise<ApiResponse<T>> {
    return this.instance.get('', {
      params: { action, ...params },
    });
  }

  async post<T = unknown>(action: string, data?: Record<string, unknown>, params?: Record<string, unknown>): Promise<ApiResponse<T>> {
    return this.instance.post('', data, {
      params: { action, ...params },
    });
  }

  createEventSource(action: string, params?: Record<string, string>): EventSource {
    const query = new URLSearchParams({ action, ...params }).toString();
    const url = `${getApiBase()}?${query}`;
    return new EventSource(url);
  }
}

export const apiClient = new ApiClient();
