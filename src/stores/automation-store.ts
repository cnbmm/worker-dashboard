// ============================================================
// Worker Dashboard v5 — 智能化 & 自动化 策略状态 (Zustand)
// 用途: 持久化智能派活策略 + 自动化规则引擎配置
// 说明: 当前基于 localStorage 本地持久化，后端云函数支持
//       intelligence-config / automation-rules 等 action 后，
//       将 load/save 改为 API 调用即可，UI 层无需改动。
// ============================================================

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import type { IntelligencePolicy, AutomationRule, AutomationLog, AutonomyLevel, RuleTrigger, RuleAction } from '@types/index';

// ---- 默认智能化策略 ----
const DEFAULT_POLICY: IntelligencePolicy = {
  dispatchWeights: {
    skillMatch: 40,
    loadBalance: 25,
    successRate: 20,
    responseSpeed: 15,
  },
  alertPolicy: {
    aggregationWindowSec: 300,
    aggregationThreshold: 3,
    autoSeverity: true,
    rootCauseAnalysis: true,
    cooldownMinutes: 15,
  },
  autoDispatchEnabled: true,
  chatSummaryEnabled: true,
  intentRecognition: true,
  workerRiskDynamic: false,
};

// ---- 预置自动化规则（基于 docs/worker-autonomy-list.md 自治清单）----
const DEFAULT_RULES: AutomationRule[] = [
  {
    id: 'rule-auto-heal',
    name: '告警自动自愈',
    description: '命中自治清单（green 低风险）范围的告警，自动执行 heal 修复',
    trigger: 'alert',
    action: 'auto_heal',
    conditions: 'severity != critical 且 命中 green 自治项',
    autonomyLevel: 'green',
    cooldownSeconds: 300,
    status: 'enabled',
    triggerCount: 0,
    createdAt: '2026-06-21T00:00:00.000Z',
  },
  {
    id: 'rule-auto-dispatch',
    name: '新任务自动派活',
    description: '任务进入看板后，按智能策略自动匹配工人并派发',
    trigger: 'task_created',
    action: 'auto_dispatch',
    conditions: 'autoDispatchEnabled = true 且 未指定 worker',
    autonomyLevel: 'green',
    cooldownSeconds: 0,
    status: 'enabled',
    triggerCount: 0,
    createdAt: '2026-06-21T00:00:00.000Z',
  },
  {
    id: 'rule-heartbeat-escalate',
    name: '心跳超时升级',
    description: '工人心跳超时，自动标记离线并升级告警',
    trigger: 'heartbeat_timeout',
    action: 'escalate',
    conditions: 'lastHeartbeat 超过 90s',
    autonomyLevel: 'yellow',
    cooldownSeconds: 600,
    status: 'enabled',
    triggerCount: 0,
    createdAt: '2026-06-21T00:00:00.000Z',
  },
  {
    id: 'rule-low-risk-merge',
    name: '低风险 PR 自动合并',
    description: '测试通过的低风险 PR 自动合并，群聊事后报备',
    trigger: 'pr_merged',
    action: 'auto_merge',
    conditions: '测试通过 且 风险评估 = low',
    autonomyLevel: 'yellow',
    cooldownSeconds: 0,
    status: 'disabled',
    triggerCount: 0,
    createdAt: '2026-06-21T00:00:00.000Z',
  },
  {
    id: 'rule-workflow-stuck',
    name: '工作流卡顿通知',
    description: '工作流步骤超时未推进，自动通知负责人',
    trigger: 'workflow_stuck',
    action: 'notify',
    conditions: '当前步骤停留超过 30 分钟',
    autonomyLevel: 'green',
    cooldownSeconds: 1800,
    status: 'enabled',
    triggerCount: 0,
    createdAt: '2026-06-21T00:00:00.000Z',
  },
];

interface AutomationState {
  policy: IntelligencePolicy;
  rules: AutomationRule[];
  logs: AutomationLog[];

  // ---- 策略 Actions ----
  updatePolicy: (patch: Partial<IntelligencePolicy>) => void;
  updateDispatchWeights: (patch: Partial<IntelligencePolicy['dispatchWeights']>) => void;
  updateAlertPolicy: (patch: Partial<IntelligencePolicy['alertPolicy']>) => void;
  resetPolicy: () => void;

  // ---- 规则 Actions ----
  addRule: (rule: Omit<AutomationRule, 'id' | 'createdAt' | 'triggerCount' | 'status'> & { status?: AutomationRule['status'] }) => void;
  updateRule: (id: string, patch: Partial<AutomationRule>) => void;
  deleteRule: (id: string) => void;
  toggleRule: (id: string) => void;

  // ---- 日志 Actions ----
  clearLogs: () => void;
  setFromRemote: (payload: { policy?: IntelligencePolicy; rules?: AutomationRule[]; logs?: AutomationLog[] }) => void;
}

const genId = () => `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

export const useAutomationStore = create<AutomationState>()(
  persist(
    immer((set) => ({
      policy: DEFAULT_POLICY,
      rules: DEFAULT_RULES,
      logs: [],

      // ---- 策略 ----
      updatePolicy: (patch) =>
        set((state) => {
          Object.assign(state.policy, patch);
        }),

      updateDispatchWeights: (patch) =>
        set((state) => {
          Object.assign(state.policy.dispatchWeights, patch);
        }),

      updateAlertPolicy: (patch) =>
        set((state) => {
          Object.assign(state.policy.alertPolicy, patch);
        }),

      resetPolicy: () =>
        set((state) => {
          state.policy = DEFAULT_POLICY;
        }),

      // ---- 规则 ----
      addRule: (rule) =>
        set((state) => {
          state.rules.unshift({
            ...rule,
            id: genId(),
            status: rule.status || 'enabled',
            triggerCount: 0,
            createdAt: new Date().toISOString(),
          });
        }),

      updateRule: (id, patch) =>
        set((state) => {
          const rule = state.rules.find((r) => r.id === id);
          if (rule) Object.assign(rule, patch);
        }),

      deleteRule: (id) =>
        set((state) => {
          state.rules = state.rules.filter((r) => r.id !== id);
        }),

      toggleRule: (id) =>
        set((state) => {
          const rule = state.rules.find((r) => r.id === id);
          if (rule) {
            rule.status = rule.status === 'enabled' ? 'disabled' : 'enabled';
          }
        }),

      // ---- 日志 ----
      clearLogs: () =>
        set((state) => {
          state.logs = [];
        }),

      setFromRemote: (payload) =>
        set((state) => {
          if (payload.policy) state.policy = payload.policy;
          if (payload.rules) state.rules = payload.rules;
          if (payload.logs) state.logs = payload.logs;
        }),
    })),
    {
      name: 'wd-automation-store',
      version: 1,
    },
  ),
);

// ---- 选项常量（供 UI 下拉使用）----
export const AUTONOMY_LEVEL_OPTIONS: { label: string; value: AutonomyLevel; theme: 'success' | 'warning' | 'danger' }[] = [
  { label: '低风险·自主执行', value: 'green', theme: 'success' },
  { label: '中风险·事后报备', value: 'yellow', theme: 'warning' },
  { label: '高风险·需授权', value: 'red', theme: 'danger' },
];

export const RULE_TRIGGER_OPTIONS: { label: string; value: RuleTrigger }[] = [
  { label: '告警产生', value: 'alert' },
  { label: '心跳超时', value: 'heartbeat_timeout' },
  { label: '任务创建', value: 'task_created' },
  { label: 'PR 合并', value: 'pr_merged' },
  { label: '定时调度', value: 'schedule' },
  { label: '工作流卡顿', value: 'workflow_stuck' },
];

export const RULE_ACTION_OPTIONS: { label: string; value: RuleAction }[] = [
  { label: '自动自愈', value: 'auto_heal' },
  { label: '自动派活', value: 'auto_dispatch' },
  { label: '创建 Issue', value: 'create_issue' },
  { label: '通知', value: 'notify' },
  { label: '自动合并 PR', value: 'auto_merge' },
  { label: '升级人工', value: 'escalate' },
];
