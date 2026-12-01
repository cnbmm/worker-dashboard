// ============================================================
// Worker Dashboard v5 — 业务组件: ChatPanel
// 用途: 群聊面板（消息列表 + SSE + 发送/CEO 模式）
// F2: 消息标签筛选器（全部/任务/通知/聊天/工作流）
// P-01: 上滑加载更早消息（Virtuoso startReached + firstItemIndex 锚定）
// P-02: 静默词本地预检二次确认 + send 回执（silent/warning）透传
// P-05: 配合 MessageBubble 展示未登记成员（前端无需额外处理）
// P-06: 移动端高度 100dvh + 安全区 + 触控目标 ≥44px
// P-07: 身份四态分流（管理员/认证访客/游客只读）+ 身份徽章 + 认证入口
// P-09: isOwn 归属判定（自己发的消息右侧渲染）
// B-01: 跨日日期分隔线（首条/跨日处渲染居中日期条，北京时间口径）
// B-02: 消息文本搜索（本地过滤已加载消息，与 F2 标签筛选 AND 叠加，显示命中数）
// B-03: 「回到底部」悬浮按钮（距底部 >1 屏显示，点击滚回最新并清未读）
// B-05: 智能分拣提示（太子职能前端化）：输入时识别 @ 与任务动词，仅提示建议动作，不改发送行为
// C-01: 价值型需求自动登记（Issue #9 收口的「半环」）：任务动词 + 无承接者时提示登记，
//       不静默调用任何写接口；登记动作由用户显式确认后跳转 /alerts 的收口面板
// ============================================================

import React, { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import { Textarea, Button, Switch, Tag, Tooltip, MessagePlugin, DialogPlugin, Input } from 'tdesign-react';
import { SendIcon, SecuredIcon, VerifiedIcon, UserCircleIcon, ArrowDownIcon } from 'tdesign-icons-react';
import { MessageBubble } from '@components/ui/message-bubble';
import { LoginDialog } from '@components/business/login-dialog';
import { useChatStream } from '@hooks/use-chat-stream';
import { useAppStore } from '@stores/app-store';
import { chatApi } from '@services/api';
import type { SendResult } from '@services/api';
import { adaptChatMessage } from '@services/api-client';
import { getStoredApiSecret, useSettingsStore } from '@stores/settings-store';
import { formatDate, formatDateTime } from '@utils/format';
import type { MessageType } from '@types/index';

interface ChatPanelProps {
  height?: number | string;
}

const CEO_MODE_KEY = 'oc-ceo-mode';

// P-02: 本地静默词预检 —— 已知禁词的提示性子集（后端词表为准，
// 未命中不拦发，命中仅二次确认；最终以 send 回执 silent 字段兜底）
const LOCAL_SILENT_HINTS = [
  'HEARTBEAT_OK',
  '连通性测试',
  '身份链路自检',
  'INBOX-ALERT',
  '[VP质检]',
  'VP巡更',
];

// F2: 标签筛选器定义（对齐设计 §28.4）
// 图标规范: UI 一律 TDesign 线性图标，标签/提示为纯文本，不用 emoji
const FILTERS: { key: 'all' | MessageType; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'task', label: '任务' },
  { key: 'notification', label: '通知' },
  { key: 'text', label: '聊天' },
  { key: 'workflow', label: '工作流' },
];

// P-01: Virtuoso 头部锚定起始序号（预留足够大的空段供向上插入）
const FIRST_ITEM_INDEX = 10000000;

// B-05: 任务型动词提示词表（太子分拣「任务型/闲聊直回」的前端近似，仅用于提示，不拦截）
const TASK_VERBS = [
  '帮我', '修复', '修一下', '部署', '实现', '开发', '创建', '新建', '发布', '上线',
  '检查', '巡检', '审计', '扫描', '测试', '汇总', '整理', '排查', '升级', '安装',
  '配置', '迁移', '重构', '清理', '统计', '导出', '生成', '翻译', '重写', '合并',
];

// C-01: 价值型（可交付）需求信号 —— 与 TASK_VERBS 的区别：
//   TASK_VERBS 用于「建议怎么发」；这里用于「这条需求将来怎么收口」。
//   命中即提示：该需求完成后可由「Issue 自动收口」核对已合并 PR 并关单。
const VALUE_SIGNALS = [
  '实现', '开发', '新增', '支持', '修复', '重构', '优化', '升级', '接入', '上线', '自动化',
  '功能', '需求', '排期', '交付',
];

/** 判定一条发言是否「价值型需求」（纯函数，可测；不产生任何副作用） */
export function isValueRequirement(text: string, described: boolean): boolean {
  const t = (text || '').trim();
  if (!t || described) return false;
  // 问句不是需求（避免「请问怎么配置?」被当成派活——B-05 冒烟同一反例的延续）
  if (/[?？]\s*$/.test(t)) return false;
  return VALUE_SIGNALS.some((k) => t.includes(k));
}

export const ChatPanel: React.FC<ChatPanelProps> = ({ height }) => {
  const messages = useAppStore((s) => s.messages);
  const roster = useAppStore((s) => s.roster);
  const visitor = useAppStore((s) => s.visitor);
  const trustLevels = useAppStore((s) => s.trustLevels);
  const chatHasMore = useAppStore((s) => s.chatHasMore);
  const chatLoadingOlder = useAppStore((s) => s.chatLoadingOlder);
  const addMessage = useAppStore((s) => s.addMessage);
  const resetUnread = useAppStore((s) => s.resetUnread);
  const storedSecret = useSettingsStore((s) => s.apiSecret);

  const virtuosoRef = useRef<VirtuosoHandle>(null);
  const skipAutoScrollRef = useRef(false);

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [ceoMode, setCeoMode] = useState(() => localStorage.getItem(CEO_MODE_KEY) === 'true');
  const [tip, setTip] = useState('');
  const [loginOpen, setLoginOpen] = useState(false);
  // F2: 当前筛选标签
  const [filter, setFilter] = useState<'all' | MessageType>('all');
  // B-02: 搜索关键词（空串 = 不搜索）
  const [search, setSearch] = useState('');
  // B-03: 距底部超过一屏时显示回到底部按钮
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [showBackBottom, setShowBackBottom] = useState(false);
  // P-01: 头部锚定序号
  const [firstItemIndex, setFirstItemIndex] = useState(FIRST_ITEM_INDEX);

  // P-07: 当前身份态（管理员=已配置 Secret；认证访客；游客只读）
  const hasSecret = Boolean(storedSecret) || Boolean(import.meta.env.VITE_API_SECRET);
  const verifiedVisitor = Boolean(visitor?.verified);

  // P-06: 高度默认走 CSS 变量（global.css 内 100vh 定义 + @supports 升级 100dvh）
  const panelHeight = height ?? 'var(--wd-chat-height, calc(100vh - 140px))';

  // F2 + B-02: 按标签过滤消息，叠加文本搜索（AND 语义，大小写不敏感，仅匹配消息文本）
  const query = search.trim().toLowerCase();
  const filteredMessages = useMemo(
    () =>
      messages.filter(
        (m) =>
          (filter === 'all' || m.type === filter) &&
          (!query || m.content.toLowerCase().includes(query)),
      ),
    [messages, filter, query],
  );

  const { loadOlder } = useChatStream();

  // B-03: 捕获 Virtuoso 滚动容器；挂载/替换时重新绑定 scroll 监听
  const handleScrollerRef = useCallback((el: HTMLElement | Window | null) => {
    setScroller(el instanceof HTMLDivElement ? el : null);
  }, []);

  useEffect(() => {
    if (!scroller) return;
    const onScroll = () => {
      // 距底部超过一屏才显示按钮
      setShowBackBottom(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > scroller.clientHeight);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [scroller]);

  // B-03: 滚回最新（firstItemIndex 模式下 scrollToIndex 用绝对序号）并清未读
  const scrollToLatest = useCallback(() => {
    virtuosoRef.current?.scrollToIndex({
      index: firstItemIndex + filteredMessages.length - 1,
      behavior: 'smooth',
    });
    resetUnread();
  }, [firstItemIndex, filteredMessages.length, resetUnread]);

  useEffect(() => {
    if (skipAutoScrollRef.current) {
      skipAutoScrollRef.current = false;
      return;
    }
    if (filteredMessages.length > 0) {
      setTimeout(() => {
        // firstItemIndex 模式下 scrollToIndex 使用绝对序号
        virtuosoRef.current?.scrollToIndex({
          index: firstItemIndex + filteredMessages.length - 1,
          behavior: 'smooth',
        });
      }, 100);
    }
  }, [filteredMessages.length, firstItemIndex]);

  // P-01: 顶部触达 → 加载更早一页；firstItemIndex 下移保持滚动位置不跳
  const handleStartReached = useCallback(async () => {
    if (filter !== 'all') return;
    if (!useAppStore.getState().chatHasMore || chatLoadingOlder) return;
    skipAutoScrollRef.current = true;
    const prepended = await loadOlder();
    if (prepended > 0) {
      setFirstItemIndex((i) => i - prepended);
    } else {
      skipAutoScrollRef.current = false;
    }
  }, [filter, chatLoadingOlder, loadOlder]);

  const toggleCeoMode = (checked: boolean) => {
    const secret = getStoredApiSecret();
    if (checked && !secret) {
      MessagePlugin.warning('请先在「系统管理」中配置 API Secret 后再开启总裁模式');
      return;
    }
    setCeoMode(checked);
    localStorage.setItem(CEO_MODE_KEY, String(checked));
    setTip(checked ? '总裁模式：消息将广播全员并派发 inbox 任务' : '');
  };

  const extractMentions = useCallback(
    (text: string) => {
      return roster.filter((m) => m.id !== 'CEO' && text.includes(`@${m.name}`));
    },
    [roster],
  );

  // B-05: 智能分拣提示 —— 依据当前输入预判发送动作（总裁广播/派活/普通），
  // 叠加太子式任务动词识别；仅提示，不修改任何发送行为
  const sortHint = useMemo(() => {
    const text = input.trim();
    if (!text) return '';
    const mentioned = extractMentions(text);
    const hitVerb = TASK_VERBS.find((v) => text.includes(v));
    if (ceoMode && hasSecret) {
      return hitVerb
        ? `分拣建议：总裁广播（含任务动词「${hitVerb}」，将广播全员并派发任务）`
        : '分拣建议：总裁广播（全员可见，强制确认）';
    }
    if (mentioned.length > 0) {
      return (
        `分拣建议：派活 → ${mentioned.map((w) => w.name).join('、')}` +
        (hitVerb ? `（命中任务动词「${hitVerb}」，任务型建议建单跟进）` : '')
      );
    }
    if (hitVerb) {
      return `分拣建议：含任务动词「${hitVerb}」，任务型可 @工人名 派活；闲聊可直发`;
    }
    return '分拣建议：普通群聊（闲聊直回）';
  }, [input, ceoMode, hasSecret, extractMentions]);

  // C-01: 价值型需求提示 —— 命中信号且未被 @ 定向认领时，提醒「这是可收口的功能型需求」。
  // 仅提示；登记/收口走「告警监控 → Issue 自动收口」面板，绝不在此静默写平台。
  const requirementHint = useMemo(() => {
    const text = input.trim();
    if (!text) return '';
    const mentioned = extractMentions(text);
    if (!isValueRequirement(text, mentioned.length > 0)) return '';
    return '收口提示：这是功能型需求，完成后可在「告警监控 → Issue 自动收口」核对已合并 PR 并一键关单';
  }, [input, extractMentions]);

  // P-02b: 命中疑似静默词 → 二次确认
  const confirmSilentHint = useCallback(
    (word: string) =>
      new Promise<boolean>((resolve) => {
        let settled = false;
        const dialog = DialogPlugin.confirm({
          header: '消息可能被看板过滤',
          body: `内容包含疑似静默词「${word}」，发送后看板侧可能不显示（仅在会话直查可见）。仍要发送？`,
          confirmBtn: '仍要发送',
          cancelBtn: '取消',
          onConfirm: () => {
            settled = true;
            dialog.destroy();
            resolve(true);
          },
          onClose: () => {
            if (!settled) resolve(false);
          },
        });
      }),
    [],
  );

  // P-02a: send 回执处理 —— 静默/告警透传到 tip；ok=false 视为失败
  const applySendReceipt = useCallback((data: SendResult | undefined, fallbackTip: string): boolean => {
    if (data && data.ok === false) {
      throw new Error('发送失败');
    }
    if (data?.silent) {
      setTip(`注意：已入档，但看板读侧会过滤（${data.silentReason || '命中静默规则'}）`);
      return true;
    }
    if (data?.warning) {
      setTip(String(data.warning));
      return true;
    }
    setTip(fallbackTip);
    return true;
  }, []);

  const handleSend = async () => {
    const text = input.trim();
    if (!text) return;

    // P-07a: 身份分流 —— 游客只读并引导认证（不再暴露管理员配置指引）
    if (!hasSecret && !verifiedVisitor) {
      setTip('游客只读：登录认证后可参与发言');
      setLoginOpen(true);
      return;
    }

    // P-02b: 本地静默词预检（提示性，以后端回执为准）
    const hitHint = LOCAL_SILENT_HINTS.find((w) => text.includes(w));
    if (hitHint && !(await confirmSilentHint(hitHint))) return;

    setSending(true);
    setTip('');

    try {
      // P-08b: 发送身份显式化 —— 管理员会话以 CEO 发言；
      // 认证访客不传 from，由后端按其鉴权态判定身份
      const fromId = hasSecret ? 'CEO' : undefined;
      const mentioned = hasSecret ? extractMentions(text) : [];

      if (ceoMode && hasSecret) {
        const res = await chatApi.sendMessage({
          content: text,
          from: fromId,
          subject: mentioned.length
            ? `总裁指令 → ${mentioned.map((w) => w.name).join('、')}`
            : '总裁广播',
        });

        if (!res.success) {
          throw new Error(res.error || '发送失败');
        }
        applySendReceipt(
          res.data as SendResult | undefined,
          mentioned.length
            ? `总裁指令已发送，已通知全员并 @${mentioned.map((w) => w.name).join('、')}`
            : '总裁广播已发送，全员需确认',
        );
        setInput('');
      } else if (mentioned.length > 0) {
        let ok = 0;
        let lastWarning = '';
        for (const worker of mentioned) {
          const res = await chatApi.sendMessage({
            content: text,
            from: fromId,
            to: worker.id,
            subject: text.slice(0, 50).replace(/\n/g, ' '),
          });
          if (res.success) {
            ok++;
            const w = (res.data as SendResult | undefined)?.warning;
            if (w) lastWarning = w;
          }
        }
        if (ok === 0) throw new Error('派活失败');
        setInput('');
        setTip(lastWarning || `已派发给 ${ok} 名工人`);
      } else {
        const res = await chatApi.sendMessage({
          content: text,
          from: fromId,
          subject: '群聊消息',
        });
        if (!res.success) throw new Error(res.error || '发送失败');
        applySendReceipt(res.data as SendResult | undefined, '消息已发送');
        setInput('');
      }

      // 乐观更新（SSE 也会推送）
      addMessage(
        adaptChatMessage({
          _id: `local-${Date.now()}`,
          from: fromId || visitor?.nickname || 'visitor',
          body: text,
          created_at: new Date().toISOString(),
          _bucket: 'chat',
        }),
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : '发送失败';
      MessagePlugin.error(msg);
      setTip(`发送失败：${msg}`);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (value: string, context: { e: React.KeyboardEvent<HTMLTextAreaElement> }) => {
    if (context.e.key === 'Enter' && !context.e.shiftKey) {
      context.e.preventDefault();
      handleSend();
    }
  };

  // P-07c: 身份徽章（信任等级描述来自 meta.trustLevels；图标统一 TDesign）
  const identityBadge = hasSecret ? (
    <Tooltip content="已配置 API Secret，以 CEO 身份发言与派活">
      <Tag theme="success" variant="light" icon={<SecuredIcon />}>管理员</Tag>
    </Tooltip>
  ) : verifiedVisitor ? (
    <Tooltip content={trustLevels[visitor?.trustLevel || ''] || '认证访客：可参与发言'}>
      <Tag theme="primary" variant="light" icon={<VerifiedIcon />}>
        {visitor?.nickname || '访客'}·{visitor?.trustLevel || 'L1'}
      </Tag>
    </Tooltip>
  ) : (
    <Tooltip content={trustLevels['L0'] || '游客只读，登录认证后可参与发言'}>
      <Tag theme="default" variant="light" icon={<UserCircleIcon />}>游客 L0·只读</Tag>
    </Tooltip>
  );

  // P-01: 列表头部状态提示
  const virtuosoComponents = useMemo(() => {
    const Header = () => (
      <div className="chat-list-header">
        {chatLoadingOlder
          ? '加载更早消息…'
          : filter !== 'all'
            ? chatHasMore
              ? '切回「全部」可查看更早消息'
              : ''
            : chatHasMore
              ? '上滑加载更早消息'
              : filteredMessages.length > 0
                ? '已到最早消息'
                : ''}
      </div>
    );
    return { Header };
  }, [chatLoadingOlder, chatHasMore, filter, filteredMessages.length]);

  return (
    <div className="chat-panel-root" style={{ display: 'flex', flexDirection: 'column', height: panelHeight }}>
      <div
        className="chat-toolbar"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '8px 12px',
          borderBottom: '1px solid var(--td-border-level-1-color)',
          flexWrap: 'wrap',
        }}
      >
        <Switch value={ceoMode} onChange={toggleCeoMode} label={['普通', '总裁模式']} />
        {ceoMode && <Tag theme="warning" variant="light" icon={<SecuredIcon />}>全员广播 + 强制确认</Tag>}
        {identityBadge}
        {/* F2: 消息标签筛选器 */}
        <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
          {FILTERS.map((f) => {
            const count =
              f.key === 'all' ? messages.length : messages.filter((m) => m.type === f.key).length;
            return (
              <Tag
                key={f.key}
                className="chat-filter-tag"
                theme={filter === f.key ? 'primary' : 'default'}
                variant={filter === f.key ? 'dark' : 'light'}
                style={{ cursor: 'pointer', userSelect: 'none' }}
                onClick={() => setFilter(f.key)}
              >
                {f.label}（{count}）
              </Tag>
            );
          })}
        </span>
        {/* B-02: 消息文本搜索框 + 命中数 */}
        <Input
          value={search}
          onChange={(v) => setSearch(String(v))}
          placeholder="搜索消息文本…"
          clearable
          size="small"
          style={{ width: 180 }}
        />
        {query && (
          <Tag theme="primary" variant="light">
            命中 {filteredMessages.length}
          </Tag>
        )}
        {tip && (
          <span style={{ fontSize: 12, color: ceoMode ? '#d4a017' : 'var(--td-text-color-secondary)' }}>
            {tip}
          </span>
        )}
      </div>

      <div style={{ flex: 1, overflow: 'hidden', position: 'relative' }}>
        {filteredMessages.length === 0 ? (
          <div
            style={{
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--td-text-color-placeholder)',
              fontSize: 13,
            }}
          >
            {filter === 'all' ? '暂无消息' : `暂无「${FILTERS.find((f) => f.key === filter)?.label}」类消息`}
          </div>
        ) : (
          <Virtuoso
            ref={virtuosoRef}
            firstItemIndex={firstItemIndex}
            totalCount={filteredMessages.length}
            startReached={handleStartReached}
            itemContent={(index) => {
              // firstItemIndex 模式下 index 为绝对序号，需换算回 0 基下标
              const zeroBased = index - firstItemIndex;
              const m = filteredMessages[zeroBased];
              if (!m) return null;
              // B-01: 跨日分隔线 —— 与上一条按北京时间比对日期；
              // 分隔条作为消息项内部元素渲染，不新增列表项，不影响 firstItemIndex 锚定
              const prev = zeroBased > 0 ? filteredMessages[zeroBased - 1] : undefined;
              const showDayDivider = !prev || formatDate(prev.timestamp) !== formatDate(m.timestamp);
              // P-09: 归属判定 —— 乐观更新的本地消息，或管理员会话中 CEO 的发言
              const isOwn = m.id.startsWith('local-') || (hasSecret && m.from === 'CEO');
              return (
                <div style={{ padding: '0 8px' }}>
                  {showDayDivider && (
                    <div className="chat-day-divider">—— {formatDateTime(m.timestamp, 'MM-DD')} ——</div>
                  )}
                  <MessageBubble message={m} isOwn={isOwn} />
                </div>
              );
            }}
            followOutput="smooth"
            scrollerRef={handleScrollerRef}
            components={virtuosoComponents}
            style={{ height: '100%' }}
          />
        )}
        {showBackBottom && filteredMessages.length > 0 && (
          <button className="chat-back-bottom" onClick={scrollToLatest} aria-label="回到底部">
            <ArrowDownIcon /> 底部
          </button>
        )}
      </div>

      <div
        className="chat-input-bar"
        style={{
          display: 'flex',
          gap: 8,
          padding: 12,
          borderTop: '1px solid var(--td-border-level-1-color)',
          alignItems: 'flex-end',
        }}
      >
        <Textarea
          value={input}
          onChange={setInput}
          onKeydown={handleKeyDown}
          placeholder={
            !hasSecret && !verifiedVisitor
              ? '游客只读模式，登录认证后可发言'
              : ceoMode
                ? '输入总裁指令…（@工人名 可定向派活）Enter 发送，Shift+Enter 换行'
                : '输入消息… 使用 @工人名 派活，Enter 发送'
          }
          autosize={{ minRows: 2, maxRows: 6 }}
          style={{ flex: 1 }}
        />
        <Button
          className="chat-send-btn"
          theme="primary"
          icon={<SendIcon />}
          loading={sending}
          onClick={handleSend}
        >
          发送
        </Button>
      </div>

      {/* B-05: 智能分拣提示（仅提示不改行为） */}
      {sortHint && <div className="chat-sort-hint">{sortHint}</div>}

      {/* C-01: 价值型需求收口提示（仅提示，登记与收口在 /alerts 面板完成） */}
      {requirementHint && <div className="chat-sort-hint">{requirementHint}</div>}

      {/* P-07a: 游客认证入口（复用 F4 登录/注册弹窗） */}
      <LoginDialog visible={loginOpen} onClose={() => setLoginOpen(false)} />
    </div>
  );
};
