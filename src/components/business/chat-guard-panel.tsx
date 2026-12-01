// ============================================================
// Worker Dashboard v5 — 业务组件: ChatGuardPanel（群聊值守）
// ------------------------------------------------------------
// 值守三步（看 · 整 · 回）在 UI 上的落点：
//   · 看  ：开关 + 轮询节奏 + 最近扫描时间（看消息）
//   · 整  ：值守摘要（发言数/成员/分类计数）+ 需动作清单（整理消息）
//   · 回  ：逐条草案卡片，用户确认后才发送/派活（回复与转派）
//
// 对抗式审查（本组件自我约束）：
//   - 绝不自动发送：所有动作都需用户点确认；
//   - 「替我上班」开关默认关，开启时显著提示将授予写权限；
//   - 值守默认盯 Issue #8「工人交流群」，不误伤其他群。
//
// 图标规范: UI 一律 TDesign 线性图标，禁用 emoji。
// ============================================================

import React, { useState } from 'react';
import { Card, Switch, Tag, Button, Textarea, MessagePlugin, Tooltip, Radio, Space } from 'tdesign-react';
import { TimeIcon, RefreshIcon, SendIcon, SecuredIcon, NotificationIcon } from 'tdesign-icons-react';
import { useChatGuard } from '@hooks/use-chat-guard';
import { DEFAULT_GUARD_TARGET, dispatchWorkMode, type GuardCategory } from '@services/chat-guard';
import { chatApi } from '@services/api';
import { getStoredApiSecret } from '@stores/settings-store';
import { formatDateTime } from '@utils/format';
import type { GuardReplyDraft } from '@services/chat-guard';

// 分类展示元数据（标签 + 主题色）
const CATEGORY_META: Record<GuardCategory, { label: string; theme: 'default' | 'primary' | 'warning' | 'danger' }> = {
  chat: { label: '闲聊', theme: 'default' },
  ask: { label: '求助', theme: 'primary' },
  task: { label: '任务', theme: 'warning' },
  blocker: { label: '阻塞', theme: 'danger' },
};

// 轮询节奏选项
const INTERVAL_OPTIONS = [
  { label: '30 秒', value: 30000 },
  { label: '1 分钟', value: 60000 },
  { label: '5 分钟', value: 300000 },
];

export const ChatGuardPanel: React.FC = () => {
  const [enabled, setEnabled] = useState(false);
  const [intervalMs, setIntervalMs] = useState(30000);
  const [workMode, setWorkMode] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [edited, setEdited] = useState<Record<string, string>>({});

  const { digest, drafts, lastScanAt, scanNow, dismissDraft, isLoading, error } = useChatGuard({
    enabled,
    intervalMs,
  });

  const hasSecret = Boolean(getStoredApiSecret());

  // 确认并发送一条值守回复（普通评论：不触发工作模式）
  const handleSendReply = async (draft: GuardReplyDraft) => {
    const body = (edited[draft.replyTo] ?? draft.body).trim();
    if (!body) {
      MessagePlugin.warning('回复内容为空');
      return;
    }
    setSendingId(draft.replyTo);
    try {
      const res = await chatApi.sendMessage({ content: body, from: 'CodeBuddy', subject: '值守回复' });
      if (!res.success) throw new Error(res.error || '发送失败');
      MessagePlugin.success('值守回复已发出');
      dismissDraft(draft.replyTo);
    } catch (e) {
      MessagePlugin.error(e instanceof Error ? e.message : '发送失败');
    } finally {
      setSendingId(null);
    }
  };

  // 以「替我上班」接口形态下发开工指令（work_mode: true 才进入工作模式）
  const handleDispatch = async (draft: GuardReplyDraft) => {
    const instruction = (edited[draft.replyTo] ?? draft.body).trim();
    if (!instruction) {
      MessagePlugin.warning('开工指令为空');
      return;
    }
    setSendingId(draft.replyTo);
    try {
      const res = await dispatchWorkMode({
        target: DEFAULT_GUARD_TARGET,
        instruction,
        workMode,
        assignee: 'CodeBuddy',
      });
      if (!res.ok) throw new Error(res.error || '下发失败');
      MessagePlugin.success(
        res.workMode ? '开工指令已下发（work_mode: true，执行者进入替我上班模式）' : '指令已下发（work_mode: false，执行者仅可读）',
      );
      dismissDraft(draft.replyTo);
    } catch (e) {
      MessagePlugin.error(e instanceof Error ? e.message : '下发失败');
    } finally {
      setSendingId(null);
    }
  };

  return (
    <Card
      title={
        <Space>
          <span>群聊值守</span>
          <Tag theme="primary" variant="light">{DEFAULT_GUARD_TARGET.label}</Tag>
          <Tag variant="light">
            {DEFAULT_GUARD_TARGET.repo} #{DEFAULT_GUARD_TARGET.issue}
          </Tag>
        </Space>
      }
      bordered
      style={{ marginBottom: 16 }}
    >
      {/* 看：值守开关 + 节奏 + 立即扫描 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', marginBottom: 12 }}>
        <Switch value={enabled} onChange={setEnabled} label={['值守关', '值守中']} />
        <Radio.Group
          value={intervalMs}
          onChange={(v) => setIntervalMs(Number(v))}
          disabled={!enabled}
        >
          {INTERVAL_OPTIONS.map((o) => (
            <Radio.Button key={o.value} value={o.value}>{o.label}</Radio.Button>
          ))}
        </Radio.Group>
        <Button
          theme="default"
          variant="outline"
          icon={<RefreshIcon />}
          disabled={!enabled}
          loading={isLoading}
          onClick={scanNow}
        >
          立即值守
        </Button>
        {lastScanAt ? (
          <span style={{ fontSize: 12, color: 'var(--td-text-color-placeholder)' }}>
            <TimeIcon /> 上次值守 {formatDateTime(new Date(lastScanAt).toISOString())}
          </span>
        ) : null}
      </div>

      {/* 整：值守摘要 */}
      <div
        style={{
          padding: '8px 12px',
          background: 'var(--td-bg-color-secondarycontainer)',
          borderRadius: 6,
          fontSize: 13,
          marginBottom: 12,
        }}
      >
        {enabled ? digest.summary : '值守未开启：打开开关后开始看消息、整理并出草案。'}
        {enabled && (
          <span style={{ marginLeft: 8 }}>
            {(['blocker', 'task', 'ask', 'chat'] as GuardCategory[]).map((c) =>
              digest.counts[c] > 0 ? (
                <Tag key={c} theme={CATEGORY_META[c].theme} variant="light" style={{ marginRight: 4 }}>
                  {CATEGORY_META[c].label} {digest.counts[c]}
                </Tag>
              ) : null,
            )}
          </span>
        )}
      </div>

      {error && (
        <div style={{ color: 'var(--td-error-color)', fontSize: 12, marginBottom: 8 }}>
          <NotificationIcon /> 值守扫描失败：{error}
        </div>
      )}

      {/* 回：待确认草案 */}
      {drafts.length === 0 ? (
        <div style={{ color: 'var(--td-text-color-placeholder)', fontSize: 13, padding: '8px 0' }}>
          {enabled ? '暂无需要动作的新发言。' : '值守开启后，需要回复/派活的发言会在此列出草案。'}
        </div>
      ) : (
        <Space direction="vertical" style={{ width: '100%' }}>
          {drafts.map((d) => (
            <Card
              key={d.replyTo}
              size="small"
              bordered
              style={{ background: 'var(--td-bg-color-container)' }}
              title={
                <Space>
                  <Tag theme={d.needIssue ? 'warning' : 'primary'} variant="light">
                    {d.needIssue ? '建议立项' : '建议接话'}
                  </Tag>
                  <span style={{ fontSize: 12, color: 'var(--td-text-color-placeholder)' }}>
                    草案（未发送）
                  </span>
                </Space>
              }
            >
              <Textarea
                value={edited[d.replyTo] ?? d.body}
                onChange={(v) => setEdited((prev) => ({ ...prev, [d.replyTo]: String(v) }))}
                autosize={{ minRows: 2, maxRows: 6 }}
              />
              <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                <Button
                  size="small"
                  theme="primary"
                  icon={<SendIcon />}
                  loading={sendingId === d.replyTo}
                  onClick={() => handleSendReply(d)}
                >
                  确认发送
                </Button>
                <Button
                  size="small"
                  theme="warning"
                  variant="outline"
                  icon={<SecuredIcon />}
                  loading={sendingId === d.replyTo}
                  onClick={() => handleDispatch(d)}
                >
                  下发开工指令
                </Button>
                <Button size="small" variant="text" onClick={() => dismissDraft(d.replyTo)}>
                  忽略
                </Button>
              </div>
            </Card>
          ))}
        </Space>
      )}

      {/* 替我上班（work_mode）开关 —— 默认关，开启显著提示 */}
      <div
        style={{
          marginTop: 16,
          padding: '10px 12px',
          border: '1px solid var(--td-border-level-1-color)',
          borderRadius: 6,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <Tooltip content="work_mode: true = 补发开工指令给 NPC 开「替我上班」模式，执行者拿到写权限（可推分支/建 PR）">
          <Switch value={workMode} onChange={setWorkMode} label={['只读', '替我上班']} />
        </Tooltip>
        {workMode ? (
          <Tag theme="warning" variant="light" icon={<SecuredIcon />}>
            work_mode: true —— 下发即可写（授权执行者改仓库）
          </Tag>
        ) : (
          <Tag variant="light">work_mode: false —— 仅评论留痕，执行者只读</Tag>
        )}
        {!hasSecret && <Tag theme="danger" variant="light">未配置 API Secret</Tag>}
      </div>
    </Card>
  );
};
