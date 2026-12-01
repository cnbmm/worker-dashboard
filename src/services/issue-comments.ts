// ============================================================
// Worker Dashboard — F1(v2) Issue 楼只读服务
// 数据源: CNB OpenAPI `GET /{repo}/-/issues/{iid}/comments`
// 实测(2026-09-11, Issue #11 v2): 该接口**非匿名可读**——
//   - 无凭证: 401 {"errcode":16,"errmsg":"The task will not run because the user is not logged in."}
//   - 带 Authorization: Bearer <token>: 200 + 评论数组
// 故 v2 修订为「选配只读凭证」: settings-store.cnbToken（localStorage 持久化，
// 系统管理页输入），请求仅走 Authorization 头，**凭证不落 URL**；
// 未配置时抛出明确错误态（不静默、不伪造），由调用方渲染配置指引。
// 说明: 本服务直连 api.cnb.cool（与云函数不同源），故用原生 fetch，
//       不复用 services/api-client（后者面向云函数 ?action= 契约）。
// ============================================================

import platform from '../../config/platform.json';
import { getStoredCnbToken } from '@stores/settings-store';

/** CNB 评论作者（OpenAPI 返回子集，仅取渲染所需字段） */
export interface IssueCommentAuthor {
  username: string;
  nickname: string;
  avatar: string;
  is_npc: boolean;
}

/** CNB 评论（OpenAPI 返回子集） */
export interface IssueComment {
  id: string;
  body: string;
  author: IssueCommentAuthor;
  created_at: string;
  updated_at: string;
}

/** Issue #11 §一: 数据源固定为 cnbmm/worker-dashboard Issue #8 评论区 */
export const ISSUE_MIRROR_REPO = 'cnbmm/worker-dashboard';
export const ISSUE_MIRROR_IID = 8;
export const ISSUE_MIRROR_API = `https://api.cnb.cool/${ISSUE_MIRROR_REPO}/-/issues/${ISSUE_MIRROR_IID}/comments`;
export const ISSUE_MIRROR_URL = `https://cnb.cool/${ISSUE_MIRROR_REPO}/-/issues/${ISSUE_MIRROR_IID}`;
/** 请求页大小（服务端实测上限 10，传更大值无效） */
export const ISSUE_MIRROR_PAGE_SIZE = 50;
/** 分页安全上限（防接口异常时无限翻页） */
export const ISSUE_MIRROR_MAX_PAGES = 20;

/** 凭证缺失时的专用错误标记（供 UI 区分「未配置」与「请求失败」两种错误态） */
export const CNB_TOKEN_MISSING = 'CNB_TOKEN_MISSING';

/** F3(v3): relay-gateway 只读评论代理 —— 令牌服务端持有，浏览器零配置。
 *  代理失败（网关未配令牌/网络异常）时回退直连 + 本地 cnbToken 的 v2 老路。 */
export const RELAY_COMMENTS_API = `${platform.urls.workerDashboardGateway}/relay/issue-comments`;

/** 经 relay-gateway 代理拉取单页评论（无需本地凭证）。失败抛错，由调用方决定回退。 */
async function fetchPageViaProxy(page: number): Promise<IssueComment[]> {
  const resp = await fetch(
    `${RELAY_COMMENTS_API}?issue=${ISSUE_MIRROR_IID}&page=${page}&page-size=${ISSUE_MIRROR_PAGE_SIZE}`,
    { method: 'GET', headers: { Accept: 'application/json' } },
  );
  if (!resp.ok) {
    let detail = '';
    try {
      detail = await resp.text();
    } catch {
      detail = '';
    }
    throw new Error(`HTTP ${resp.status}${detail ? ` ${detail.slice(0, 120)}` : ''}`);
  }
  const data = (await resp.json()) as { ok?: boolean; data?: IssueComment[] };
  return Array.isArray(data?.data) ? data.data : [];
}

/**
 * 拉取单页评论（只读）。
 * @throws Error —— 未配置 cnbToken 时 message=CNB_TOKEN_MISSING；
 *         非 2xx 时 message=`HTTP <status>`（含服务端错误体摘要）。
 */
async function fetchPage(token: string, page: number): Promise<IssueComment[]> {
  const resp = await fetch(`${ISSUE_MIRROR_API}?page=${page}&page-size=${ISSUE_MIRROR_PAGE_SIZE}`, {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.cnb.api+json',
      // 凭证仅走请求头，不落 URL（避免进入网关/代理访问日志）
      Authorization: `Bearer ${token}`,
    },
  });

  if (!resp.ok) {
    let detail = '';
    try {
      detail = await resp.text();
    } catch {
      detail = '';
    }
    throw new Error(`HTTP ${resp.status}${detail ? ` ${detail.slice(0, 200)}` : ''}`);
  }

  const data = (await resp.json()) as IssueComment[] | { data?: IssueComment[] };
  // OpenAPI 可能返回数组或 {data: []} 两种形态，统一归一为数组
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

/**
 * 拉取 Issue 楼**全量**评论（分页累积）。
 * v3 策略：代理优先（零配置）；代理整体失败才回退「直连 + 本地 cnbToken」；
 * 两条路都没有才抛 CNB_TOKEN_MISSING（UI 出配置指引）。
 * 代理中途失败时返回已取到的部分（console.warn 留痕），避免整页白屏。
 */
export async function fetchIssueComments(): Promise<IssueComment[]> {
  // ① 代理优先（服务端令牌，免配置）
  try {
    const out: IssueComment[] = [];
    for (let page = 1; page <= ISSUE_MIRROR_MAX_PAGES; page++) {
      const batch = await fetchPageViaProxy(page);
      if (batch.length === 0) return out;
      out.push(...batch);
    }
    return out;
  } catch (proxyErr) {
    console.warn('[issue-comments] relay 代理不可用，回退本地令牌直连:', proxyErr);
  }

  // ② 回退：直连 CNB + 本地只读令牌（v2 老路）
  const token = getStoredCnbToken();
  if (!token) {
    throw new Error(CNB_TOKEN_MISSING);
  }
  const out: IssueComment[] = [];
  for (let page = 1; page <= ISSUE_MIRROR_MAX_PAGES; page++) {
    const batch = await fetchPage(token, page);
    if (batch.length === 0) break;
    out.push(...batch);
  }
  return out;
}
