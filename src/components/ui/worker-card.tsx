// ============================================================
// 组件: WorkerCard — 工人信息卡片
// 用途: 看板中展示单个工人的详细信息
// ============================================================

import React from 'react';
import { Card, Tag, Space, Tooltip, Progress } from 'tdesign-react';
import { UserIcon, MailIcon } from 'tdesign-icons-react';
import { StatusBadge } from './status-badge';
import type { Worker } from '@types/index';
import { useAppStore } from '@stores/app-store';
import { formatDateTime, formatRelativeTime } from '@utils/format';

interface WorkerCardProps {
  worker: Worker;
  onClick?: (worker: Worker) => void;
  compact?: boolean;
}

export const WorkerCard: React.FC<WorkerCardProps> = ({ worker, onClick, compact = false }) => {
  const onlineStatus = useAppStore((s) => s.onlineStatus[worker.id]);
  const isOnline = onlineStatus?.online ?? worker.status === 'online';
  const lastSeen = onlineStatus?.lastSeen;

  const workload = worker.maxConcurrency
    ? Math.round(((worker.activeTasks || 0) / worker.maxConcurrency) * 100)
    : 0;

  if (compact) {
    return (
      <div
        className="worker-card-compact"
        onClick={() => onClick?.(worker)}
        style={{ cursor: onClick ? 'pointer' : 'default', padding: '8px 12px' }}
      >
        <Space align="center" size="small">
          <StatusBadge status={isOnline ? 'online' : 'offline'} />
          <span style={{ fontWeight: 500 }}>{worker.name}</span>
          <Tag size="small" variant="outline">{worker.role}</Tag>
          {worker.skills?.slice(0, 2).map((s) => (
            <Tag key={s} size="small" variant="light" theme="primary">{s}</Tag>
          ))}
        </Space>
      </div>
    );
  }

  return (
    <Card
      bordered
      hoverShadow
      onClick={() => onClick?.(worker)}
      style={{ cursor: onClick ? 'pointer' : 'default' }}
      title={
        <Space align="center">
          <StatusBadge status={isOnline ? 'online' : 'offline'} />
          <span>{worker.name}</span>
          <Tag variant="outline">{worker.role}</Tag>
        </Space>
      }
      actions={
        <Tooltip content={lastSeen ? `最后活跃: ${formatDateTime(lastSeen)}` : '未知'}>
          <span style={{ fontSize: 12, color: 'var(--td-text-color-placeholder)' }}>
            {lastSeen ? formatRelativeTime(lastSeen) : '-'}
          </span>
        </Tooltip>
      }
    >
      <Space direction="vertical" size="small" style={{ width: '100%' }}>
        <div style={{ fontSize: 13, color: 'var(--td-text-color-secondary)' }}>{worker.desc}</div>
        <Space size="small">
          <Tag variant="light" theme="primary">{worker.platform}</Tag>
          {worker.skills?.map((skill) => (
            <Tag key={skill} size="small" variant="light">{skill}</Tag>
          ))}
        </Space>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
          <span>任务: {worker.activeTasks || 0}/{worker.maxConcurrency || '-'}</span>
          <span>待办: {worker.pendingTasks || 0}</span>
          <span>收件: {worker.inboxCount || 0}</span>
        </div>
        {worker.maxConcurrency && workload > 0 && (
          <Progress percentage={workload} size="small" theme={workload > 80 ? 'danger' : workload > 50 ? 'warning' : 'success'} />
        )}
      </Space>
    </Card>
  );
};
