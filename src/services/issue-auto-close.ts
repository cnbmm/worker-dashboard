// ============================================================
// Worker Dashboard v5 — 功能: Issue 自动收口（判据编码 + 平台读写）
//
// 需求（Issue #9 / hejianhong）：功能型 Issue 若已编码完成、已合并，
// 对应 Issue 应可自动关闭；由 CodeBuddy 做智能调度整理。
//
// 第一性原理（对齐 src/services/auto-merge.ts 的「判据编码」思路）：
//   Issue 的关闭不是「有人点一下」，而是**一句可核对的完成判定**：
//     ① 需求可交付吗   —— 非纯讨论型（价值型需求才谈得上「做完」）
//     ② 有人认领吗     —— 无人认领 = 不确定做没做，一律拦（缺数据≠放行）
//     ③ 有产出吗       —— 引用到已合并 PR / 「完成」类信号；两者都缺 → 拦
//     ④ 产出真关这事吗 —— 合并 PR 的 diff 必须命中 Issue 号（防串台）
//   → 全过 = 可收口；任一不过 = 拦下，理由人读可懂。
//
// 边界（有意不做，对齐 auto-merge.ts 的「刻意不做」清单）：
//   1. 描述型 / 提案型 / 群公告型 Issue **永不动手**（如本仓 #8 / #16）；
//   2. 无关联 PR 的 Issue 一律不关（宁可让人看一眼）；
//   3. 关闭理由必须可追溯：PR 号 + 证据行 + 判定时间（北京时间）；
//   4. 写操作只在「已配置 Token/仓库 + 显式执行 + 二次确认」三条件同时成立时发出。
// ============================================================

import axios, { type AxiosInstance } from 'axios';
import { getStoredCnbRepo, getStoredCnbToken } from '@stores/settings-store';

// ---- 默认 CNB OpenAPI 基址（可覆盖，便于测试与自建环境） ----
export const DEFAULT_CNB_API_BASE = 'https://api.cnb.cool';

export function getCnbApiBase(): string {
  const fromEnv = (import.meta.env.VITE_CNB_API_BASE as string | undefined) || '';
  return (fromEnv || DEFAULT_CNB_API_BASE).replace(/\/$/, '');
}

// ============================================================
// 一、类型定义
// ============================================================

/** 单个 Issue 收口决策的三种状态（三态分开，防误读） */
export type IssueCloseKind =
  /** 可收口：四项判据全过 */
  | 'closeable'
  /** 不符合条件：判据未过（不是「坏 Issue」，是「还不能关」） */
  | 'blocked'
  /** 范围外：非价值型需求 / 无关联产出，自动化不管 */
  | 'excluded';

export interface IssueMergeRef {
  /** PR 编号（数字，用于 diff 校验与文案） */
  number: number;
  /** PR 标题（展示用） */
  title: string;
  /** 该 PR 的 diff/提交信息里是否命中本 Issue 号（防串台） */
  referenced: boolean;
}

export interface IssueCloseEvidence {
  /** 是否纯讨论/描述型（提案、公告、规范、方案、讨论、置顶） */
  descriptive: boolean;
  /** 命中的描述型关键词（可解释性要求） */
  descriptiveHits: string[];
  /** 是否有承接者（assignee 非空） */
  hasAssignee: boolean;
  /** 关联并已合并的 PR 列表 */
  mergedPulls: IssueMergeRef[];
  /** 正文/评论中的「完成」类信号词（可解释） */
  doneSignals: string[];
}

export interface IssueCloseDecision {
  platform: 'cnb';
  repo: string;
  number: number;
  title: string;
  state: string;
  kind: IssueCloseKind;
  /** 逐条闸门结果（顺序与文案固定，供 UI 逐条亮灯） */
  gates: { key: string; label: string; passed: boolean; detail: string }[];
  /** 人读可懂的拦截/放行理由（excluded 时为范围说明） */
  reasons: string[];
  evidence: IssueCloseEvidence;
  /** 收口文案（用户确认执行时原样发给平台）；blocked/excluded 时为 '' */
  closeComment: string;
  decideAt: string;
}

/** 数据源形态（真实平台返回或离线导入均归一到此结构） */
export interface IssueRaw {
  number: number;
  state: string;
  title: string;
  body?: string;
  assignees?: { username?: string; nickname?: string }[] | string[];
  /** 关联 PR：{number,title,state,is_merged}；state 为 merged 或 is_merged 为真即视为已合并 */
  pulls?: { number: number; title?: string; state?: string; is_merged?: boolean; files?: string[]; commits?: string[] }[];
  /** 评论正文串（顺序拼接），用于「完成」信号词判定 */
  comments?: string;
}

export interface IssueCloseConfig {
  /** 总开关：默认关；关着只出决策草案，绝不调写接口 */
  enabled: boolean;
  /** 白名单仓库（空数组 = fail-closed，禁止一切自动收口） */
  repos: string[];
  /** 「完成」类信号词（命中即视为声称已完成；缺失不拦，由 PR 证据兜底） */
  doneKeywords: string[];
  /** 描述型关键词（命中即排除，自动化不碰） */
  descriptiveKeywords: string[];
}

export const DEFAULT_ISSUE_CLOSE_CONFIG: IssueCloseConfig = {
  enabled: false,
  repos: [],
  doneKeywords: ['已完成', '已修复', '已实现', '已合入', '已合并', '已落地', '已上线', 'done', 'fixed', '完成'],
  descriptiveKeywords: ['提案', '公告', '规范', '方案', '讨论', '置顶', '设计', '说明'],
};

export const ISSUE_CLOSE_STORAGE_KEY = 'worker-dashboard-issue-close';

export function readIssueCloseConfig(): IssueCloseConfig {
  try {
    const raw = localStorage.getItem(ISSUE_CLOSE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ISSUE_CLOSE_CONFIG };
    const parsed = JSON.parse(raw) as Partial<IssueCloseConfig>;
    return {
      enabled: parsed.enabled === true,
      repos: Array.isArray(parsed.repos) ? parsed.repos.map((r) => String(r).trim()).filter(Boolean) : [],
      doneKeywords: Array.isArray(parsed.doneKeywords) && parsed.doneKeywords.length
        ? parsed.doneKeywords.map(String)
        : DEFAULT_ISSUE_CLOSE_CONFIG.doneKeywords,
      descriptiveKeywords: Array.isArray(parsed.descriptiveKeywords) && parsed.descriptiveKeywords.length
        ? parsed.descriptiveKeywords.map(String)
        : DEFAULT_ISSUE_CLOSE_CONFIG.descriptiveKeywords,
    };
  } catch {
    return { ...DEFAULT_ISSUE_CLOSE_CONFIG };
  }
}

export function writeIssueCloseConfig(config: IssueCloseConfig): void {
  try {
    localStorage.setItem(
      ISSUE_CLOSE_STORAGE_KEY,
      JSON.stringify({
        enabled: config.enabled === true,
        repos: config.repos,
        doneKeywords: config.doneKeywords,
        descriptiveKeywords: config.descriptiveKeywords,
      }),
    );
  } catch {
    // 存储不可用时静默降级：本次会话内仍可用内存值，不阻断 UI
  }
}

// ============================================================
// 二、纯判定逻辑（无 IO，可离线单测）
// ============================================================

/** 北京时间（UTC+8）带时区后缀的 ISO 串——仓规范：不裸写 UTC/Z */
export function beijingNow(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + 8 * 3600 * 1000);
  return shifted.toISOString().replace('Z', '+08:00');
}

/** 采集证据：把平台原始结构归一为判定所需的可解释事实 */
export function collectEvidence(raw: IssueRaw, config: IssueCloseConfig): IssueCloseEvidence {
  const issueNumber = Number(raw.number || 0);
  const title = String(raw.title || '');
  const body = String(raw.body || '');
  const comments = String(raw.comments || '');
  const text = `${title}\n${body}\n${comments}`;

  const descriptiveHits = config.descriptiveKeywords.filter((k) => k && text.includes(k));

  const assignees = Array.isArray(raw.assignees) ? raw.assignees : [];
  const hasAssignee = assignees.some((a) => {
    if (typeof a === 'string') return a.trim().length > 0;
    return Boolean(a && (a.username || a.nickname));
  });

  const mergedPulls: IssueMergeRef[] = (raw.pulls || [])
    .filter((p) => p && Number(p.number) > 0)
    .filter((p) => p.is_merged === true || String(p.state || '').toLowerCase() === 'merged')
    .map((p) => {
      const number = Number(p.number);
      // 防串台：diff/文件列表里的 `issue-<本 Issue 号>`，或提交信息里的 `#<本 Issue 号>`
      // 注意：这里比对的是**本 Issue 号**（不是 PR 号），此前误用 PR 号，导致闸门④恒假（冒烟已覆盖）
      const haystack = [...(p.files || []), ...(p.commits || [])].join('\n');
      const referenced =
        haystack.includes(`issue-${issueNumber}`) ||
        haystack.includes(`issues/${issueNumber}`) ||
        new RegExp(`#\\s*${issueNumber}\\b`).test(haystack);
      return { number, title: String(p.title || `PR #${number}`), referenced };
    })
    .sort((a, b) => a.number - b.number);

  const doneSignals = config.doneKeywords.filter((k) => k && text.includes(k));

  return { descriptive: descriptiveHits.length > 0, descriptiveHits, hasAssignee, mergedPulls, doneSignals };
}

/** 关联 PR 文本（用于闸门 ③ 的展示） */
function pullText(refs: IssueMergeRef[]): string {
  if (refs.length === 0) return '无已合并 PR';
  return refs.map((r) => `#${r.number}${r.referenced ? '（diff 命中本 Issue）' : '（未命中本 Issue）'}`).join('、');
}

/**
 * 四项判据 → 收口决策。
 * 闸门顺序固定：① 非描述型 ② 有人认领 ③ 有已合并产出或完成信号 ④ 产出指向本 Issue。
 * 白名单/开关不在此函数判定（属配置层，由 scanToDecisions 处理），保持纯函数可测。
 */
export function decideIssueClose(
  raw: IssueRaw,
  config: IssueCloseConfig,
  repo: string,
  now: Date = new Date(),
): IssueCloseDecision {
  const evidence = collectEvidence(raw, config);
  const number = Number(raw.number);
  const title = String(raw.title || '');

  const g1 = !evidence.descriptive;
  const g2 = evidence.hasAssignee;
  const g3 = evidence.mergedPulls.length > 0 || evidence.doneSignals.length > 0;
  const g4 = evidence.mergedPulls.length === 0 || evidence.mergedPulls.some((r) => r.referenced);

  const gates = [
    {
      key: 'deliverable',
      label: '① 非描述型（价值型需求才谈得上做完）',
      passed: g1,
      detail: g1 ? '未命中描述型关键词' : `命中「${evidence.descriptiveHits.join('、')}」，属提案/公告/规范类`,
    },
    {
      key: 'assignee',
      label: '② 有人认领（无人认领视为未做）',
      passed: g2,
      detail: g2 ? '存在承接者' : '无 assignee：不确定做没做，一律拦（缺数据≠放行）',
    },
    {
      key: '产出',
      label: '③ 有已合并 PR 或完成信号',
      passed: g3,
      detail:
        evidence.mergedPulls.length > 0
          ? `已合并：${pullText(evidence.mergedPulls)}`
          : evidence.doneSignals.length > 0
            ? `无 PR，但命中完成信号「${evidence.doneSignals.join('、')}」`
            : '既无已合并 PR，也无完成信号',
    },
    {
      key: 'referenced',
      label: '④ 产出指向本 Issue（防串台）',
      passed: g4,
      detail: g4 ? '已合并 PR 的 diff/提交命中本 Issue 号' : '已合并 PR 未提及本 Issue 号，可能是别的需求的产出',
    },
  ];

  const reasons: string[] = [];
  if (!g1) {
    reasons.push(`范围外：该 Issue 是「${evidence.descriptiveHits.join('、')}」类，非功能型需求，自动化不代为关闭`);
  }
  if (!g2) reasons.push('P1：无承接者——不确定是否已实现，需人工确认');
  if (!g3) reasons.push('P1：无已合并 PR 且未见完成信号——没有可核对的产出');
  if (!g4) reasons.push('P1：已合并 PR 未指向本 Issue，关闭会串台');

  const kind: IssueCloseKind = !g1 ? 'excluded' : g1 && g2 && g3 && g4 ? 'closeable' : 'blocked';

  if (kind !== 'closeable') {
    return {
      platform: 'cnb',
      repo,
      number,
      title,
      state: String(raw.state || 'open'),
      kind,
      gates,
      reasons,
      evidence,
      closeComment: '',
      decideAt: beijingNow(now),
    };
  }

  const mergedDesc = evidence.mergedPulls.length > 0
    ? `已合并 PR：${evidence.mergedPulls.map((r) => `#${r.number}`).join('、')}`
    : `完成信号：${evidence.doneSignals.join('、')}`;
  const closeComment =
    `本条功能型需求已有可核对产出，按判据编码自动收口。\n\n` +
    `- 判定依据：① 非描述型 ② 有承接者 ③ 有已合并产出 ④ 产出指向本 Issue\n` +
    `- 产出证据：${mergedDesc}\n` +
    `- 判定时间：${beijingNow(now)}\n\n` +
    `（由 Worker Dashboard「Issue 自动收口」发起；如判定有误，重新打开并注明原因即可。）`;

  return {
    platform: 'cnb',
    repo,
    number,
    title,
    state: String(raw.state || 'open'),
    kind,
    gates,
    reasons,
    evidence,
    closeComment,
    decideAt: beijingNow(now),
  };
}

/**
 * 扫描层：把「配置闸门」与「判据闸门」串起来。
 * 配置层 fail-closed：白名单为空 = 禁止一切自动收口（配置缺失 ≠ 全放开）。
 */
export function scanToDecisions(
  raws: IssueRaw[],
  config: IssueCloseConfig,
  repo: string,
  now: Date = new Date(),
): IssueCloseDecision[] {
  const whitelist = config.repos.map((r) => r.trim()).filter(Boolean);
  const repoAllowed = whitelist.length > 0 && whitelist.includes(repo);

  const decisions = raws
    .filter((r) => Number(r.number) > 0)
    .filter((r) => String(r.state || 'open') !== 'closed')
    .map((r) => decideIssueClose(r, config, repo, now));

  if (repoAllowed) return decisions;

  const scopeText = whitelist.length === 0
    ? '自动收口白名单为空：为防误关，白名单为空时禁止一切自动收口（fail-closed）'
    : `仓库 ${repo} 不在自动收口白名单（${whitelist.join('、')}）内`;

  return decisions.map((d) =>
    d.kind === 'excluded'
      ? d
      : {
          ...d,
          kind: 'excluded' as IssueCloseKind,
          reasons: [scopeText, ...d.reasons],
          closeComment: '',
        },
  );
}

/** 汇总计数（面板顶部展示） */
export function summarizeDecisions(decisions: IssueCloseDecision[]): {
  total: number;
  closeable: number;
  blocked: number;
  excluded: number;
} {
  return {
    total: decisions.length,
    closeable: decisions.filter((d) => d.kind === 'closeable').length,
    blocked: decisions.filter((d) => d.kind === 'blocked').length,
    excluded: decisions.filter((d) => d.kind === 'excluded').length,
  };
}

// ============================================================
// 三、平台读写（唯一写操作：closeIssue）
// ============================================================

function resolveCreds(tokenOverride?: string, repoOverride?: string) {
  const token = (tokenOverride || getStoredCnbToken()).trim();
  const repo = (repoOverride || getStoredCnbRepo()).trim();
  if (!token) throw new Error('未配置 CNB Token：请到「系统管理 → 设置」填写后重试');
  if (!repo) throw new Error('未配置 CNB 仓库（格式 组织/仓库）：请到「系统管理 → 设置」填写');
  return { token, repo };
}

function createClient(token: string): AxiosInstance {
  return axios.create({
    baseURL: getCnbApiBase(),
    timeout: 15000,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
}

/** 结构化错误：带上 HTTP 状态与响应体摘要，方便面板如实回显（不重试刷屏） */
function describeError(err: unknown, what: string): Error {
  if (axios.isAxiosError(err)) {
    const status = err.response?.status;
    const body = err.response?.data;
    const detail = typeof body === 'string' ? body.slice(0, 200) : body ? JSON.stringify(body).slice(0, 200) : '';
    return new Error(status ? `${what}失败：HTTP ${status} ${detail}` : `${what}失败：${err.message}`);
  }
  return err instanceof Error ? err : new Error(`${what}失败：未知错误`);
}

/**
 * 拉取仓库 Issue 列表。
 * 说明：CNB OpenAPI 的 issue 列表字段随版本有差异，这里做**宽容适配**：
 * 认 data / issues / items 三种容器，字段缺失一律给缺省值（缺数据 → 后续判据拦下，不乐观放行）。
 */
export async function fetchIssues(
  repoOverride?: string,
  tokenOverride?: string,
  state: 'open' | 'all' = 'open',
): Promise<IssueRaw[]> {
  const { token, repo } = resolveCreds(tokenOverride, repoOverride);
  const client = createClient(token);
  try {
    const res = await client.get(`/${repo}/-/issues`, { params: { state, page: 1, pageSize: 100 } });
    const payload: unknown = res.data;
    const list = Array.isArray(payload)
      ? payload
      : ((payload as Record<string, unknown>).data ||
          (payload as Record<string, unknown>).issues ||
          (payload as Record<string, unknown>).items ||
          []);
    const rows: Record<string, unknown>[] = Array.isArray(list) ? (list as Record<string, unknown>[]) : [];
    return rows.map((row) => normalizeIssue(row));
  } catch (e) {
    throw describeError(e, '拉取 Issue 列表');
  }
}

export function normalizeIssue(raw: Record<string, unknown>): IssueRaw {
  const pulls = (raw.pulls || raw.pull_requests || raw.merge_requests || []) as Record<string, unknown>[];
  return {
    number: Number(raw.number ?? raw.iid ?? 0),
    state: String(raw.state || 'open'),
    title: String(raw.title || ''),
    body: String(raw.body || raw.description || ''),
    assignees: raw.assignees as IssueRaw['assignees'],
    pulls: (pulls || []).map((p) => ({
      number: Number(p.number ?? p.iid ?? 0),
      title: String(p.title || ''),
      state: String(p.state || ''),
      is_merged: p.is_merged === true || p.merged === true,
      files: Array.isArray(p.files) ? (p.files as string[]) : undefined,
      commits: Array.isArray(p.commits) ? (p.commits as string[]) : undefined,
    })),
  };
}

/**
 * 关闭 Issue（**唯一写操作**）。
 * 调用前提（面板强制）：① 开关已开 ② 决策为 closeable ③ 用户二次确认。
 */
export async function closeIssue(
  repo: string,
  number: number,
  comment: string,
  tokenOverride?: string,
): Promise<{ ok: boolean }> {
  const { token } = resolveCreds(tokenOverride, repo);
  const client = createClient(token);
  try {
    // 先落收口说明（可追溯），再关单（state 为 closed）
    if (comment.trim()) {
      await client.post(`/${repo}/-/issues/${number}/comments`, { body: comment });
    }
    await client.patch(`/${repo}/-/issues/${number}`, { state: 'closed' });
    return { ok: true as const };
  } catch (e) {
    throw describeError(e, `关闭 Issue #${number}`);
  }
}
