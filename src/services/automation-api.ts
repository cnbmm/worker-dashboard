// ============================================================
// 自动化规则引擎 API（orchestrator 后端）
// ============================================================

import type { AutomationLog, AutomationRule, IntelligencePolicy } from '@types/index';
import { orchRequest } from '@services/orchestrator-client';

export const automationApi = {
  getConfig: () =>
    orchRequest<{ policy: IntelligencePolicy; rules: AutomationRule[]; updatedAt: string }>(
      '/automation/config',
    ),

  saveConfig: (payload: { policy?: IntelligencePolicy; rules?: AutomationRule[] }) =>
    orchRequest<{ policy: IntelligencePolicy; rules: AutomationRule[] }>('/automation/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  upsertRule: (rule: AutomationRule) =>
    orchRequest<{ rules: AutomationRule[] }>('/automation/rules', {
      method: 'POST',
      body: JSON.stringify(rule),
    }),

  deleteRule: (id: string) =>
    orchRequest<{ rules: AutomationRule[] }>(`/automation/rules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getLogs: (limit = 50) =>
    orchRequest<{ logs: AutomationLog[] }>(`/automation/logs?limit=${limit}`),

  tick: () =>
    orchRequest<{ events: number; executed: number; logs: AutomationLog[] }>('/automation/tick', {
      method: 'POST',
      body: '{}',
    }),
};
