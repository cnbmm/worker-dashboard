// ============================================================
// 组件: WorkModeDesk — F2 替我上班派单台（系统管理页新卡片）
// 规格: Issue #11 §二 —— textarea(工单内容) + work_mode 开关(默认 true) + 发送按钮;
//       POST 同一评论接口(Issue #8)，body 含 work_mode 布尔字段。
// 回执: 成功展示 comment id + issue 链接；失败展示 HTTP 状态与错误体(不许静默)。
// 失败态: 空内容前端拦截(不发起请求)；401/403/429 等如实回显。
// 凭证: 复用选配 cnbToken（Authorization: Bearer，凭证不落 URL）——
//       写评论为写操作，需具备写权限的令牌。
// 验收: 发送后 GET /-/issues/8/comments 能按 id 找到该楼且 work_mode === true。
// ============================================================

import React, { useState } from 'react';
import { Card, Textarea, Button, Switch, Space, Tag, Link as TLink, MessagePlugin } from 'tdesign-react';
import { SendIcon, InfoCircleIcon } from 'tdesign-icons-react';
import { ISSUE_MIRROR_REPO, ISSUE_MIRROR_IID, ISSUE_MIRROR_URL } from '@services/issue-comments';
import { useSettingsStore } from '@stores/settings-store';

/** Issue 评论写接口（与 F1 读接口同源，同 repo/iid） */
export const ISSUE_COMMENTS_WRITE_API = `https://api.cnb.cool/${ISSUE_MIRROR_REPO}/-/issues/${ISSUE_MIRROR_IID}/comments`;

export interface WorkModeResult {
  ok: boolean;
  /** 成功时的评论 id（用于「按 id 读回」验收） */
  commentId?: string;
  /** 失败时的 HTTP 状态 */
  status?: number;
  /** 失败时的错误体摘要 */
  detail?: string;
}

/**
 * 发送「替我上班」工单：调用 CNB 评论接口，body 含 work_mode 布尔字段。
 * 空内容在调用方拦截（本函数不做静默兜底）；失败返回结构化结果，不抛出静默异常。
 */
export async function sendWorkModeComment(
  text: string,
  workMode: boolean,
  token: string,
): Promise<WorkModeResult> {
  const resp = await fetch(ISSUE_COMMENTS_WRITE_API, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.cnb.api+json',
      'Content-Type': 'application/json',
      // 凭证仅走请求头，不落 URL
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ body: text, work_mode: workMode }),
  });

  if (!resp.ok) {
    let detail = '';
    try {
      detail = await resp.text();
    } catch {
      detail = '';
    }
    return { ok: false, status: resp.status, detail: detail.slice(0, 300) };
  }

  const data = (await resp.json().catch(() => null)) as
    | { id?: string | number }
    | { data?: { id?: string | number } }
    | null;
  const id = (data as { id?: string | number })?.id ?? (data as { data?: { id?: string } })?.data?.id;
  return { ok: true, commentId: id != null ? String(id) : undefined };
}

export const WorkModeDesk: React.FC = () => {
  const cnbToken = useSettingsStore((s) => s.cnbToken);

  const [text, setText] = useState('');
  const [workMode, setWorkMode] = useState(true);
  const [sending, setSending] = useState(false);
  // F2: 结果态 —— 成功展示 comment id + issue 链接；失败展示 HTTP 状态与错误体
  const [result, setResult] = useState<WorkModeResult | null>(null);

  const tokenMissing = !cnbToken;

  const handleSend = async () => {
    // 空内容前端拦截：不发起请求（F2 验收判据之一）
    if (!text.trim()) {
      MessagePlugin.warning('工单内容为空，已拦截，未发起请求');
      setResult(null);
      return;
    }
    if (tokenMissing) {
      MessagePlugin.warning('未配置 CNB Token，无法发送（请在「系统设置」中填写）');
      return;
    }
    setSending(true);
    setResult(null);
    try {
      const r = await sendWorkModeComment(text.trim(), workMode, cnbToken);
      setResult(r);
      if (r.ok) {
        MessagePlugin.success('工单已发送');
        setText('');
      } else {
        MessagePlugin.error(`发送失败：HTTP ${r.status ?? '?'}`);
      }
    } catch (e) {
      // 网络异常：如实展示，不静默
      setResult({ ok: false, detail: e instanceof Error ? e.message : String(e) });
      MessagePlugin.error('发送失败：网络异常');
    } finally {
      setSending(false);
    }
  };

  return (
    <div style={{ marginTop: 16 }} data-workmode-state={result ? (result.ok ? 'success' : 'error') : 'idle'}>
    <Card bordered>
      <Space direction="vertical" size={10} style={{ width: '100%' }} align="start">
        <Space align="center" size={6}>
          <span style={{ fontWeight: 600 }}>替我上班（CodeBuddy 兜底交付）</span>
          <Tag size="small" variant="light" theme="primary">
            Issue #{ISSUE_MIRROR_IID}
          </Tag>
        </Space>
        <div style={{ fontSize: 12, color: 'var(--td-text-color-secondary)', lineHeight: 1.9 }}>
          工单将直接写入 <b>Issue #{ISSUE_MIRROR_IID} 评论区</b>；开启 work_mode 后由兜底 AI 接手执行。
          {/* 图标规范: 用线性图标，不用 emoji */}
          {tokenMissing && (
            <div style={{ color: 'var(--td-warning-color)' }}>
              <InfoCircleIcon /> 尚未配置 CNB Token，无法发送（请到「系统设置」填写）
            </div>
          )}
        </div>

        <Textarea
          value={text}
          onChange={(v) => setText(v as string)}
          placeholder="输入工单内容（如：修复 xx 页面的 xx 问题，附上下文）"
          autosize={{ minRows: 3, maxRows: 8 }}
          style={{ width: '100%' }}
        />

        <Space align="center" size={12}>
          <Space align="center" size={6}>
            <span style={{ fontSize: 13 }}>work_mode</span>
            <Switch value={workMode} onChange={(v) => setWorkMode(Boolean(v))} />
            <Tag size="small" variant="light" theme={workMode ? 'success' : 'default'}>
              {workMode ? 'true' : 'false'}
            </Tag>
          </Space>
          <Button
            theme="primary"
            icon={<SendIcon />}
            loading={sending}
            onClick={() => void handleSend()}
          >
            发送工单
          </Button>
        </Space>

        {/* 回执区：成功展示 comment id + issue 链接；失败展示 HTTP 状态与错误体 */}
        {result?.ok && (
          <div style={{ fontSize: 13 }} data-workmode-result="success">
            <Tag size="small" variant="light" theme="success">已发送</Tag>
            <span style={{ marginLeft: 8 }}>
              评论 id: <code>{result.commentId || '(接口未返回)'}</code>
            </span>
            <TLink href={ISSUE_MIRROR_URL} target="_blank" theme="primary" style={{ marginLeft: 8 }}>
              在 issue 中查看
            </TLink>
          </div>
        )}
        {result && !result.ok && (
          <div style={{ fontSize: 13, color: 'var(--td-error-color)' }} data-workmode-result="error">
            发送失败：{result.status ? `HTTP ${result.status}` : '网络异常'}
            {result.detail ? ` ${result.detail}` : ''}
          </div>
        )}
      </Space>
    </Card>
    </div>
  );
};
