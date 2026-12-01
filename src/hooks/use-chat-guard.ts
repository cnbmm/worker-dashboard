// ============================================================
// Worker Dashboard v5 — 群聊值守 Hook（看消息 · 整理 · 出草案）
// ------------------------------------------------------------
// 职责：在群聊页挂载时，按固定节奏「看」群里的新发言，产出：
//   - fresh   ：本轮新发言（增量）
//   - digest  ：整理后的值守摘要（谁说了什么、哪几条要动作）
//   - drafts  ：针对需动作发言的回复草案（只草拟，不发送）
//
// 设计要点（第一性原理）：
//   1. 增量扫描：用 cursor（上轮最后一条时间）做游标，只处理新消息，不重复刷屏；
//   2. 页面隐藏暂停：复用项目既有约定（refetchIntervalInBackground: false），
//      避免后台标签页持续打接口；
//   3. 只读观察：本 Hook 只产出草案，发送动作一律留给 UI 显式确认（对抗式审查）。
// ============================================================

import { useCallback, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { scanOnce, digestMessages, draftReply } from '@services/chat-guard';
import type { GuardDigest, GuardReplyDraft, GuardScanResult } from '@services/chat-guard';
import type { ChatMessage } from '../../types/index';

export interface UseChatGuardOptions {
  /** 是否启用值守（关闭时不轮询，零开销） */
  enabled: boolean;
  /** 轮询间隔（毫秒），默认 30s —— 与既有 online-status 同节奏，避免过密打接口 */
  intervalMs?: number;
}

export interface UseChatGuardResult {
  /** 本轮新发言 */
  fresh: ChatMessage[];
  /** 整理摘要 */
  digest: GuardDigest;
  /** 待确认的回复草案（按需动作发言生成） */
  drafts: GuardReplyDraft[];
  /** 最后一轮扫描时间戳（北京时间展示由页面用 formatDateTime 处理） */
  lastScanAt?: number;
  /** 手动立即扫一轮（用户点「立即值守」时用，不等轮询） */
  scanNow: () => void;
  /** 本轮已处理（发送/忽略）的草案 id，避免重复提示 */
  dismissed: string[];
  /** 标记草案已处理 */
  dismissDraft: (replyTo: string) => void;
  isLoading: boolean;
  error?: string;
}

const EMPTY_DIGEST: GuardDigest = {
  total: 0,
  counts: { chat: 0, ask: 0, task: 0, blocker: 0 },
  actionable: [],
  participants: [],
  summary: '暂无新发言。',
};

export function useChatGuard({ enabled, intervalMs = 30000 }: UseChatGuardOptions): UseChatGuardResult {
  // 值守游标：首轮为空（取最近一页），之后回填为上轮最后一条时间
  const cursorRef = useRef<string | undefined>(undefined);
  const [dismissed, setDismissed] = useState<string[]>([]);

  const query = useQuery<GuardScanResult>({
    queryKey: ['chat-guard'],
    queryFn: async () => {
      const result = await scanOnce(cursorRef.current);
      cursorRef.current = result.cursor;
      return result;
    },
    enabled,
    refetchInterval: intervalMs,
    refetchIntervalInBackground: false,
    staleTime: 5000,
  });

  const dismissDraft = useCallback((replyTo: string) => {
    setDismissed((prev) => (prev.includes(replyTo) ? prev : [...prev, replyTo]));
  }, []);

  const scanNow = useCallback(() => {
    void query.refetch();
  }, [query]);

  const digest = query.data?.digest ?? EMPTY_DIGEST;
  const fresh = query.data?.fresh ?? [];

  // 为需动作的发言生成草案（纯函数派生，不发请求）
  const drafts = useMemo<GuardReplyDraft[]>(
    () =>
      digest.actionable
        .filter(({ message }) => !dismissed.includes(message.id))
        .map(({ message, triage }) => draftReply(message, triage)),
    [digest, dismissed],
  );

  return {
    fresh,
    digest,
    drafts,
    lastScanAt: query.dataUpdatedAt || undefined,
    scanNow,
    dismissed,
    dismissDraft,
    isLoading: query.isLoading,
    error: query.error instanceof Error ? query.error.message : undefined,
  };
}

/** 把任意外部消息数组整理成摘要（供面板对已加载消息做即时整理，不依赖网络） */
export function digestLocal(messages: ChatMessage[]): GuardDigest {
  return digestMessages(messages);
}
