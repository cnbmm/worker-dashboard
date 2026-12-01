// ============================================================
// Worker Dashboard v5 — 群聊值守（Chat Guard）服务层
// ------------------------------------------------------------
// 目的（第一性原理）：把「工人交流群」的被动翻楼，升级为可值守的主动协同——
//   1. 看消息：随时观察群（issue 评论区）里的新发言，不漏接；
//   2. 整理消息：把流水发言按「闲聊 / 求助 / 任务 / 阻塞」归类，提炼要点；
//   3. 回复：对可直答的发言给接话建议，对任务型发言生成派活草案；
//   4. 转派：任务型发言带 workMode=true 走「替我上班」接口形态下发开工指令。
//
// 对抗式审查原则（本文件自我约束，详见 docs/spec/ai/worker-chat-guard.md）：
//   - 只做「建议 + 显式确认」，绝不静默替人发言（静默发送是最危险的自动化）；
//   - 分类与回复均为纯函数、可测，不依赖网络与副作用；
//   - workMode 只在调用方显式传入 true 时才置位，缺省一律只读（防越权）。
// ============================================================

import { apiClient } from './api-client';
import { getStoredApiSecret } from '@stores/settings-store';
import type { ChatMessage } from '../../types/index';

// ---------- 值守对象（群） ----------

/** 值守目标：一个 issue（群）坐标。CI 默认盯 Issue #8「工人交流群」。 */
export interface GuardTarget {
  /** 仓库 slug，如 cnbmm/worker-dashboard */
  repo: string;
  /** issue 编号 */
  issue: number;
  /** 人类可读别名（面板展示用） */
  label: string;
}

export const DEFAULT_GUARD_TARGET: GuardTarget = {
  repo: 'cnbmm/worker-dashboard',
  issue: 8,
  label: '工人交流群',
};

// ---------- 发言归类 ----------

/** 值守视角的发言类别（在 ChatMessage.type 之外，更贴近「要不要接话」） */
export type GuardCategory = 'chat' | 'ask' | 'task' | 'blocker';

export interface GuardTriage {
  category: GuardCategory;
  /** 命中该分类的信号词（用于面板解释“为什么这么判”，可对抗复核） */
  signals: string[];
  /** 建议动作 */
  action: 'reply' | 'answer' | 'dispatch' | 'escalate';
}

// 信号词表：与太子分拣口径同源（闲聊直回 / 任务建单），此处落到「群值守」场景
const ASK_VERBS = ['请问', '怎么', '如何', '为什么', '能否', '可以吗', '求助', '谁有', '有没有', '?', '？'];
const TASK_VERBS = [
  '帮我', '修复', '修一下', '部署', '实现', '开发', '创建', '新建', '发布', '上线',
  '检查', '巡检', '审计', '扫描', '测试', '汇总', '整理', '排查', '升级', '安装',
  '配置', '迁移', '重构', '清理', '统计', '导出', '生成', '翻译', '重写', '合并', '接一下',
];
const BLOCKER_SIGNALS = ['卡住', '阻塞', '报错', '失败', '挂了', '不通', '超时', '403', '500', '崩', '待接手', '无人认领'];

/**
 * 对单条发言做值守归类（纯函数，无副作用，可单测）。
 * 优先级：阻塞 > 任务 > 求助 > 闲聊（越靠前越需要立刻处理）。
 */
export function triageMessage(message: Pick<ChatMessage, 'content'>): GuardTriage {
  const text = message.content || '';
  const signals: string[] = [];

  const blockers = BLOCKER_SIGNALS.filter((w) => text.includes(w));
  if (blockers.length > 0) {
    return { category: 'blocker', signals: blockers, action: 'escalate' };
  }

  const tasks = TASK_VERBS.filter((w) => text.includes(w));
  const asks = ASK_VERBS.filter((w) => text.includes(w));

  // 反例修正（冒烟测试暴露）：疑问句里出现任务动词（如「请问该怎么配置?」）时，
  // 命中「配置」不应误判为派活——先判是不是在提问，提问优先归为求助（answer），
  // 否则会出现「用户只是问一句，值守却去派活」的误动作。
  const isQuestion = asks.length > 0;
  if (tasks.length > 0 && !isQuestion) {
    return { category: 'task', signals: tasks, action: 'dispatch' };
  }

  if (isQuestion) {
    return { category: 'ask', signals: asks, action: 'answer' };
  }

  return { category: 'chat', signals: [], action: 'reply' };
}

// ---------- 值守摘要（整理消息） ----------

export interface GuardDigest {
  /** 值守窗口内的发言总数 */
  total: number;
  /** 各类别计数 */
  counts: Record<GuardCategory, number>;
  /** 需要值守者动作的条目（阻塞/任务/求助），按时间正序 */
  actionable: { message: ChatMessage; triage: GuardTriage }[];
  /** 参与发言的成员（去重，按首次出现顺序） */
  participants: string[];
  /** 整理出的人读摘要（纯文本，面板直接展示） */
  summary: string;
}

const CATEGORY_LABEL: Record<GuardCategory, string> = {
  chat: '闲聊',
  ask: '求助',
  task: '任务',
  blocker: '阻塞',
};

/**
 * 把一批消息整理成值守摘要（纯函数）。
 * @param messages 待整理的发言（通常为「上次值守之后再来的新消息」）
 */
export function digestMessages(messages: ChatMessage[]): GuardDigest {
  const counts: Record<GuardCategory, number> = { chat: 0, ask: 0, task: 0, blocker: 0 };
  const actionable: GuardDigest['actionable'] = [];
  const participants: string[] = [];

  for (const m of messages) {
    const triage = triageMessage(m);
    counts[triage.category] += 1;
    if (triage.action !== 'reply') {
      actionable.push({ message: m, triage });
    }
    const who = m.fromName || m.from;
    if (who && !participants.includes(who)) participants.push(who);
  }

  const parts: string[] = [`本守卫窗口共 ${messages.length} 条发言，来自 ${participants.length} 位成员。`];
  for (const cat of ['blocker', 'task', 'ask', 'chat'] as GuardCategory[]) {
    if (counts[cat] > 0) parts.push(`${CATEGORY_LABEL[cat]} ${counts[cat]} 条`);
  }
  if (actionable.length > 0) {
    parts.push(`其中 ${actionable.length} 条需要值守者动作（阻塞优先，其次任务派活）。`);
  }

  return {
    total: messages.length,
    counts,
    actionable,
    participants,
    summary: parts.join(' '),
  };
}

// ---------- 值守回复草案 ----------

export interface GuardReplyDraft {
  /** 草案正文（未发送） */
  body: string;
  /** 目标发言 id（引用回复用） */
  replyTo: string;
  /** 是否走「替我上班」接口形态 */
  workMode: boolean;
  /** 是否需要建任务单（任务型发言） */
  needIssue: boolean;
}

/**
 * 依据归类结果生成回复草案（纯函数）——**只生成，不发送**。
 * 这是对抗式审查的核心落点：自动化可以草拟，但发送权必须留给有权限的人确认。
 */
export function draftReply(
  message: ChatMessage,
  triage: GuardTriage,
  targetIssue = DEFAULT_GUARD_TARGET.issue,
): GuardReplyDraft {
  const who = message.fromName || message.from || '这位同事';
  const excerpt = message.content.slice(0, 40).replace(/\s+/g, ' ');
  let body: string;
  let workMode = false;
  let needIssue = false;

  switch (triage.category) {
    case 'blocker':
      body = `${who} 的这条像阻塞项：${excerpt}… 建议先把现象、影响面、已试过的动作补齐，我这边可以接手排查。`;
      workMode = true; // 阻塞优先、允许直接开工
      needIssue = true;
      break;
    case 'task':
      body = `收到 ${who} 的需求：${excerpt}… 这属于任务型发言，建议在本仓另开 issue 立项，再按分支 → PR → 质量门推进。`;
      needIssue = true;
      break;
    case 'ask':
      body = `${who} 问的这点可以先答：……（值守者补结论）。若涉及仓库外的私有上下文，请补充背景我再跟进。`;
      break;
    default:
      body = `接 ${who} 的话：${excerpt}… （值守者接一句，把话题往下带）。`;
      break;
  }

  // @ 纪律（防误触发流水线）：值守草案默认只用反引号提及，不直接 @
  if (triage.category === 'task') {
    body += `\n\n（另开 issue 后可在其中按 \`@CodeBuddy\` 规范点名跟进，群内不直接 @，避免误触发流水线。）`;
  }

  return {
    body,
    replyTo: message.id,
    workMode,
    needIssue,
  };
}

// ---------- 「替我上班」接口形态 ----------

export interface WorkModeRequest {
  /** 群坐标 */
  target: GuardTarget;
  /** 要补发的开工指令正文 */
  instruction: string;
  /** 是否开启「替我上班」（work_mode: true）。缺省 false = 只读。 */
  workMode?: boolean;
  /** 被点名的执行者（NPC 角色名，如 CodeBuddy / 兵部） */
  assignee?: string;
}

export interface WorkModeResponse {
  ok: boolean;
  /** 后端回执：是否进入工作模式（拿到写权限） */
  workMode: boolean;
  /** 评论 id / 触发 id（便于 await_started 跟踪） */
  commentId?: string;
  error?: string;
}

/**
 * 下发开工指令 —— `work_mode: boolean` 就是「替我上班」的 API 形态：
 *   - workMode=true ：补发开工指令给 NPC，开「替我上班」模式，让它放手做；
 *   - workMode=false/缺省：只发评论不触发工作模式（下游 NPC 只读，push 会 403）。
 *
 * 对抗式审查：本函数**只接受显式 workMode=true** 才置位，不做“默认开”兜底——
 * 自动化误开工作模式 = 误授权写码，风险远大于收益。
 */
export async function dispatchWorkMode(req: WorkModeRequest): Promise<WorkModeResponse> {
  const secret = getStoredApiSecret();
  if (!secret) {
    return { ok: false, workMode: false, error: '请先在「系统管理」中配置 API Secret' };
  }

  const workMode = req.workMode === true;
  const mention = req.assignee ? `\`@${req.assignee}\`` : '';
  const body = [
    `【值守开工指令】${req.target.label}（${req.target.repo} #${req.target.issue}）`,
    '',
    req.instruction,
    '',
    workMode
      ? `本指令以 work_mode: true 补发，${mention || '执行者'} 进入「替我上班」模式（可写）。`
      : `本指令以 work_mode: false 发出，${mention || '执行者'} 仅可读，不会进入工作模式。`,
  ].join('\n');

  try {
    const res = await apiClient.post<WorkModeResponse>('guard-dispatch', {
      repo: req.target.repo,
      issue: req.target.issue,
      body,
      work_mode: workMode,
      assignee: req.assignee,
    });
    if (!res.success) {
      return { ok: false, workMode, error: res.error };
    }
    return { ok: true, workMode, commentId: res.data?.commentId };
  } catch (e) {
    return { ok: false, workMode, error: e instanceof Error ? e.message : '下发失败' };
  }
}

// ---------- 值守窗口（增量扫描） ----------

export interface GuardScanResult {
  /** 本轮新发言（相对 since） */
  fresh: ChatMessage[];
  digest: GuardDigest;
  /** 本轮扫描的时间游标（传给下一轮） */
  cursor: string;
}

/**
 * 扫一轮群消息（增量）——值守的「看消息」环节。
 * 只取 since 之后的消息；since 为空则取最近一页。
 */
export async function scanOnce(since?: string): Promise<GuardScanResult> {
  const res = await apiClient.get<{ messages: ChatMessage[] }>('chat', {
    since,
    limit: 50,
  });
  const messages = (res.data?.messages as ChatMessage[]) || [];
  const fresh = sortByTime(messages, since);
  const cursor = fresh.length > 0 ? fresh[fresh.length - 1].timestamp : since || '';
  return { fresh, digest: digestMessages(fresh), cursor };
}

function sortByTime(messages: ChatMessage[], since?: string): ChatMessage[] {
  const ts = (m: ChatMessage) => new Date(m.timestamp).getTime();
  const filtered = since
    ? messages.filter((m) => ts(m) > new Date(since).getTime())
    : messages;
  return [...filtered].sort((a, b) => ts(a) - ts(b));
}
