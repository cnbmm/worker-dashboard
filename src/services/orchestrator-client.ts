import { getStoredApiSecret, getStoredOrchestratorBase } from '@stores/settings-store';

export { DEFAULT_ORCHESTRATOR_BASE } from '@stores/settings-store';

export function getOrchestratorBase(): string {
  return getStoredOrchestratorBase();
}

async function parseJsonResponse<T>(res: Response): Promise<T & { ok?: boolean; error?: string }> {
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();

  if (!contentType.includes('application/json')) {
    if (text.trimStart().startsWith('<!DOCTYPE') || text.trimStart().startsWith('<html')) {
      throw new Error(
        `编排服务地址无效（返回了 HTML 页面）。请在「系统管理」中配置 Orchestrator 地址，当前：${getOrchestratorBase()}`,
      );
    }
    throw new Error(text.slice(0, 120) || `请求失败 (${res.status})`);
  }

  try {
    return JSON.parse(text) as T & { ok?: boolean; error?: string };
  } catch {
    throw new Error('编排服务返回了无效的 JSON 响应');
  }
}

export async function orchRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const secret = getStoredApiSecret();
  if (!secret) throw new Error('请先在系统管理中配置 API Secret');

  const res = await fetch(`${getOrchestratorBase()}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-API-Secret': secret,
      ...(init?.headers || {}),
    },
  });

  const data = await parseJsonResponse<T>(res);
  if (!res.ok || data.ok === false) {
    throw new Error((data as { error?: string }).error || `请求失败 (${res.status})`);
  }
  return data;
}
