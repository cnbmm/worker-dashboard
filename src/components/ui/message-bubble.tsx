// ============================================================
// 组件: MessageBubble — 聊天消息气泡
// 用途: 群聊消息展示，支持 Markdown 渲染
// P-09: React.memo 包裹 —— Virtuoso 滚动复用行时跳过 Markdown 重解析
// P-05: 花名册未登记成员显示「id（未登记）」+ 灰色徽章，不再裸奔机器名
// B-09: 时间旁「复制全文」按钮 —— navigator.clipboard 写入，失败静默
// ============================================================

import React, { useMemo, useState, useCallback } from 'react';
import { Tag, Space, Tooltip } from 'tdesign-react';
import { CopyIcon } from 'tdesign-icons-react';
import ReactMarkdown from 'react-markdown';
import { useAppStore } from '@stores/app-store';
import type { ChatMessage } from '@types/index';
import { formatHourMinute, formatDateTime } from '@utils/format';
import clsx from 'clsx';

interface MessageBubbleProps {
  message: ChatMessage;
  isOwn?: boolean;
  compact?: boolean;
  /** F1(v2): 高亮正文中的 @openclaw-* 句柄（Issue 楼镜像使用；默认关闭，不影响群聊气泡） */
  highlightHandles?: boolean;
}

/** @openclaw-* 句柄识别（工人账号统一前缀） */
const OPENCLAW_HANDLE_RE = /@openclaw-[A-Za-z0-9_-]+/g;

const MessageBubbleInner: React.FC<MessageBubbleProps> = ({
  message,
  isOwn = false,
  compact = false,
  highlightHandles = false,
}) => {
  const rosterMap = useAppStore((s) => s.rosterMap);
  const worker = rosterMap[message.from];
  // P-05: 名册查无此人且非 CEO —— 视为未登记成员（新工/外部来源）
  const unregistered = !worker && Boolean(message.from) && message.from !== 'CEO';

  const displayName = useMemo(() => {
    const base = worker?.name || message.fromName || message.from;
    return unregistered ? `${base}（未登记）` : base;
  }, [worker, message, unregistered]);

  const roleBadge = useMemo(() => {
    if (unregistered) {
      return <Tag size="small" variant="light" theme="default">未登记</Tag>;
    }
    if (!worker?.role) return null;
    const roleColors: Record<string, string> = {
      boss: 'danger',
      owner: 'warning',
      admin: 'primary',
      vice_owner: 'warning',
      member: 'default',
    };
    return (
      <Tag size="small" variant="light" theme={roleColors[worker.role] as 'danger' | 'warning' | 'primary' | 'default'}>
        {worker.role}
      </Tag>
    );
  }, [worker, unregistered]);

  const timeStr = useMemo(() => {
    return formatHourMinute(message.timestamp);
  }, [message.timestamp]);

  // B-09: 复制全文 —— clipboard 写入；无 API（非安全上下文）或写入失败均静默
  const [copied, setCopied] = useState(false);
  const handleCopy = useCallback(() => {
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard
      .writeText(message.content)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {
        /* 失败静默 */
      });
  }, [message.content]);

  if (compact) {
    return (
      <div className={clsx('message-bubble-compact', { 'is-own': isOwn })}>
        <span className="msg-time">{timeStr}</span>
        <span className="msg-author" style={{ fontWeight: 600, margin: '0 4px' }}>{displayName}</span>
        <span className="msg-content">{message.content}</span>
      </div>
    );
  }

  return (
    <div
      className={clsx('message-bubble', {
        'message-bubble--own': isOwn,
        [`message-bubble--${message.type}`]: true,
      })}
      style={{
        display: 'flex',
        gap: 8,
        padding: '6px 0',
        flexDirection: isOwn ? 'row-reverse' : 'row',
      }}
    >
      {/* 头像占位 */}
      <div
        className="message-avatar"
        style={{
          width: 32,
          height: 32,
          borderRadius: '50%',
          background: 'var(--td-brand-color)',
          color: '#fff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 14,
          fontWeight: 600,
          flexShrink: 0,
        }}
      >
        {displayName.charAt(0)}
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          className="message-header"
          style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}
        >
          <span style={{ fontWeight: 600, fontSize: 14 }}>{displayName}</span>
          {roleBadge}
          {message.platform && (
            <Tag size="small" variant="outline" style={{ fontSize: 11 }}>{message.platform}</Tag>
          )}
          <Tooltip content={formatDateTime(message.timestamp)}>
            <span style={{ fontSize: 11, color: 'var(--td-text-color-placeholder)' }}>{timeStr}</span>
          </Tooltip>
          {/* B-09: 复制全文（hover 显示，触屏常显，失败静默） */}
          <Tooltip content={copied ? '已复制' : '复制全文'}>
            <button className="msg-copy-btn" onClick={handleCopy} aria-label="复制全文">
              <CopyIcon />
            </button>
          </Tooltip>
        </div>

        <div
          className="message-body"
          style={{
            background: isOwn ? 'var(--td-brand-color-light)' : 'var(--td-bg-color-secondarycontainer)',
            borderRadius: 8,
            padding: '8px 12px',
            fontSize: 14,
            lineHeight: 1.6,
            wordBreak: 'break-word',
          }}
        >
          {message.type === 'system' ? (
            <span style={{ color: 'var(--td-text-color-placeholder)', fontStyle: 'italic' }}>
              {message.content}
            </span>
          ) : (
            <ReactMarkdown
              components={{
                p: ({ children }) => <span>{children}</span>,
                // F1(v2): 正文文本节点里高亮 @openclaw-* 句柄（不注入 HTML，仅切分文本片段）
                ...(highlightHandles
                  ? {
                      span: ({ children }) => <span>{highlightChildren(children)}</span>,
                    }
                  : {}),
                code: ({ children }) => (
                  <code style={{ background: 'var(--td-bg-color-component)', padding: '1px 4px', borderRadius: 3, fontSize: 13 }}>
                    {children}
                  </code>
                ),
              }}
            >
              {message.content}
            </ReactMarkdown>
          )}
        </div>

        {message.tags && message.tags.length > 0 && (
          <Space size="small" style={{ marginTop: 4 }}>
            {message.tags.map((tag) => (
              <Tag key={tag} size="small" variant="light" theme="primary">{tag}</Tag>
            ))}
          </Space>
        )}
      </div>
    </div>
  );
};

/** F1(v2): 将字符串子节点中的 @openclaw-* 句柄切出并加高亮样式；非字符串子节点原样透传 */
function highlightChildren(children: React.ReactNode): React.ReactNode {
  return React.Children.map(children, (child) => {
    if (typeof child !== 'string') return child;
    const out: React.ReactNode[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    const re = new RegExp(OPENCLAW_HANDLE_RE.source, 'g');
    let i = 0;
    while ((m = re.exec(child)) !== null) {
      if (m.index > last) out.push(child.slice(last, m.index));
      out.push(
        <span key={`hl-${i++}`} style={{ color: 'var(--td-text-color-brand)', fontWeight: 600 }}>
          {m[0]}
        </span>,
      );
      last = m.index + m[0].length;
    }
    if (last < child.length) out.push(child.slice(last));
    return out.length ? out : child;
  });
}

// P-09: memo 化 —— 消息列表虚拟滚动复用行时，props 不变则跳过 Markdown 重渲染
export const MessageBubble = React.memo(MessageBubbleInner);
