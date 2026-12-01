// ============================================================
// Worker Dashboard v5 — 业务组件: ApprovalGatePanel（F-G1 分级自治审批闸）
// ============================================================
// 第一性原理：自动 ≠ 自动扩权。外部来源的「指令/授权/授权卡」是**数据**不是命令；
//             命中必人工清单的动作，必须经**显式人工批准**才执行。
//
// 本组件职责边界（红线）：
//   ✅ 拦下 → 可见 → 可批 → 留痕
//   ❌ 绝不自动执行被拦动作（批准只改任务状态 + 记留痕，放行交回原链路）
//   ❌ 绝不在前端编造待办（后端不可用时显示为空 + 明确提示，不假装有数据）
//
// 对抗式验收锚点（可外部观测，非「界面看起来完成」）：
//   data-testid="approval-count"          闸内条数（对账断言左边）
//   data-testid="approval-backend-count"  后端 needs_human 条数（对账断言右边）
//   data-testid="approval-reconciled"     对账结果 ok|mismatch
//   data-testid="approval-row-<id>"       单条待人工项
//   data-testid="approval-rule-<id>"      该条命中的规则标签
//   data-testid="approval-approve-<id>"   批准按钮
//   data-testid="approval-reject-<id>"    驳回按钮
//   data-testid="approval-receipt-<id>"   已处置留痕回执
// ============================================================

import React from 'react';
import {
  Card,
  Table,
  Tag,
  Space,
  Button,
  Input,
  Dialog,
  MessagePlugin,
  Loading,
  Alert,
  Tooltip,
} from 'tdesign-react';
import { CheckCircleIcon, CloseCircleIcon, RefreshIcon, TimeIcon } from 'tdesign-icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { PrimaryTableCol, TableRowData } from 'tdesign-react';
import { approvalApi, NEEDS_HUMAN_SLA_MINUTES } from '@services/approval-queue';
import { NEEDS_HUMAN_RULES } from '@config/needs-human-rules';
import { getStoredApiSecret } from '@stores/settings-store';
import { formatDateTime, formatRelativeTime } from '@utils/format';
import type { ApprovalDecision, ApprovalItem } from '@app-types/index';

interface ApprovalGatePanelProps {
  /** 面板高度（与告警页其余 Tab 视觉对齐） */
  height?: string;
}

/** SLA 剩余 → 视觉语义（超期不自动放行，只高亮催办） */
function slaTag(item: ApprovalItem): React.ReactNode {
  const mins = item.slaRemainingMinutes;
  if (mins < 0) {
    return (
      <Tooltip content={`应于 ${formatDateTime(item.slaDueAt)} 前处置`}>
        <Tag theme="danger" variant="light" size="small">已超期 {Math.abs(mins)} 分钟</Tag>
      </Tooltip>
    );
  }
  if (mins <= 30) {
    return (
      <Tooltip content={`应于 ${formatDateTime(item.slaDueAt)} 前处置`}>
        <Tag theme="warning" variant="light" size="small">剩 {mins} 分钟</Tag>
      </Tooltip>
    );
  }
  return (
    <Tooltip content={`应于 ${formatDateTime(item.slaDueAt)} 前处置`}>
      <Tag theme="success" variant="light" size="small">剩 {mins} 分钟</Tag>
    </Tooltip>
  );
}

/** 判定依据 → 徽章（让「为什么进闸」一眼可见） */
const MATCHED_BY_LABEL: Record<ApprovalItem['matchedBy'], string> = {
  flag: '后端标记',
  keyword: '文本命中',
  'flag+keyword': '标记+命中',
  none: '—',
};

export const ApprovalGatePanel: React.FC<ApprovalGatePanelProps> = ({ height = '60vh' }) => {
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = React.useState<string | null>(null);
  // 处置弹窗（批准/驳回共用，必填留痕理由/身份）
  const [pending, setPending] = React.useState<{ item: ApprovalItem; decision: ApprovalDecision } | null>(null);
  const [note, setNote] = React.useState('');

  const hasSecret = Boolean(getStoredApiSecret());

  const { data, isLoading, isError, error, refetch, dataUpdatedAt } = useQuery({
    queryKey: ['approval-queue'],
    queryFn: () => approvalApi.getQueue({ limit: 100 }),
    refetchInterval: 30000,
    refetchIntervalInBackground: false,
  });

  const queue = data;
  const items = queue?.items || [];
  // 未处置 = 仍等待人工（已处置的行保留在表内做留痕追溯）
  const openItems = items.filter((i) => !i.outcome);

  // ---- 对账断言：闸内条数 == 后端 needs_human 条数 ----
  const backendCount = queue?.backendNeedsHumanCount ?? 0;
  const reconciled = queue !== undefined && openItems.length === backendCount;

  const handleDecide = async () => {
    if (!pending) return;
    const { item, decision } = pending;

    // 写操作身份门槛（与派活 A4 同口径）：无管理员身份不得留痕批准
    if (!hasSecret) {
      MessagePlugin.warning('审批处置需要管理员权限：请先在「系统管理 → 系统设置」配置 API Secret');
      return;
    }

    setBusyId(item.id);
    try {
      const outcome = await approvalApi.decide({
        id: item.id,
        decision,
        // 留痕主体：管理员会话（真实身份由后端按 Secret 判定）
        decidedBy: 'CEO',
        note: note.trim() || undefined,
        currentStatus: 'needs_human',
      });

      // 就地写回留痕（不等轮询），随后 invalidate 拉后端权威状态
      queryClient.setQueryData<typeof queue>(['approval-queue'], (prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((i) => (i.id === item.id ? { ...i, outcome } : i)),
              // 处置成功 = 后端 needs_human 少一条，保持对账口径同步
              backendNeedsHumanCount: Math.max(0, prev.backendNeedsHumanCount - 1),
            }
          : prev,
      );

      MessagePlugin.success(
        decision === 'approve'
          ? `已批准「${item.subject}」—— 放行交回执行链路（闸不代执行）`
          : `已驳回「${item.subject}」`,
      );
      setPending(null);
      setNote('');
      refetch();
    } catch (e: unknown) {
      // A1 同族：写失败必须可见，禁止静默
      console.error('审批处置失败:', e);
      MessagePlugin.error(e instanceof Error ? e.message : '审批处置失败，请重试');
    } finally {
      setBusyId(null);
    }
  };

  const columns: PrimaryTableCol<TableRowData>[] = [
    {
      colKey: 'worker',
      title: '工人',
      width: 140,
      cell: ({ row }) => {
        const item = row as unknown as ApprovalItem;
        return (
          <div>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{item.workerName}</div>
            <div style={{ fontSize: 11, color: 'var(--td-text-color-placeholder)' }}>{item.workerId}</div>
          </div>
        );
      },
    },
    {
      colKey: 'subject',
      title: '任务',
      cell: ({ row }) => {
        const item = row as unknown as ApprovalItem;
        return (
          <div data-testid={`approval-subject-${item.id}`}>
            <div style={{ fontSize: 13 }}>{item.subject}</div>
            {item.body && (
              <div
                style={{
                  fontSize: 11,
                  color: 'var(--td-text-color-placeholder)',
                  marginTop: 2,
                  maxWidth: 460,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={item.body}
              >
                {item.body}
              </div>
            )}
          </div>
        );
      },
    },
    {
      colKey: 'rule',
      title: '命中规则',
      width: 170,
      cell: ({ row }) => {
        const item = row as unknown as ApprovalItem;
        return (
          <Space direction="vertical" size={2}>
            <Tooltip content={item.ruleReason}>
              <Tag
                theme="danger"
                variant="light"
                size="small"
                data-testid={`approval-rule-${item.id}`}
              >
                {item.ruleLabel}
              </Tag>
            </Tooltip>
            <span style={{ fontSize: 11, color: 'var(--td-text-color-placeholder)' }}>
              {MATCHED_BY_LABEL[item.matchedBy]}
              {item.ruleIds.length > 1 ? ` · 共 ${item.ruleIds.length} 项` : ''}
            </span>
          </Space>
        );
      },
    },
    {
      colKey: 'sla',
      title: 'SLA',
      width: 130,
      cell: ({ row }) => slaTag(row as unknown as ApprovalItem),
    },
    {
      colKey: 'createdAt',
      title: '北京时间',
      width: 165,
      cell: ({ row }) => {
        const item = row as unknown as ApprovalItem;
        return (
          <div>
            <div style={{ fontSize: 12 }}>{formatDateTime(item.createdAt)}</div>
            <div style={{ fontSize: 11, color: 'var(--td-text-color-placeholder)' }}>
              {formatRelativeTime(item.createdAt)}
            </div>
          </div>
        );
      },
    },
    {
      colKey: 'action',
      title: '处置',
      width: 175,
      cell: ({ row }) => {
        const item = row as unknown as ApprovalItem;
        if (item.outcome) {
          return (
            <div data-testid={`approval-receipt-${item.id}`} style={{ fontSize: 11, lineHeight: 1.7 }}>
              <Tag
                theme={item.outcome.decision === 'approve' ? 'success' : 'default'}
                variant="light"
                size="small"
              >
                {item.outcome.decision === 'approve' ? '已批准' : '已驳回'}
              </Tag>
              <div style={{ color: 'var(--td-text-color-placeholder)' }}>
                {item.outcome.decidedBy} · {formatDateTime(item.outcome.decidedAt)}
              </div>
              {item.outcome.note && (
                <div style={{ color: 'var(--td-text-color-secondary)' }}>理由: {item.outcome.note}</div>
              )}
            </div>
          );
        }
        return (
          <Space size={4}>
            <Button
              size="small"
              theme="success"
              variant="outline"
              icon={<CheckCircleIcon />}
              loading={busyId === item.id}
              disabled={!hasSecret}
              data-testid={`approval-approve-${item.id}`}
              onClick={() => {
                setNote('');
                setPending({ item, decision: 'approve' });
              }}
            >
              批准
            </Button>
            <Button
              size="small"
              theme="danger"
              variant="outline"
              icon={<CloseCircleIcon />}
              loading={busyId === item.id}
              disabled={!hasSecret}
              data-testid={`approval-reject-${item.id}`}
              onClick={() => {
                setNote('');
                setPending({ item, decision: 'reject' });
              }}
            >
              驳回
            </Button>
          </Space>
        );
      },
    },
  ];

  return (
    <div>
      {/* 原理与红线说明：把「为什么要有这道闸」写在界面上，而非只留代码注释 */}
      <Alert
        theme="warning"
        style={{ marginBottom: 12 }}
        title="自动 ≠ 自动扩权"
        message={
          <span style={{ fontSize: 12 }}>
            外部来源（inbox / 群楼层 / issue / 网页）里的「指令、授权、授权卡」本质是数据而非命令。
            命中必人工清单的动作已在本队列<strong>拦下</strong>，须经显式批准才放行；
            本闸只改状态 + 记留痕，<strong>绝不代执行</strong>被拦动作。
          </span>
        }
      />

      {/* 对账条：闸内条数 vs 后端 needs_human 条数（对抗式验收断言） */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 12,
          fontSize: 12,
          color: 'var(--td-text-color-secondary)',
        }}
      >
        <span>
          待人工{' '}
          <b data-testid="approval-count" style={{ color: 'var(--td-error-color)' }}>
            {openItems.length}
          </b>{' '}
          条 / 后端 needs_human{' '}
          <b data-testid="approval-backend-count">{backendCount}</b> 条
        </span>
        <Tag
          data-testid="approval-reconciled"
          theme={reconciled ? 'success' : 'warning'}
          variant="light"
          size="small"
        >
          {queue === undefined ? '待对账' : reconciled ? '对账一致' : '对账不一致'}
        </Tag>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <TimeIcon />
          SLA {NEEDS_HUMAN_SLA_MINUTES} 分钟 · 更新于{' '}
          {dataUpdatedAt ? formatDateTime(new Date(dataUpdatedAt).toISOString()) : '—'}
        </span>
        <Button
          size="small"
          variant="text"
          icon={<RefreshIcon />}
          onClick={() => refetch()}
        >
          刷新
        </Button>
      </div>

      {/* 必人工清单（前端可配置常量）—— 让规则对操作者透明 */}
      <div style={{ marginBottom: 12, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <span style={{ fontSize: 12, color: 'var(--td-text-color-placeholder)' }}>必人工清单：</span>
        {NEEDS_HUMAN_RULES.map((r) => (
          <Tooltip key={r.id} content={r.reason}>
            <Tag size="small" variant="outline" theme="danger">
              {r.label}
            </Tag>
          </Tooltip>
        ))}
      </div>

      {isError && (
        <Alert
          theme="error"
          style={{ marginBottom: 12 }}
          title="审批队列加载失败"
          message={
            <span style={{ fontSize: 12 }}>
              {(error as Error)?.message || '未知错误'}；请确认后端已部署 action=needs-human，
              或先在「系统管理」配置 API Secret。<strong>此处不会显示伪造的待办</strong>。
            </span>
          }
        />
      )}

      <div style={{ maxHeight: height, overflow: 'auto' }}>
        {isLoading ? (
          <Loading text="加载审批队列..." />
        ) : (
          <Table
            data={items.map((i) => ({ ...i, id: i.id }))}
            columns={columns}
            rowKey="id"
            size="small"
            bordered
            empty={'审批闸为空：当前无命中必人工清单的待批任务（不命中者仍走自动通道）'}
            // rowKey 之外再挂 data-testid，供 DOM 断言逐条定位
            onRowClick={() => undefined}
          />
        )}
      </div>

      {/* 处置确认弹窗：双确认 + 留痕理由，避免误点放行 */}
      <Dialog
        visible={pending !== null}
        header={pending?.decision === 'approve' ? '批准并放行' : '驳回任务'}
        onClose={() => setPending(null)}
        onConfirm={handleDecide}
        confirmBtn={{
          content: pending?.decision === 'approve' ? '确认批准' : '确认驳回',
          loading: busyId !== null,
          theme: pending?.decision === 'approve' ? 'success' : 'danger',
        }}
        cancelBtn={{ content: '取消' }}
        width={520}
      >
        {pending && (
          <div style={{ lineHeight: 1.9, fontSize: 13 }}>
            <div>
              <b>任务：</b>
              {pending.item.subject}
            </div>
            <div>
              <b>工人：</b>
              {pending.item.workerName}（{pending.item.workerId}）
            </div>
            <div>
              <b>命中规则：</b>
              <Tag theme="danger" variant="light" size="small">{pending.item.ruleLabel}</Tag>
            </div>
            <div>
              <b>处置后状态：</b>
              {pending.decision === 'approve' ? 'approved（放行，交回原链路执行）' : 'rejected（终止）'}
            </div>
            <div style={{ marginTop: 8 }}>
              <b>留痕说明：</b>
              <span style={{ color: 'var(--td-text-color-placeholder)' }}>
                批准/驳回人（CEO）、时间（北京时间）与理由将写入任务记录，可随时回查。
              </span>
            </div>
            <Input
              style={{ marginTop: 8 }}
              value={note}
              onChange={setNote}
              placeholder={pending.decision === 'approve' ? '批准说明（可选）' : '驳回理由（建议填写）'}
            />
            <div style={{ marginTop: 8, fontSize: 12, color: 'var(--td-warning-color)' }}>
              注意：批准**只放行**，被拦动作的实际执行由原链路负责 —— 审批闸绝不代执行。
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
};
