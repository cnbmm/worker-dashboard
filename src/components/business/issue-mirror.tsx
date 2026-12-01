// ============================================================
// 组件: IssueMirror — F1(v2) Issue 楼镜像（群聊页新标签）
// 规格: Issue #11 §一 v2 —— 看板做「真源（issue 评论区）的镜像」而非第二真源
// 数据源: services/issue-comments（只读，选配 cnbToken，凭证不落 URL）
// 形态  : MessageBubble 气泡流 + ReactMarkdown 复用 + @openclaw-* 高亮
//         + 「仅看 @openclaw-y」过滤 chips + "在 issue 中查看"外链
//         + Virtuoso 列表 + utils/format 北京时间口径
// 错误态: 未配置令牌 → 明确错误态 + 配置指引（不静默、不伪造）；请求失败 → HTTP 状态可见
// 验收  : 配置令牌后 渲染楼层数 === 接口返回数组长度且含 CEO 公告楼；
//         未配置令牌时错误态与指引可见（断言 DOM 数量，不是 loading 消失）
// ============================================================

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Virtuoso } from 'react-virtuoso';
import { Button, Card, Tag, Space, Link as TLink } from 'tdesign-react';
import { RefreshIcon, LinkIcon, InfoCircleIcon } from 'tdesign-icons-react';
import { MessageBubble } from '@components/ui/message-bubble';
import {
  CNB_TOKEN_MISSING,
  ISSUE_MIRROR_IID,
  ISSUE_MIRROR_URL,
  fetchIssueComments,
  type IssueComment,
} from '@services/issue-comments';
import { useSettingsStore } from '@stores/settings-store';

/** MessageBubble 所需的 ChatMessage 最小形状（本文件仅用于适配 IssueComment，
 *  避免引入 @types/index 类型别名——该别名在本仓触发基线 TS6137，不新增同类错误） */
interface BubbleMessage {
  id: string;
  msgId: string;
  from: string;
  fromName: string;
  content: string;
  timestamp: string;
  type: 'text';
  source: 'chat';
}

/** 默认被「仅看」的目标（本群主力工号；无匹配则不改变渲染结果） */
const FOCUS_HANDLE = '@openclaw-y';

/** IssueComment → ChatMessage 适配（复用 MessageBubble 渲染；rosterMap 以 author.username 命中） */
export function toChatMessage(c: IssueComment): BubbleMessage {
  return {
    id: c.id,
    msgId: c.id,
    from: c.author?.username || 'unknown',
    fromName: c.author?.nickname || c.author?.username || 'unknown',
    content: c.body || '',
    timestamp: c.created_at,
    type: 'text',
    source: 'chat',
  };
}

/** 楼层是否命中「仅看」句柄 */
export function matchesFocus(c: IssueComment): boolean {
  return (c.body || '').includes(FOCUS_HANDLE);
}

export const IssueMirror: React.FC = () => {
  const cnbToken = useSettingsStore((s) => s.cnbToken);

  const [comments, setComments] = useState<IssueComment[]>([]);
  const [loading, setLoading] = useState(false);
  // 错误态: '' = 无错误；CNB_TOKEN_MISSING = 未配置令牌；其余为 HTTP/网络错误文本
  const [error, setError] = useState('');
  const [focusOnly, setFocusOnly] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await fetchIssueComments();
      setComments(list);
    } catch (e) {
      setComments([]);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  // 令牌就绪后自动加载；令牌变化（配置/清除）时重载
  useEffect(() => {
    if (cnbToken) {
      void load();
    } else {
      setComments([]);
      setError(CNB_TOKEN_MISSING);
    }
  }, [cnbToken, load]);

  const tokenMissing = error === CNB_TOKEN_MISSING;

  // 「仅看 @openclaw-y」过滤（本地，不影响接口返回数）
  const visible = useMemo(
    () => (focusOnly ? comments.filter(matchesFocus) : comments),
    [comments, focusOnly],
  );
  const focusedCount = useMemo(() => comments.filter(matchesFocus).length, [comments]);

  // 未配置令牌: 明确错误态 + 配置指引（不算失败，也不伪造数据）
  if (!cnbToken || tokenMissing) {
    return (
      <div style={{ marginTop: 16 }} data-issue-mirror-state="no-token">
      <Card bordered>
        <Space direction="vertical" size={8} align="start">
          <Space align="center" size={6}>
            <InfoCircleIcon style={{ color: 'var(--td-warning-color)' }} />
            <span style={{ fontWeight: 600 }}>尚未配置 CNB 只读令牌，无法读取 Issue 楼</span>
          </Space>
          <div style={{ fontSize: 13, color: 'var(--td-text-color-secondary)', lineHeight: 1.9 }}>
            Issue 评论区接口<b>非匿名可读</b>（无凭证返回 401），需一次性配置只读令牌：
            <ol style={{ margin: '6px 0 0 18px' }}>
              <li>打开「系统管理」→「系统设置」</li>
              <li>填写 <code>CNB Token</code>（只读即可，本地保存、仅走请求头、不落 URL）</li>
              <li>保存后回到本页，楼层将自动加载</li>
            </ol>
          </div>
          <TLink href={ISSUE_MIRROR_URL} target="_blank" theme="primary">
            在 issue 中查看
          </TLink>
        </Space>
      </Card>
      </div>
    );
  }

  return (
    <div style={{ marginTop: 16 }} data-issue-mirror-state={error ? 'error' : 'ready'}>
      {/* 头部：楼层计数 + 过滤 chips + 外链 + 刷新 */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 8,
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <Space size={8} align="center">
          <span
            style={{ fontSize: 13, color: 'var(--td-text-color-secondary)' }}
            data-issue-floor-count={comments.length}
          >
            真源: Issue #{ISSUE_MIRROR_IID} 评论区 · 楼层 {comments.length}
            {focusOnly ? ` / 命中 ${visible.length}` : ''}
          </span>
          <Tag
            size="small"
            variant="light"
            theme={focusOnly ? 'primary' : 'default'}
            style={{ cursor: 'pointer' }}
            data-issue-mirror-filter={focusOnly ? 'on' : 'off'}
            onClick={() => setFocusOnly((v) => !v)}
          >
            仅看 {FOCUS_HANDLE}（{focusedCount}）
          </Tag>
        </Space>
        <Space size={8} align="center">
          <TLink href={ISSUE_MIRROR_URL} target="_blank" theme="primary">
            <LinkIcon /> 在 issue 中查看
          </TLink>
          <Button size="small" variant="text" icon={<RefreshIcon />} onClick={() => void load()}>
            刷新
          </Button>
        </Space>
      </div>

      {/* 请求失败态：HTTP 状态/错误体可见（不许静默） */}
      {error && !tokenMissing && (
        <div data-issue-mirror-error="http">
          <Card bordered style={{ marginBottom: 8 }}>
            <span style={{ color: 'var(--td-error-color)' }}>读取失败：{error}</span>
          </Card>
        </div>
      )}

      {loading && comments.length === 0 ? (
        <div style={{ padding: 40, textAlign: 'center', color: 'var(--td-text-color-placeholder)' }}>
          加载 Issue 楼...
        </div>
      ) : (
        <Card bordered style={{ padding: 0 }}>
          <Virtuoso
            style={{ height: 'var(--wd-chat-height, calc(100vh - 140px))' }}
            data={visible}
            itemContent={(_index, c) => (
              <div style={{ padding: '2px 12px' }} data-issue-floor={c.id}>
                <MessageBubble message={toChatMessage(c)} highlightHandles />
              </div>
            )}
          />
        </Card>
      )}
    </div>
  );
};
