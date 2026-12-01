// ============================================================
// Worker Dashboard v5 — 业务组件: WorkflowPanel
// 用途: 工作流列表和 CRUD 收口（Issue #30）
//
// 操作列白名单（Issue #30 §3.1-4，未知态保守处理）：
//   draft      → 启动 / 编辑 / 删除
//   active     → 推进 / 编辑（仅后备步骤，契约 §2）/ 删除（明确拒绝文案）
//   paused     → 编辑 / 删除
//   completed  → 删除（终态，禁启动——Issue #30 断点 2 误重启）
//   failed     → 编辑 / 删除
//   未知原始态 → 只读：除删除外不给任何写入口（不假装懂它，防词汇漂移复发）
// ============================================================

import React from 'react';
import { Card, Table, Tag, Button, Space, Loading, Empty, Dialog, Progress, MessagePlugin, Popconfirm } from 'tdesign-react';
import { PlayCircleIcon, ChevronRightIcon, AddIcon, EditIcon, DeleteIcon } from 'tdesign-icons-react';
import { useQuery } from '@tanstack/react-query';
import { workflowApi, isUnknownActionError } from '@services/api';
import { StatusBadge } from '@components/ui/status-badge';
import { WorkflowCreateDialog } from '@components/business/workflow-create-dialog';
import { formatDate } from '@utils/format';
import type { Workflow } from '@types/index';

/** 可启动的状态：仅 draft（Issue #30 断点 2——done 曾错映 draft 导致误重启）。
 *  导出供验收脚本断言：completed 必须不在该表内。 */
export const STARTABLE_STATUSES: readonly Workflow['status'][] = ['draft'];
/** 可推进的状态：仅 active */
export const ADVANCEABLE_STATUSES: readonly Workflow['status'][] = ['active'];
/** 可删除的状态：running(active) 除外，其余状态可删（契约 §2） */
export const DELETABLE_STATUSES: readonly Workflow['status'][] = ['draft', 'paused', 'completed', 'failed'];

export const WorkflowPanel: React.FC = () => {
  const [detailVisible, setDetailVisible] = React.useState(false);
  const [createVisible, setCreateVisible] = React.useState(false);
  const [selectedWorkflow, setSelectedWorkflow] = React.useState<Workflow | null>(null);
  /** 编辑态工作流（null = 创建态）——同一弹窗增改两用 */
  const [editingWorkflow, setEditingWorkflow] = React.useState<Workflow | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['workflows'],
    queryFn: () => workflowApi.list({ limit: 50 }),
    refetchInterval: 20000,
  });

  const workflows: Workflow[] = (data?.data as Workflow[]) || [];

  const columns = [
    { colKey: 'name', title: '工作流名称', width: 200, cell: ({ row }: { row: Workflow }) => row.name },
    {
      colKey: 'status',
      title: '状态',
      width: 100,
      cell: ({ row }: { row: Workflow }) => <StatusBadge status={row.status} />,
    },
    {
      colKey: 'progress',
      title: '进度',
      width: 150,
      cell: ({ row }: { row: Workflow }) => {
        const completed = row.steps.filter((s) => s.status === 'done').length;
        const pct = row.steps.length > 0 ? Math.round((completed / row.steps.length) * 100) : 0;
        return <Progress percentage={pct} size="small" />;
      },
    },
    {
      colKey: 'currentStep',
      title: '当前步骤',
      width: 80,
      cell: ({ row }: { row: Workflow }) => `${row.currentStep + 1}/${row.steps.length}`,
    },
    { colKey: 'createdBy', title: '创建者', width: 100 },
    {
      colKey: 'createdAt',
      title: '创建时间',
      width: 140,
      cell: ({ row }: { row: Workflow }) => formatDate(row.createdAt),
    },
    {
      colKey: 'actions',
      title: '操作',
      width: 220,
      cell: ({ row }: { row: Workflow }) => (
        <Space size="small" breakLine>
          {STARTABLE_STATUSES.includes(row.status) && !row.rawStatus && (
            <Button size="small" theme="primary" icon={<PlayCircleIcon />} onClick={() => handleStart(row)}>
              启动
            </Button>
          )}
          {ADVANCEABLE_STATUSES.includes(row.status) && !row.rawStatus && (
            <Button size="small" variant="outline" icon={<ChevronRightIcon />} onClick={() => handleAdvance(row)}>
              推进
            </Button>
          )}
          <Button size="small" variant="text" icon={<EditIcon />} onClick={() => handleEdit(row)}>
            编辑
          </Button>
          {DELETABLE_STATUSES.includes(row.status) && !row.rawStatus ? (
            <Popconfirm
              content="删除后不可恢复；已派发的任务不会被撤销，仍可在任务看板回看。"
              onConfirm={() => handleDelete(row)}
              confirmBtn={{ content: '确认删除', theme: 'danger' }}
            >
              <Button size="small" variant="text" theme="danger" icon={<DeleteIcon />} loading={deletingId === row.id}>
                删除
              </Button>
            </Popconfirm>
          ) : (
            <Button
              size="small"
              variant="text"
              theme="danger"
              icon={<DeleteIcon />}
              onClick={() =>
                MessagePlugin.warning('进行中的工作流不能删除，请先等它跑到终态（完成或失败）再删除')
              }
            >
              删除
            </Button>
          )}
        </Space>
      ),
    },
  ];

  const handleStart = async (wf: Workflow) => {
    try {
      const res = await workflowApi.start({ workflowId: wf.id });
      if (!res.success) throw new Error(res.error || '启动失败');
      MessagePlugin.success('工作流已启动');
      refetch();
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '启动工作流失败');
    }
  };

  const handleEdit = (wf: Workflow) => {
    setEditingWorkflow(wf);
    setCreateVisible(true);
  };

  const handleCreateClick = () => {
    setEditingWorkflow(null);
    setCreateVisible(true);
  };

  const handleDelete = async (wf: Workflow) => {
    setDeletingId(wf.id);
    try {
      const res = await workflowApi.remove({ workflowId: wf.id });
      if (!res.success) {
        // 诚实降级（Issue #30 §3.1-5）：后端未注册 action 时明确说「未生效」，零假成功
        if (isUnknownActionError(res.error)) {
          throw new Error(
            '后端云函数未升级：workflow-delete 尚未注册，本次删除未生效（契约见 docs/spec/workflow-crud-contract.md）',
          );
        }
        throw new Error(res.error || '删除工作流失败');
      }
      MessagePlugin.success('工作流已删除');
      refetch();
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '删除工作流失败');
    } finally {
      setDeletingId(null);
    }
  };

  const handleAdvance = async (wf: Workflow) => {
    try {
      const res = await workflowApi.advance({ workflowId: wf.id });
      if (!res.success) throw new Error(res.error || '推进失败');
      MessagePlugin.success('工作流已推进');
      refetch();
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '推进工作流失败');
    }
  };

  if (isLoading) return <Loading text="加载工作流..." />;

  return (
    <Card
      title="工作流列表"
      bordered
      actions={
        <Button theme="primary" icon={<AddIcon />} onClick={handleCreateClick}>
          创建工作流
        </Button>
      }
    >
      {workflows.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '32px 0' }}>
          <Empty description="暂无工作流" />
          <Button theme="primary" icon={<AddIcon />} onClick={handleCreateClick} style={{ marginTop: 16 }}>
            创建第一个工作流
          </Button>
        </div>
      ) : (
        <Table
          data={workflows}
          columns={columns}
          rowKey="id"
          hover
          stripe
          size="small"
          onRowClick={({ row }) => {
            setSelectedWorkflow(row as Workflow);
            setDetailVisible(true);
          }}
        />
      )}

      <WorkflowCreateDialog
        visible={createVisible}
        editing={editingWorkflow}
        onClose={() => {
          setCreateVisible(false);
          setEditingWorkflow(null);
        }}
        onSuccess={() => refetch()}
      />

      <Dialog
        visible={detailVisible}
        header={selectedWorkflow?.name}
        onClose={() => setDetailVisible(false)}
        width={600}
        footer={null}
      >
        {selectedWorkflow && (
          <div>
            {/* Issue #30 断点 4 + casebook #1：后端实体无 description 字段，
                无数据源的字段整行不渲染（不留空白假字段） */}
            {selectedWorkflow.description ? (
              <div style={{ marginBottom: 16, color: 'var(--td-text-color-secondary)' }}>
                {selectedWorkflow.description}
              </div>
            ) : null}
            {selectedWorkflow.steps.map((step, i) => (
              <div
                key={i}
                style={{
                  display: 'flex',
                  gap: 12,
                  padding: '8px 0',
                  borderBottom: '1px solid var(--td-border-level-1-color)',
                }}
              >
                <StatusBadge status={step.status} size="small" />
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 500 }}>{step.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--td-text-color-secondary)' }}>{step.description}</div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4, flexWrap: 'wrap' }}>
                    {step.assignedTo && (
                      <Tag size="small" variant="light" theme="primary">
                        工人 {step.assignedTo}
                      </Tag>
                    )}
                    {/* 真实锚点：taskId 是后端权威字段（删除工作流后任务仍存活，
                        靠它回看已派发任务，契约 §2「不撤单」） */}
                    {step.taskId ? (
                      <Tag size="small" variant="outline">
                        任务 {step.taskId}
                      </Tag>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Dialog>
    </Card>
  );
};
