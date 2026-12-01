// ============================================================
// 组件: StatusBadge — 状态徽章
// 用途: 统一展示工人在线/离线、任务状态等
// ============================================================

import React from 'react';
import { Tag } from 'tdesign-react';
import type { WorkerStatus, TaskStatus } from '@types/index';

/** 词条表（工人 / 任务 / 工作流三套词汇）。
 *  Issue #30 断点 3：工作流五态此前一个都没配，列表状态列全部显示英文原文
 *  （draft/active/paused/completed/failed），与全站中文口径相悖。
 *
 *  实现注记（实测踩坑）：三套词汇各自成表后再合并——`done`/`completed` 若
 *  直接写进同一个对象字面量会触发 TS1117「对象字面量重复属性名」，
 *  合并后同名以工作流侧词条覆盖（两者语义与中文词条一致，无行为差异）。 */
type BadgeTheme = 'success' | 'warning' | 'danger' | 'default' | 'primary';
type StatusConfig = { theme: BadgeTheme; label: string };

const WORKER_STATUS_CONFIG: Record<string, StatusConfig> = {
  online: { theme: 'success', label: '在线' },
  offline: { theme: 'default', label: '离线' },
  busy: { theme: 'warning', label: '忙碌' },
  idle: { theme: 'default', label: '空闲' },
};

const TASK_STATUS_CONFIG: Record<string, StatusConfig> = {
  pending: { theme: 'warning', label: '待办' },
  processing: { theme: 'primary', label: '进行中' },
  done: { theme: 'success', label: '已完成' },
  completed: { theme: 'success', label: '已完成' },
  failed: { theme: 'danger', label: '失败' },
};

const WORKFLOW_STATUS_CONFIG: Record<string, StatusConfig> = {
  draft: { theme: 'default', label: '草稿' },
  active: { theme: 'primary', label: '进行中' },
  paused: { theme: 'warning', label: '已暂停' },
  completed: { theme: 'success', label: '已完成' },
  failed: { theme: 'danger', label: '失败' },
};

const STATUS_CONFIG: Record<string, StatusConfig> = {
  ...WORKER_STATUS_CONFIG,
  ...TASK_STATUS_CONFIG,
  ...WORKFLOW_STATUS_CONFIG,
};

export const KNOWN_STATUS_KEYS = Object.keys(STATUS_CONFIG);

interface StatusBadgeProps {
  status: WorkerStatus | TaskStatus | string;
  size?: 'small' | 'medium';
  customLabel?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, size = 'small', customLabel }) => {
  const config = STATUS_CONFIG[status];
  if (!config) {
    // Issue #30 六节第 2 条（词汇漂移防线）：未登记词 console.warn 留痕 +
    // 徽章保留原文，不静默吞（静默吞 = 下次新增状态词又白屏/英文裸奔且无人知晓）。
    console.warn(`[status-badge] 未登记的状态词「${status}」——已在徽章保留原文，请补 STATUS_CONFIG 词条`);
  }
  const effective = config || { theme: 'default' as const, label: status };
  return (
    <Tag
      theme={effective.theme}
      size={size}
      variant="light"
      style={{ textTransform: 'capitalize' }}
    >
      {customLabel || effective.label}
    </Tag>
  );
};
