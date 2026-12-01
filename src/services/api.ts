// ============================================================
// Worker Dashboard v5 — API 服务层（按业务模块拆分）
// ============================================================

import { apiClient } from './api-client';
import type {
  DashboardData,
  ChatMessage,
  Task,
  Workflow,
  Worker,
  Alert,
  ClusterStats,
  InitData,
  OrgNode,
  Visitor,
  ConfirmationStatus,
  TaskComment,
} from '@types/index';

export { isUnknownActionError } from './api-client';

// ============ 初始化 & 元数据 ============

export const initApi = {
  /** 前端初始化：获取版本、花名册、配置 */
  init: () => apiClient.get<InitData>('init'),

  /** 获取元数据（动态花名册、访客列表） */
  meta: () => apiClient.get<{ roster: Worker[]; visitors: Visitor[]; trustLevels: Record<string, string> }>('meta'),
};

// ============ 看板 & 状态 ============

export const dashboardApi = {
  /** 看板主页数据 */
  getDashboard: () => apiClient.get<DashboardData>('dashboard'),

  /** 事件时间线 */
  getTimeline: (workerId?: string) => apiClient.get<{ events: unknown[] }>('timeline', workerId ? { workerId } : undefined),

  /** 集群统计 */
  getStats: () => apiClient.get<ClusterStats>('stats'),

  /** 在线状态 */
  getOnlineStatus: () => apiClient.get<{ workers: Record<string, { online: boolean; lastSeen: string }> }>('online-status'),

  /** 工人列表 */
  getWorkers: () => apiClient.get<Worker[]>('workers'),

  /** 负载看板 */
  getLoad: () => apiClient.get<{ workers: Worker[] }>('load'),
};

// ============ 群聊消息 ============

/** send 响应（P-02: 静默回执与 warning 由适配层透传） */
export interface SendResult {
  ok: boolean;
  silent?: boolean;
  silentReason?: string;
  warning?: string;
  id?: string;
}

export const chatApi = {
  /**
   * 获取群聊消息（P-01: 支持 before 游标向上翻页；后端部署游标分页前，
   * before 参数被忽略、hasMore 恒为 false，前端安全降级）
   */
  getMessages: (params?: { since?: string; before?: string; limit?: number }) =>
    apiClient.get<{
      messages: ChatMessage[];
      total: number;
      hasMore: boolean;
      filteredCount?: number;
      since?: string;
      version?: number;
    }>('chat', params as Record<string, unknown>),

  /**
   * 发送消息（后端认 body/text + from）。
   * P-08: from 由调用方显式给出（管理员会话为 CEO；访客会话不传，
   * 由后端按其鉴权态判定身份），API 层不再静默兜底 'CEO'。
   */
  sendMessage: (data: { content: string; from?: string; to?: string; subject?: string }) =>
    apiClient.post<SendResult>('send', {
      body: data.content,
      text: data.content,
      from: data.from,
      to: data.to,
      subject: data.subject,
    }),

  /** SSE 流式订阅（P-09: 后端读 params.longPoll，参数名同步修正） */
  subscribeStream: (params?: { v?: number; longPoll?: string }) =>
    apiClient.createEventSource('stream', params as Record<string, string>),

  /** 长轮询 */
  watch: (version?: number) => apiClient.get<{ messages: ChatMessage[]; v: number }>('watch', version ? { v: version } : undefined),
};

// ============ 任务看板 & 派活 ============

export const taskApi = {
  /** 任务看板 */
  getTaskBoard: (params?: { status?: string; workerId?: string }) =>
    apiClient.get<{ pending: Task[]; processing: Task[]; done: Task[] }>('task-board', params as Record<string, unknown>),

  /** 智能派活（后端认 subject/body） */
  dispatch: (data: { title: string; description?: string; skills?: string[]; worker?: string; priority?: number }) =>
    apiClient.post<Task>('dispatch', {
      subject: data.title,
      body: data.description || data.title,
      worker: data.worker,
    }),

  /** 工人汇报 */
  report: (data: { taskId: string; status: string; output?: string }) =>
    apiClient.post<Task>('report', data),

  /** 获取任务评论 */
  getComments: (taskId: string) =>
    apiClient.get<TaskComment[]>('task-comments', { taskId }),

  /** 添加任务评论 */
  addComment: (data: { taskId: string; content: string }) =>
    apiClient.post<TaskComment>('task-comments-add', data),
};

// ============ 工作流 ============

export const workflowApi = {
  /** 创建工作流（后端 steps 格式: [{ task, worker? }]） */
  create: (data: {
    name: string;
    description?: string;
    steps: { title: string; description?: string; worker?: string }[];
    confirmed?: boolean;
    from?: string;
  }) =>
    apiClient.post<Workflow>('workflow-create', {
      name: data.name,
      description: data.description,
      from: data.from || 'CEO',
      confirmed: data.confirmed ?? data.steps.length >= 3,
      steps: data.steps.map((s) => ({
        task: s.description || s.title,
        worker: s.worker || null,
      })),
    }),

  /** 启动工作流 */
  start: (data: { workflowId: string; worker?: string }) =>
    apiClient.post<Workflow>('workflow-start', data),

  /** 推进工作流 */
  advance: (data: { workflowId: string; output?: string }) =>
    apiClient.post<Workflow>('workflow-advance', data),

  /**
   * 改工作流（Issue #30 §3.1-2）。
   * 契约（docs/spec/workflow-crud-contract.md §2）：仅 draft 全量可改；
   * running 仅 index ≥ currentStep 的未开始步骤；终态 400 拒绝。
   * steps 与 create 同形（task/worker），保留既有权威字段名。
   * 后端 action 未部署时返回 `Unknown action: workflow-update`，
   * 由调用方按「诚实降级」提示（零假成功）。
   */
  update: (data: {
    workflowId: string;
    name?: string;
    description?: string;
    steps?: { title: string; description?: string; worker?: string }[];
    from?: string;
  }) =>
    apiClient.post<Workflow>('workflow-update', {
      workflowId: data.workflowId,
      name: data.name,
      description: data.description,
      from: data.from || 'CEO',
      ...(data.steps
        ? {
            steps: data.steps.map((s) => ({
              task: s.description || s.title,
              worker: s.worker || null,
            })),
          }
        : {}),
    }),

  /**
   * 删工作流（Issue #30 §3.1-2）。
   * 契约 §2：非 running 才可删；running 返回明确文案；
   * 删工作流**不撤**已派发 taskId（审计可回看）。
   */
  remove: (data: { workflowId: string; from?: string }) =>
    apiClient.post<{ ok: boolean }>('workflow-delete', {
      workflowId: data.workflowId,
      from: data.from || 'CEO',
    }),

  /** 查询工作流状态 */
  getStatus: (workflowId: string) =>
    apiClient.get<Workflow>('workflow-status', { workflowId }),

  /** 工作流列表 */
  list: (params?: { limit?: number }) =>
    apiClient.get<Workflow[]>('workflow-list', params as Record<string, unknown>),
};

// ============ 告警 & 自愈 ============

export const alertApi = {
  /** 健康扫描 */
  healScan: () => apiClient.get<{ issues: Alert[] }>('heal-scan'),

  /** 执行修复 */
  heal: (data: { taskId: string; action: string }) =>
    apiClient.post('heal', data),

  /** 告警反馈 */
  feedback: (data: { alertId: string; type: 'ack' | 'dismiss' }) =>
    apiClient.post('alert-feedback', data),

  /** 告警反馈统计 */
  feedbackStats: () => apiClient.get<Record<string, { ack: number; dismiss: number }>>('alert-feedback-stats'),
};

// ============ 消息确认 ============

export const confirmationApi = {
  /** 确认消息 */
  confirm: (data: { msgId: string }) =>
    apiClient.post('confirm', data),

  /** 确认列表 */
  getConfirmations: () => apiClient.get<ConfirmationStatus[]>('confirmations'),

  /** 未确认列表 */
  getUnconfirmed: () => apiClient.get<ConfirmationStatus[]>('unconfirmed'),
};

// ============ 组织管理 ============

export const orgApi = {
  /** 组织架构（分组 Worker[]，含 boss/vp/admins/members） */
  getChart: () => apiClient.get<{ nodes: Worker[]; groups: Record<string, Worker[]> }>('org-chart'),

  /**
   * 添加成员。
   * desc/platform 为新增可选字段：Issue #5 范围 1 要求表单采集 id/name/role/desc/platform，
   * 原实现只透传 id/name/role，后两项会被静默丢弃（有 UI 无落库 = 假入口）。
   * 保持可选，避免破坏既有调用方。
   */
  addMember: (data: { id: string; name: string; role: string; desc?: string; platform?: string }) =>
    apiClient.post('org-add-member', data),

  /** 删除成员（boss/owner 由后端拒绝，前端另有硬门槛不发请求） */
  deleteMember: (data: { id: string }) =>
    apiClient.post('org-delete-member', data),

  /**
   * 群成员列表（工人页唯一真源）。
   * total 为群成员总数，踢出后仍计入 —— 不可作为分页依据。
   */
  getGroupMembers: () => apiClient.get<{ members: Worker[]; total: number }>('group-members'),

  /** 踢出成员（软删，置 offline，可 restore） */
  kickMember: (data: { id: string; reason?: string }) =>
    apiClient.post('kick-member', data),

  /** 恢复成员（软删撤销，回 active） */
  restoreMember: (data: { id: string }) =>
    apiClient.post('restore-member', data),
};

// ============ 访客认证 ============

export const visitorApi = {
  /** 验证访客 */
  verify: (data: { email: string; code: string }) =>
    apiClient.post<Visitor>('verify-visitor', data),

  /** 访客状态 */
  getStatus: () => apiClient.get<Visitor>('visitor-status'),
};
