// ============================================================
// Worker Dashboard v5 — 业务组件: TaskBoard
// 用途: 三态任务看板（待办/进行中/已完成）
// ============================================================

import React from 'react';
import { Card, Space, Tag, Loading, Empty, MessagePlugin } from 'tdesign-react';
import { useQuery } from '@tanstack/react-query';
import { taskApi } from '@services/api';
import { TaskItem } from '@components/ui/task-item';
import { useTaskStore } from '@stores/task-store';
import type { Task, TaskStatus } from '@types/index';
import clsx from 'clsx';

const COLUMNS: { status: TaskStatus; title: string; color: string }[] = [
  { status: 'pending', title: '待办', color: 'var(--td-warning-color)' },
  { status: 'processing', title: '进行中', color: 'var(--td-brand-color)' },
  { status: 'done', title: '已完成', color: 'var(--td-success-color)' },
];

interface TaskBoardProps {
  height?: number | string;
}

export const TaskBoard: React.FC<TaskBoardProps> = ({ height = 'var(--wd-panel-height, calc(100vh - 140px))' }) => {
  const { pending, processing, done, setTaskBoard, moveTask } = useTaskStore();
  const [selectedTask, setSelectedTask] = React.useState<Task | null>(null);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['task-board'],
    queryFn: () => taskApi.getTaskBoard(),
    refetchInterval: 15000,
  });

  React.useEffect(() => {
    if (data?.data) {
      setTaskBoard(data.data);
    }
  }, [data, setTaskBoard]);

  // A1: 乐观移动后必须同步后端；失败要可见并回滚（refetch 会用服务端状态覆盖 store），
  // 禁止静默吞错——否则用户以为拖拽成功，15s 后看板又自己弹回去
  const syncStatus = async (taskId: string, from: TaskStatus, to: TaskStatus) => {
    moveTask(taskId, from, to);
    try {
      await taskApi.report({ taskId, status: to });
    } catch (err) {
      console.error('任务状态同步失败:', err);
      MessagePlugin.error('任务状态同步失败，已回滚');
      refetch();
    }
  };

  const handleDrop = (status: TaskStatus) => (e: React.DragEvent) => {
    e.preventDefault();
    try {
      const { taskId, fromStatus } = JSON.parse(e.dataTransfer.getData('text/plain')) as {
        taskId: string;
        fromStatus: TaskStatus;
      };
      if (fromStatus !== status) {
        void syncStatus(taskId, fromStatus, status);
      }
    } catch {}
  };

  const taskMap = { pending, processing, done };

  if (isLoading) return <Loading text="加载任务看板..." />;

  return (
    <div style={{ display: 'flex', gap: 16, height, overflow: 'hidden' }}>
      {COLUMNS.map((col) => (
        <div
          key={col.status}
          className={clsx('task-column', `task-column--${col.status}`)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDrop(col.status)}
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            background: 'var(--td-bg-color-container)',
            borderRadius: 8,
            border: '2px dashed transparent',
            transition: 'border-color 0.2s',
            overflow: 'hidden',
          }}
        >
          {/* 列头 */}
          <div
            style={{
              padding: '12px 16px',
              borderBottom: `2px solid ${col.color}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span style={{ fontWeight: 600, fontSize: 15 }}>{col.title}</span>
            <Tag theme="default" variant="outline" size="small">
              {taskMap[col.status].length}
            </Tag>
          </div>

          {/* 列内容 */}
          <div style={{ flex: 1, overflow: 'auto', padding: 8 }}>
            {taskMap[col.status].length === 0 ? (
              <Empty description="暂无任务" size="small" style={{ marginTop: 40 }} />
            ) : (
              taskMap[col.status].map((task) => (
                <TaskItem
                  key={task.id}
                  task={task}
                  draggable={col.status !== 'done'}
                  onClick={setSelectedTask}
                  onStatusChange={(taskId, newStatus) => {
                    void syncStatus(taskId, col.status, newStatus as TaskStatus);
                  }}
                />
              ))
            )}
          </div>
        </div>
      ))}
    </div>
  );
};
