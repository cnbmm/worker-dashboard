// ============================================================
// 头脑风暴 API — 走 worker-dashboard 云函数（避免 /orchestrator-api HTML 404）
// ============================================================

import { getStoredApiBase, getStoredApiSecret } from '@stores/settings-store';

async function dashboardBrainstormRequest<T>(
  action: string,
  init?: RequestInit & { query?: Record<string, string | number> },
): Promise<T> {
  const secret = getStoredApiSecret();
  if (!secret) throw new Error('请先在系统管理中配置 API Secret');

  const base = getStoredApiBase();
  const url = new URL(base);
  url.searchParams.set('action', action);
  url.searchParams.set('secret', secret);
  Object.entries(init?.query || {}).forEach(([key, value]) => {
    url.searchParams.set(key, String(value));
  });

  const res = await fetch(url.toString(), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-API-Secret': secret,
      ...(init?.headers || {}),
    },
  });

  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  if (!contentType.includes('application/json')) {
    if (text.trimStart().startsWith('<!DOCTYPE') || text.trimStart().startsWith('<html')) {
      throw new Error('API 地址无效（返回了 HTML 页面）。请在「系统管理」检查 API 地址配置。');
    }
    throw new Error(text.slice(0, 120) || `请求失败 (${res.status})`);
  }

  const data = JSON.parse(text) as T & { ok?: boolean; error?: string };
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

export interface BrainstormTopic {
  id: string;
  title: string;
  proposer: string;
  status: string;
  createdAt: string;
}

export interface BrainstormContribution {
  workerId: string;
  workerName: string;
  round: number;
  content: string;
  timestamp: string;
}

export interface BrainstormSession {
  id: string;
  topicId: string;
  topicTitle: string;
  status: string;
  participants: string[];
  contributions: BrainstormContribution[];
  conclusion?: {
    summary: string;
    keyPoints: string[];
    actionItems: string[];
    dissent?: string;
  };
  createdAt: string;
  completedAt?: string;
}

export const brainstormApi = {
  listTopics: () => dashboardBrainstormRequest<{ topics: BrainstormTopic[] }>('brainstorm-topics'),

  addTopic: (title: string, proposer?: string) =>
    dashboardBrainstormRequest<{ topic: BrainstormTopic }>('brainstorm-topics', {
      method: 'POST',
      body: JSON.stringify({ title, proposer }),
    }),

  listSessions: (limit = 20) =>
    dashboardBrainstormRequest<{ sessions: BrainstormSession[] }>('brainstorm-sessions', {
      query: { limit },
    }),

  getSession: (id: string) =>
    dashboardBrainstormRequest<{ session: BrainstormSession }>('brainstorm-session', {
      query: { id },
    }),

  run: (payload: {
    topicId?: string;
    title?: string;
    workerIds?: string[];
    rounds?: number;
    broadcast?: boolean;
  }) =>
    dashboardBrainstormRequest<{ session: BrainstormSession }>('brainstorm-run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
