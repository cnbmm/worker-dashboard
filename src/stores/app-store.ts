// ============================================================
// Worker Dashboard v5 — 全局应用状态 (Zustand)
// ============================================================

import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type { Worker, ChatMessage, InitData, Visitor, WorkerStatus } from '@types/index';

// P-01: 消息总帽（最近窗口 + 上滑加载的更早段共享）
const MESSAGES_CAP = 1000;

// P-07: 访客身份持久化键（认证后刷新不丢身份）
const VISITOR_KEY = 'oc-visitor';

function readStoredVisitor(): Visitor | null {
  try {
    const raw = localStorage.getItem(VISITOR_KEY);
    return raw ? (JSON.parse(raw) as Visitor) : null;
  } catch {
    return null;
  }
}

interface AppState {
  // ---- 初始化 ----
  version: string;
  features: string[];
  messageVersion: number;
  config: InitData['config'] | null;
  initialized: boolean;

  // ---- 花名册 ----
  roster: Worker[];
  rosterMap: Record<string, Worker>;
  // P-07: meta 返回的信任等级定义（L0~L3 → 描述）
  trustLevels: Record<string, string>;

  // ---- 消息 ----
  messages: ChatMessage[];
  unreadCount: number;
  // P-01: 历史分页信号（由 chat 响应透传）
  chatHasMore: boolean;
  chatTotal: number;
  chatLoadingOlder: boolean;

  // ---- 访客 ----
  visitor: Visitor | null;

  // ---- 在线状态 ----
  onlineStatus: Record<string, { online: boolean; lastSeen: string }>;

  // ---- UI 状态 ----
  theme: 'light' | 'dark';
  sidebarCollapsed: boolean;
  activePage: string;

  // ---- Actions ----
  init: (data: InitData) => void;
  setRoster: (roster: Worker[]) => void;
  setTrustLevels: (levels: Record<string, string>) => void;
  updateWorkerStatus: (workerId: string, status: WorkerStatus) => void;
  addMessage: (message: ChatMessage) => void;
  addMessages: (messages: ChatMessage[]) => void;
  setMessages: (messages: ChatMessage[]) => void;
  /** P-01: 头部插入更早的历史消息，返回实际插入条数（供 Virtuoso firstItemIndex 锚定） */
  prependMessages: (messages: ChatMessage[]) => number;
  setChatPaging: (paging: { hasMore: boolean; total: number }) => void;
  setChatLoadingOlder: (loading: boolean) => void;
  incrementUnread: (count?: number) => void;
  resetUnread: () => void;
  setOnlineStatus: (status: Record<string, { online: boolean; lastSeen: string }>) => void;
  setVisitor: (visitor: Visitor | null) => void;
  setTheme: (theme: 'light' | 'dark') => void;
  toggleSidebar: () => void;
  setActivePage: (page: string) => void;
}

export const useAppStore = create<AppState>()(
  immer((set, get) => ({
    // ---- 初始值 ----
    version: '5.0.0',
    features: [],
    messageVersion: 0,
    config: null,
    initialized: false,
    roster: [],
    rosterMap: {},
    trustLevels: {},
    messages: [],
    unreadCount: 0,
    chatHasMore: false,
    chatTotal: 0,
    chatLoadingOlder: false,
    visitor: readStoredVisitor(),
    onlineStatus: {},
    theme: (localStorage.getItem('theme') as 'light' | 'dark') || 'light',
    sidebarCollapsed: false,
    activePage: 'dashboard',

    // ---- Actions ----
    init: (data) =>
      set((state) => {
        state.version = data.version;
        state.features = data.features;
        state.messageVersion = data.messageVersion;
        state.config = data.config;
        state.roster = data.roster;
        state.rosterMap = Object.fromEntries(data.roster.map((w) => [w.id, w]));
        state.initialized = true;
      }),

    setRoster: (roster) =>
      set((state) => {
        state.roster = roster;
        state.rosterMap = Object.fromEntries(roster.map((w) => [w.id, w]));
      }),

    setTrustLevels: (levels) =>
      set((state) => {
        state.trustLevels = levels;
      }),

    updateWorkerStatus: (workerId, status) =>
      set((state) => {
        const worker = state.roster.find((w) => w.id === workerId);
        if (worker) worker.status = status;
      }),

    addMessage: (message) =>
      set((state) => {
        // 去重
        if (state.messages.find((m) => m.id === message.id || m.msgId === message.msgId)) return;
        state.messages.push(message);
        if (state.messages.length > MESSAGES_CAP) {
          state.messages = state.messages.slice(-MESSAGES_CAP);
        }
      }),

    addMessages: (messages) =>
      set((state) => {
        const existingIds = new Set(state.messages.map((m) => m.id));
        const newMsgs = messages.filter((m) => !existingIds.has(m.id));
        state.messages = [...state.messages, ...newMsgs];
        if (state.messages.length > MESSAGES_CAP) {
          state.messages = state.messages.slice(-MESSAGES_CAP);
        }
      }),

    setMessages: (messages) =>
      set((state) => {
        state.messages = messages;
      }),

    prependMessages: (messages) => {
      const existingIds = new Set(get().messages.map((m) => m.id));
      const older = messages.filter((m) => !existingIds.has(m.id));
      if (older.length === 0) return 0;
      set((state) => {
        state.messages = [...older, ...state.messages];
        if (state.messages.length > MESSAGES_CAP) {
          state.messages = state.messages.slice(-MESSAGES_CAP);
        }
      });
      return older.length;
    },

    setChatPaging: (paging) =>
      set((state) => {
        state.chatHasMore = paging.hasMore;
        state.chatTotal = paging.total;
      }),

    setChatLoadingOlder: (loading) =>
      set((state) => {
        state.chatLoadingOlder = loading;
      }),

    incrementUnread: (count = 1) =>
      set((state) => {
        state.unreadCount += count;
      }),

    resetUnread: () =>
      set((state) => {
        state.unreadCount = 0;
      }),

    setOnlineStatus: (status) =>
      set((state) => {
        state.onlineStatus = status;
      }),

    setVisitor: (visitor) =>
      set((state) => {
        state.visitor = visitor;
        try {
          if (visitor) {
            localStorage.setItem(VISITOR_KEY, JSON.stringify(visitor));
          } else {
            localStorage.removeItem(VISITOR_KEY);
          }
        } catch {
          // 隐私模式等场景下持久化失败不阻塞登录态
        }
      }),

    setTheme: (theme) =>
      set((state) => {
        state.theme = theme;
        localStorage.setItem('theme', theme);
        document.documentElement.setAttribute('theme-mode', theme);
      }),

    toggleSidebar: () =>
      set((state) => {
        state.sidebarCollapsed = !state.sidebarCollapsed;
      }),

    setActivePage: (page) =>
      set((state) => {
        state.activePage = page;
      }),
  })),
);
