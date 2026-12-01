// ============================================================
// Worker Dashboard v5 — 自动合并 PR（Auto Merge Guard）服务层
// 注：本项目 tsconfig 已开 strict，null 作为「缺数据」显式哨兵值贯穿本模块。
// ------------------------------------------------------------
// 目的（第一性原理）：Agent 全自动化链路里，PR 是**产出物**，不是**需要人守着的队列**。
//   外部门 Agent 与 CNB NPC Agent 都会持续开 PR，人工逐条过目必然成为链路瓶颈。
//   但要「自动合并」的不是「快点合」，而是**把人工的判据编码成闸门**：
//   人看 PR 时到底在看什么 → 把这些判据变成可核对、可解释、可复核的机械条件。
//
// 四道闸门（缺一不可，全过才「可合并」）：
//   1. 可合性   mergeable_state === 'mergeable'（含无冲突）
//   2. CI 门禁  全部状态检查均为 success（pending / failure / error 一律拦）
//   3. 独立评审 评审列表中存在**非作者**的「准 / approved」——写的人不审自己
//   4. 白名单   head 分支前缀 ∈ 允许清单（默认只放 auto/ prefetch，防误合人工分支）
//
// 对抗式审查原则（本文件自我约束，详见 docs/spec/ai/auto-merge-pr.md）：
//   - **绝不静默合并**：未经人显式开启「自动合并」开关，决策只落「草案」，不执行；
//   - **缺数据 = 不通过**：评审/状态检查拉取失败时按「不满足」处理，禁止乐观放行；
//   - 决策为**纯函数**：输入快照 → 输出决策（可核对、可解释、可单测），网络只在执行层；
//   - **fail-closed 白名单**：白名单为空时禁止任何自动合并（配置缺失 ≠ 全放开）；
//   - 合并走 CNB 合并接口，**不 force**（force 会绕过平台保护规则）。
// ============================================================

import { getStoredCnbToken, getStoredCnBRepo } from '@stores/settings-store';

// ---------- 平台常量 ----------

/** 凭证缺失标记（供 UI 区分「未配置」与「请求失败」两种错误态） */
export const CNB_TOKEN_MISSING = 'CNB_TOKEN_MISSING';

/** CNB OpenAPI 基址（前端直连；与云函数不同源，故不走 api-client） */
export const CNB_API_BASE = 'https://api.cnb.cool';

/** 默认跟踪仓库（留空则由「系统管理」页填写；此处不硬编码，运行时取配置） */
export const DEFAULT_REPO = '';

/** 允许自动合并的 head 分支前缀（fail-closed：未命中前缀一律人工） */
export const DEFAULT_BRANCH_PREFIXES = ['auto/'];

/** 允许自动合并的目标分支（只放行 main，release/hotfix 等一律人工） */
export const DEFAULT_BASE_BRANCHES = ['main'];

/** 评审结论里视为「准」的关键词（大小写不敏感；undefined 结论 = 只评论不算通过） */
export const APPROVAL_KEYWORDS = ['准', 'approved', 'approve', 'lgtm'];

/** 视为「驳」的关键词（命中即拦，优先级高于「准」——同一评审里驳与准并存时从严） */
export const REJECTION_KEYWORDS = ['驳', 'changes requested', 'request changes', 'reject'];

// ---------- 平台数据（OpenAPI 子集） ----------

export interface PullSummary {
  number: number;
  title: string;
  state: string;
  is_wip?: boolean;
  is_merged?: boolean;
  author?: { username?: string; nickname?: string; is_npc?: boolean };
  head?: { ref?: string };
  base?: { ref?: string };
  mergeable_state?: string;
  created_at?: string;
  updated_at?: string;
  block_on?: string;
  blocked_on?: string;
}

export interface StatusCheck {
  state: string;
  context?: string;
  description?: string;
  target_url?: string;
}

export interface ReviewSummary {
  id?: string;
  state?: string;
  body?: string;
  author?: { username?: string };
  /** 平台可能给出评审结论（如 approved / changes_requested）；缺失时回退解析 body */
  conclusion?: string;
  submitted_at?: string;
}

// ---------- 闸门配置 ----------

export interface MergeGateConfig {
  /** 是否允许自动合并（总开关，默认 false = 只出草案，绝不执行） */
  enabled: boolean;
  /** 允许的 head 分支前缀（fail-closed：为空数组时禁止一切自动合并） */
  branchPrefixes: string[];
  /** 允许的 base 分支（默认仅 main） */
  baseBranches: string[];
  /** 是否要求「全部状态检查 success」（默认 true；关闭需显式说明理由） */
  requireChecks: boolean;
  /** 是否要求独立评审（默认 true；关闭等于放弃质量门，UI 需强提示） */
  requireApproval: boolean;
  /** 合并方式（平台 merge-style） */
  mergeStyle: 'merge' | 'squash' | 'rebase';
}

export const DEFAULT_MERGE_CONFIG: MergeGateConfig = {
  enabled: false,
  branchPrefixes: [...DEFAULT_BRANCH_PREFIXES],
  baseBranches: [...DEFAULT_BASE_BRANCHES],
  requireChecks: true,
  requireApproval: true,
  mergeStyle: 'merge',
};

// ---------- 单 PR 快照 → 决策 ----------

export type GateKey = 'mergeable' | 'checks' | 'approval' | 'whitelist';

export interface GateResult {
  key: GateKey;
  label: string;
  pass: boolean;
  /** 人读结论（面板直接展示，解释「为什么过 / 为什么拦」） */
  reason: string;
}

export type MergeDecisionKind = 'auto-merge' | 'blocked' | 'excluded';

export interface PullSnapshot {
  pull: PullSummary;
  /** 状态检查（平台 list-pull-commit-statuses）；拉取失败传 null → 按不通过处理 */
  statuses: StatusCheck[] | null;
  /** 评审列表；拉取失败传 null → 按不通过处理 */
  reviews: ReviewSummary[] | null;
}

export interface MergeDecision {
  pullNumber: number;
  title: string;
  author: string;
  head: string;
  base: string;
  kind: MergeDecisionKind;
  /** 全部闸门结果（含未通过项，便于复核） */
  gates: GateResult[];
  /** kind !== 'blocked' 时为空的拦截原因清单 */
  blockers: string[];
  /** 是否可自动合并（全闸门通过 + 配置开启） */
  autoMerge: boolean;
  /** 人读摘要 */
  summary: string;
}

function authorOf(p: PullSummary): string {
  return p.author?.username || p.author?.nickname || '(未知)';
}

function headRefOf(p: PullSummary): string {
  const ref = p.head?.ref || '';
  // 平台可能返回 refs/heads/xxx 形态，统一去掉前缀便于前缀匹配
  return ref.replace(/^refs\/heads\//, '');
}

function baseRefOf(p: PullSummary): string {
  return (p.base?.ref || '').replace(/^refs\/heads\//, '');
}

/** 闸门 1：可合性（无冲突 / 平台判定可合） */
function gateMergeable(p: PullSummary): GateResult {
  const state = (p.mergeable_state || '').toLowerCase();
  if (p.is_merged) {
    return { key: 'mergeable', label: '可合性', pass: false, reason: '该 PR 已合并（跳过，不重复执行）' };
  }
  if (p.state && p.state !== 'open') {
    return { key: 'mergeable', label: '可合性', pass: false, reason: `PR 非 open 态（state=${p.state}）` };
  }
  if (state === 'conflict' || state === 'conflicting') {
    return { key: 'mergeable', label: '可合性', pass: false, reason: '与目标分支存在冲突，自动合并可能产生隐性丢改动，必须人工解冲突' };
  }
  if (state === 'mergeable') {
    return { key: 'mergeable', label: '可合性', pass: true, reason: '平台判定可合（无冲突）' };
  }
  if (state === 'unstable') {
    return { key: 'mergeable', label: '可合性', pass: true, reason: '平台判定可合但状态不稳（CI 未全绿由闸门 2 兜底）' };
  }
  if (!state) {
    return { key: 'mergeable', label: '可合性', pass: false, reason: '平台未返回可合性状态（缺数据不乐观放行）' };
  }
  return { key: 'mergeable', label: '可合性', pass: false, reason: `可合性状态为 ${state}，非可合` };
}

/**
 * 闸门 2：CI 状态检查。
 * @param requireAllGreen true = 要求全部 success（默认）；false = 只要求「存在检查」
 *        —— 即便配置显式关闭 CI 门禁，**「无任何状态检查」仍一律拦**：
 *        无质量门 = 不得自动合并（关闭门禁只放宽「必须全绿」，不放宽「必须有门」）。
 */
function gateChecks(statuses: StatusCheck[] | null, requireAllGreen = true): GateResult {
  if (statuses === null) {
    return { key: 'checks', label: 'CI 门禁', pass: false, reason: '状态检查拉取失败，缺数据不乐观放行' };
  }
  if (statuses.length === 0) {
    return { key: 'checks', label: 'CI 门禁', pass: false, reason: '该 PR 无任何状态检查（无质量门 = 不得自动合并）' };
  }
  if (!requireAllGreen) {
    return { key: 'checks', label: 'CI 门禁', pass: true, reason: `配置显式关闭「必须全绿」，仅要求存在检查（当前 ${statuses.length} 项）` };
  }
  const bad = statuses.filter((s) => (s.state || '').toLowerCase() !== 'success');
  if (bad.length > 0) {
    const detail = bad.map((s) => `${s.context || '检查'}=${s.state}`).join('、');
    return { key: 'checks', label: 'CI 门禁', pass: false, reason: `存在未通过检查：${detail}` };
  }
  return { key: 'checks', label: 'CI 门禁', pass: true, reason: `${statuses.length} 项状态检查全部 success` };
}

/** 闸门 3：独立评审（非作者的「准」，且无「驳」） */
function gateApproval(reviews: ReviewSummary[] | null, author: string): GateResult {
  if (reviews === null) {
    return { key: 'approval', label: '独立评审', pass: false, reason: '评审列表拉取失败，缺数据不乐观放行' };
  }
  if (reviews.length === 0) {
    return { key: 'approval', label: '独立评审', pass: false, reason: '尚无评审记录（写的人不审自己，未获独立评审不得合入）' };
  }
  // 自审不算：作者本人的评审记录一律剔除
  const others = reviews.filter((r) => {
    const u = r.author?.username || '';
    return u !== '' && u !== author;
  });
  if (others.length === 0) {
    return { key: 'approval', label: '独立评审', pass: false, reason: '仅存在作者本人评审，独立评审缺失' };
  }
  const rejected = others.filter((r) => hitsAny(textOfReview(r), REJECTION_KEYWORDS));
  if (rejected.length > 0) {
    return {
      key: 'approval',
      label: '独立评审',
      pass: false,
      reason: `存在驳回意见（作者：${rejected.map((r) => r.author?.username).join('、')}），必须先修完再评审`,
    };
  }
  const approved = others.filter((r) => isApproved(r));
  if (approved.length === 0) {
    return {
      key: 'approval',
      label: '独立评审',
      pass: false,
      reason: `有 ${others.length} 条非作者评审，但无人给出「准」（评审结论既非 approved 也未含准/approved 关键词）`,
    };
  }
  return {
    key: 'approval',
    label: '独立评审',
    pass: true,
    reason: `独立评审通过（${approved.map((r) => r.author?.username).join('、')}）`,
  };
}

function textOfReview(r: ReviewSummary): string {
  return `${r.conclusion || ''} ${r.body || ''} ${r.state || ''}`.toLowerCase();
}

function hitsAny(text: string, keywords: string[]): boolean {
  return keywords.some((k) => text.includes(k.toLowerCase()));
}

/**
 * 判定单条评审是否为「准」。
 * 判定顺序（从严）：
 *   ① 显式驳回关键词命中 → 非准（即使同时含准词）
 *   ② 平台结论字段（conclusion/state）为 approved → 准
 *   ③ body/conclusion/state 文本含「准 / approved / approve / lgtm」→ 准
 *   ④ 纯评论（无结论、无准词）→ 不算准（避免「说了句话就当成同意」）
 */
export function isApproved(review: ReviewSummary): boolean {
  const text = textOfReview(review);
  if (hitsAny(text, REJECTION_KEYWORDS)) return false;
  const conclusion = (review.conclusion || review.state || '').toLowerCase();
  if (conclusion === 'approved' || conclusion === 'approve') return true;
  return hitsAny(text, APPROVAL_KEYWORDS);
}

/** 闸门 4：分支白名单（head 前缀 + base 分支，fail-closed） */
function gateWhitelist(p: PullSummary, config: MergeGateConfig): GateResult {
  const head = headRefOf(p);
  const base = baseRefOf(p);

  if (config.branchPrefixes.length === 0) {
    return { key: 'whitelist', label: '分支白名单', pass: false, reason: '白名单为空（fail-closed：配置缺失不等于全放开）' };
  }
  if (!config.branchPrefixes.some((pre) => head.startsWith(pre))) {
    return {
      key: 'whitelist',
      label: '分支白名单',
      pass: false,
      reason: `head 分支 ${head || '(空)'} 未命中允许前缀 [${config.branchPrefixes.join(', ')}]`,
    };
  }
  if (config.baseBranches.length > 0 && !config.baseBranches.includes(base)) {
    return {
      key: 'whitelist',
      label: '分支白名单',
      pass: false,
      reason: `目标分支 ${base} 不在允许清单 [${config.baseBranches.join(', ')}]（release/hotfix 等一律人工）`,
    };
  }
  return { key: 'whitelist', label: '分支白名单', pass: true, reason: `head ${head} → base ${base} 在白名单内` };
}

/**
 * 对单个 PR 快照做合并决策（**纯函数**，无副作用、可单测）。
 * @param snapshot PR 快照（含状态检查与评审；拉取失败传 null）
 * @param config   闸门配置
 */
export function decidePull(snapshot: PullSnapshot, config: MergeGateConfig): MergeDecision {
  const { pull, statuses, reviews } = snapshot;
  const author = authorOf(pull);
  const gates: GateResult[] = [
    gateMergeable(pull),
    // 关闭 CI 门禁只放宽「必须全绿」，不放宽「必须有门」——无检查仍一律拦
    gateChecks(statuses, config.requireChecks),
    config.requireApproval ? gateApproval(reviews, author) : { key: 'approval' as GateKey, label: '独立评审', pass: true, reason: '配置显式关闭独立评审（放弃质量门，风险自负）' },
    gateWhitelist(pull, config),
  ];

  const blockers = gates.filter((g) => !g.pass).map((g) => `${g.label}：${g.reason}`);
  // 白名单未过 = 「不该由本自动化经手」（excluded），与「够格但条件未满足」（blocked）区分：
  // 前者是范围问题、后者是条件问题，面板上分开陈述，避免把「不在白名单」误读成「PR 有问题」。
  const whitelistOk = gates.find((g) => g.key === 'whitelist')?.pass !== false;
  const kind: MergeDecisionKind = blockers.length === 0 ? 'auto-merge' : whitelistOk ? 'blocked' : 'excluded';
  const summary =
    kind === 'auto-merge'
      ? `PR #${pull.number} 四道闸门全过，可自动合并（${headRefOf(pull)} → ${baseRefOf(pull)}）`
      : `PR #${pull.number} 被拦：${blockers.join('；')}`;

  return {
    pullNumber: pull.number,
    title: pull.title || '',
    author,
    head: headRefOf(pull),
    base: baseRefOf(pull),
    kind,
    gates,
    blockers,
    // 可执行性另由总开关决定：决策说「能合」≠ 现在就执行
    autoMerge: kind === 'auto-merge' && config.enabled,
    summary,
  };
}

/** 批量决策（纯函数） */
export function decideAll(snapshots: PullSnapshot[], config: MergeGateConfig): MergeDecision[] {
  return snapshots.map((s) => decidePull(s, config));
}

/** 汇总统计（面板头部的数字卡片用） */
export interface MergeBatchStats {
  total: number;
  autoMergeable: number;
  blocked: number;
}

export function summarize(decisions: MergeDecision[]): MergeBatchStats {
  return {
    total: decisions.length,
    autoMergeable: decisions.filter((d) => d.kind === 'auto-merge').length,
    blocked: decisions.filter((d) => d.kind !== 'auto-merge').length,
  };
}

// ---------- 平台读取（执行层，含缺数据降级） ----------

function apiUrl(repo: string, path: string): string {
  return `${CNB_API_BASE}/${repo}/-/${path}`;
}

function headers(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.cnb.api+json',
    // 凭证仅走请求头，不落 URL（避免进入网关/代理访问日志）
    Authorization: `Bearer ${token}`,
  };
}

/**
 * 读取跟踪仓库的 open PR 快照（列表 + 每个 PR 的状态检查/评审）。
 * 缺 token 抛 CNB_TOKEN_MISSING；单个 PR 的附属数据拉取失败 → 该字段置 null（闸门按不通过处理）。
 */
export async function fetchOpenPullSnapshots(repo: string, limit = 20): Promise<PullSnapshot[]> {
  const token = getStoredCnbToken();
  if (!token) throw new Error(CNB_TOKEN_MISSING);

  const listResp = await fetch(apiUrl(repo, `pulls?state=open&page=1&page-size=${limit}`), {
    headers: headers(token),
  });
  if (!listResp.ok) {
    throw new Error(`HTTP ${listResp.status}：拉取 PR 列表失败${await safeText(listResp)}`);
  }
  const raw = (await listResp.json()) as unknown;
  const pulls = normalizeList<Record<string, unknown>>(raw).map((p) => normalizePull(p));

  return Promise.all(
    pulls.map(async (pull) => {
      const [statuses, reviews] = await Promise.all([
        fetchStatuses(repo, pull.number, token),
        fetchReviews(repo, pull.number, token),
      ]);
      return { pull, statuses, reviews };
    }),
  );
}

async function safeText(resp: Response): Promise<string> {
  try {
    const t = await resp.text();
    return t ? ` ${t.slice(0, 200)}` : '';
  } catch {
    return '';
  }
}

/** 平台返回可能是数组、可能是 {data: []}、也可能是 {data: {items: []}}，统一归一 */
function normalizeList<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  const obj = raw as { data?: unknown } | null;
  if (obj && Array.isArray(obj.data)) return obj.data as T[];
  if (obj && obj.data && typeof obj.data === 'object') {
    const inner = obj.data as { items?: unknown; list?: unknown };
    if (Array.isArray(inner.items)) return inner.items as T[];
    if (Array.isArray(inner.list)) return inner.list as T[];
  }
  return [];
}

function normalizePull(p: Record<string, unknown>): PullSummary {
  return {
    number: Number(p.number ?? 0),
    title: String(p.title ?? ''),
    state: String(p.state ?? ''),
    is_wip: Boolean(p.is_wip),
    is_merged: Boolean(p.is_merged),
    author: (p.author as PullSummary['author']) || undefined,
    head: (p.head as PullSummary['head']) || undefined,
    base: (p.base as PullSummary['base']) || undefined,
    mergeable_state: p.mergeable_state != null ? String(p.mergeable_state) : undefined,
    created_at: p.created_at != null ? String(p.created_at) : undefined,
    updated_at: p.updated_at != null ? String(p.updated_at) : undefined,
  };
}

async function fetchStatuses(repo: string, number: number, token: string): Promise<StatusCheck[] | null> {
  try {
    const resp = await fetch(apiUrl(repo, `pulls/${number}/commit-statuses`), { headers: headers(token) });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { statuses?: StatusCheck[] } | StatusCheck[];
    if (Array.isArray(data)) return data;
    return Array.isArray(data?.statuses) ? data.statuses : [];
  } catch {
    return null;
  }
}

async function fetchReviews(repo: string, number: number, token: string): Promise<ReviewSummary[] | null> {
  try {
    const resp = await fetch(apiUrl(repo, `pulls/${number}/reviews?page=1&page-size=50`), {
      headers: headers(token),
    });
    if (!resp.ok) return null;
    return normalizeList<Record<string, unknown>>(await resp.json()).map((r) => r as unknown as ReviewSummary);
  } catch {
    return null;
  }
}

// ---------- 执行（唯一写操作，仅白名单 + 全过闸门 + 总开关开启时调用） ----------

export interface MergeResult {
  ok: boolean;
  number: number;
  status?: number;
  detail?: string;
}

/**
 * 执行合并 —— **本模块唯一的写操作**，调用前必须已通过 decidePull 且 config.enabled === true。
 * 纪律：
 *   - 不传 force（force 会绕过平台保护规则，等于把闸门当装饰）；
 *   - 合并不成功一律返回结构化失败（如实回显状态码与错误体，不静默、不重试刷屏）。
 */
export async function mergePull(
  repo: string,
  number: number,
  style: MergeGateConfig['mergeStyle'],
  commitTitle?: string,
): Promise<MergeResult> {
  const token = getStoredCnbToken();
  if (!token) return { ok: false, number, detail: CNB_TOKEN_MISSING };

  const body: Record<string, unknown> = { merge_style: style };
  if (commitTitle) body.commit_title = commitTitle;

  try {
    const resp = await fetch(apiUrl(repo, `pulls/${number}/merge`), {
      method: 'POST',
      headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      return { ok: false, number, status: resp.status, detail: (await safeText(resp)).trim() };
    }
    return { ok: true, number };
  } catch (e) {
    return { ok: false, number, detail: e instanceof Error ? e.message : String(e) };
  }
}

/** 便捷：取当前配置的跟踪仓库（缺省回退 DEFAULT_REPO） */
export function resolveRepo(): string {
  return getStoredCnBRepo() || DEFAULT_REPO;
}
