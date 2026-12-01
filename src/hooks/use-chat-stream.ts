// ============================================================
// Worker Dashboard v5 — SSE 流式聊天 Hook
// 说明：进入页面时先拉取历史消息（最近 200 条），再订阅 SSE 接收增量推送；
//       P-01: 支持上滑加载更早（before 游标），分页信号由 chat 响应透传，
//       后端未部署游标分页时 hasMore 恒为 false，自动停止加载；
//       云函数返回的消息字段（_id/body/created_at/_bucket 等）
//       经 adaptChatMessage 映射为前端 ChatMessage 类型。
// ============================================================

import { useEffect, useRef, useCallback } from 'react';
import { chatApi } from '@services/api';
import { adaptChatMessage } from '@services/api-client';
import { useAppStore } from '@stores/app-store';
import type { ChatMessage } from '@types/index';

// P-01: 单页拉取条数（最近窗口 + 上滑翻页同规格）
const HISTORY_PAGE_SIZE = 200;

export function useChatStream() {
  const addMessage = useAppStore((s) => s.addMessage);
  const addMessages = useAppStore((s) => s.addMessages);
  const setMessages = useAppStore((s) => s.setMessages);
  const prependMessages = useAppStore((s) => s.prependMessages);
  const setChatPaging = useAppStore((s) => s.setChatPaging);
  const setChatLoadingOlder = useAppStore((s) => s.setChatLoadingOlder);
  const messageVersion = useAppStore((s) => s.messageVersion);
  const esRef = useRef<EventSource | null>(null);
  const historyLoadedRef = useRef(false);

  // 拉取历史消息（仅在首次挂载时执行一次，取最近窗口）
  const fetchHistory = useCallback(async () => {
    try {
      const res = await chatApi.getMessages({ limit: HISTORY_PAGE_SIZE });
      if (res.success && res.data?.messages) {
        setMessages(res.data.messages as ChatMessage[]);
        setChatPaging({
          hasMore: Boolean(res.data.hasMore),
          total: Number(res.data.total) || res.data.messages.length,
        });
      }
    } catch (e) {
      console.error('拉取历史消息失败:', e);
    }
  }, [setMessages, setChatPaging]);

  /**
   * P-01: 上滑加载更早消息（before = 当前最旧一条的时间戳游标）。
   * 返回实际头部插入的条数（0 表示没有更早消息），供列表锚定滚动位置。
   * 后端不支持 before 时会返回同样的最新一页 → 去重后为 0 → hasMore 置 false 停止。
   */
  const loadOlder = useCallback(async (): Promise<number> => {
    const { messages, chatHasMore, chatLoadingOlder } = useAppStore.getState();
    if (!chatHasMore || chatLoadingOlder) return 0;
    const oldest = messages[0];
    if (!oldest?.timestamp) return 0;

    setChatLoadingOlder(true);
    try {
      const res = await chatApi.getMessages({ before: oldest.timestamp, limit: HISTORY_PAGE_SIZE });
      if (res.success && res.data) {
        const inserted = prependMessages(res.data.messages as ChatMessage[]);
        // 后端明确没有更多，或该页无新增（游标不被识别/已到顶）→ 停止后续加载
        if (!res.data.hasMore || inserted === 0) {
          setChatPaging({ hasMore: false, total: Number(res.data.total) || 0 });
        }
        return inserted;
      }
      return 0;
    } catch (e) {
      console.error('加载更早消息失败:', e);
      return 0;
    } finally {
      setChatLoadingOlder(false);
    }
  }, [prependMessages, setChatPaging, setChatLoadingOlder]);

  const connect = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
    }

    // P-09: 后端读取 params.longPoll，修正此前误传 mode 导致长轮询语义未生效
    const es = chatApi.subscribeStream({ v: messageVersion, longPoll: 'true' });
    esRef.current = es;

    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        // 忽略心跳 / ping 事件
        if (data.type === 'heartbeat' || data.type === 'ping') {
          return;
        }
        // 批量消息
        if (Array.isArray(data.messages)) {
          addMessages(data.messages.map((m: Record<string, unknown>) => adaptChatMessage(m)));
        } else if (data.from || data.body || data._id) {
          // 单条消息（云函数原始格式），适配为 ChatMessage
          addMessage(adaptChatMessage(data));
        }
      } catch {
        // 忽略解析错误
      }
    };

    es.onerror = () => {
      // SSE 断开后自动重连
      es.close();
      setTimeout(connect, 3000);
    };
  }, [addMessage, addMessages, messageVersion]);

  const disconnect = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
  }, []);

  useEffect(() => {
    // 首次加载历史消息，再建立 SSE 连接接收增量
    if (!historyLoadedRef.current) {
      historyLoadedRef.current = true;
      fetchHistory();
    }
    connect();
    return () => disconnect();
  }, [connect, disconnect, fetchHistory]);

  return { disconnect, reconnect: connect, loadOlder };
}
