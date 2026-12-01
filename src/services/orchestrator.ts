// ============================================================
// Worker Dashboard v5 — 编排引擎 API
// ============================================================

import { getOrchestratorBase, orchRequest } from '@services/orchestrator-client';

export interface OrchestratorStep {
  task: string;
  worker?: string | null;
  skills?: string[];
}

export interface OrchestratorPlan {
  name: string;
  summary: string;
  steps: OrchestratorStep[];
}

export interface OrchestrateResult {
  ok: boolean;
  error?: string;
  plan?: OrchestratorPlan;
  workflowId?: string;
  assignedTo?: string;
  message?: string;
}

export const orchestratorApi = {
  /** LLM 拆解预览 */
  decompose: (instruction: string, context?: string) =>
    orchRequest<{ plan: OrchestratorPlan }>('/decompose', {
      method: 'POST',
      body: JSON.stringify({ instruction, context }),
    }),

  /** 完整编排执行 */
  orchestrate: (payload: {
    instruction: string;
    context?: string;
    autoStart?: boolean;
    broadcast?: boolean;
    plan?: OrchestratorPlan;
  }) =>
    orchRequest<OrchestrateResult>('/orchestrate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  health: async () => {
    // A10: 探活必须带超时——编排服务不可达时 UI 不能永久挂起
    const res = await fetch(`${getOrchestratorBase()}/health`, {
      signal: AbortSignal.timeout(10000),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error('编排服务不可用，请检查 Orchestrator 地址');
    }
    return res.json();
  },
};
