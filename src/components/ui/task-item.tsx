// ============================================================
// 组件: TaskItem — 任务卡片
// 用途: 任务看板中的单个任务项，支持拖拽
// ============================================================

import React from 'react';
import { Card, Tag, Space, Tooltip, Button } from 'tdesign-react';
import { ChevronRightIcon, UserIcon } from 'tdesign-icons-react';
import { StatusBadge } from './status-badge';
import type { Task } from '@types/index';
import { useAppStore } from '@stores/app-store';
import { formatDateTime, formatDate } from '@utils/format';

interface TaskItemProps {
  task: Task;
  onClick?: (task: Task) => void;
  onStatusChange?: (taskId: string, newStatus: string) => void;
  draggable?: boolean;
}

export const TaskItem: React.FC<TaskItemProps> = ({ task, onClick, onStatusChange, draggable = false }) => {
  const rosterMap = useAppStore((s) => s.rosterMap);
  const assignedWorker = task.assignedTo ? rosterMap[task.assignedTo] : null;

  const handleDragStart = (e: React.DragEvent) => {
    e.dataTransfer.setData('text/plain', JSON.stringify({ taskId: task.id, fromStatus: task.status }));
    e.dataTransfer.effectAllowed = 'move';
  };

  return (
    <Card
      bordered
      hoverShadow
      size="small"
      style={{ marginBottom: 8, cursor: draggable ? 'grab' : 'pointer' }}
      onClick={() => onClick?.(task)}
      draggable={draggable}
      onDragStart={draggable ? handleDragStart : undefined}
      title={
        <Space align="center" size="small">
          <StatusBadge status={task.status} />
          <span style={{ fontSize: 14, fontWeight: 500 }}>{task.title}</span>
        </Space>
      }
      actions={
        onStatusChange && task.status !== 'done' && (
          <Button
            size="small"
            variant="text"
            icon={<ChevronRightIcon />}
            onClick={(e) => {
              e.stopPropagation();
              const next = task.status === 'pending' ? 'processing' : 'done';
              onStatusChange(task.id, next);
            }}
          >
            推进
          </Button>
        )
      }
    >
      <Space direction="vertical" size="small" style={{ width: '100%' }}>
        {task.description && (
          <div style={{ fontSize: 13, color: 'var(--td-text-color-secondary)', lineHeight: 1.5 }}>
            {task.description.length > 100 ? task.description.slice(0, 100) + '...' : task.description}
          </div>
        )}

        <Space size="small" style={{ flexWrap: 'wrap' }}>
          <Tag size="small" variant="outline">P{task.priority}</Tag>

          {assignedWorker ? (
            <Tag size="small" variant="light" theme="primary" icon={<UserIcon />}>
              {assignedWorker.name}
            </Tag>
          ) : (
            <Tag size="small" variant="light" theme="default">未分配</Tag>
          )}

          {task.skills?.map((skill) => (
            <Tag key={skill} size="small" variant="light">{skill}</Tag>
          ))}
        </Space>

        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--td-text-color-placeholder)' }}>
          {/* A3: 集群时间统一北京时间（utils/format），不再按浏览器时区 */}
          <Tooltip content={formatDateTime(task.createdAt)}>
            <span>创建: {formatDate(task.createdAt)}</span>
          </Tooltip>
          {task.dueAt && (
            <Tooltip content={`截止: ${formatDateTime(task.dueAt)}`}>
              <span style={{ color: new Date(task.dueAt).getTime() < Date.now() ? 'var(--td-error-color)' : undefined }}>
                截止: {formatDate(task.dueAt)}
              </span>
            </Tooltip>
          )}
        </div>
      </Space>
    </Card>
  );
};
