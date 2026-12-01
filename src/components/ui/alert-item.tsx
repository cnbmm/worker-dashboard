// ============================================================
// 组件: AlertItem — 告警条目
// 用途: 告警列表中展示单条告警信息
// ============================================================

import React from 'react';
import { Button, Space, Tag, Tooltip, MessagePlugin } from 'tdesign-react';
import { CheckIcon, CloseIcon } from 'tdesign-icons-react';
import type { Alert } from '@types/index';
import { alertApi } from '@services/api';
import { formatDateTime, formatTime } from '@utils/format';

interface AlertItemProps {
  alert: Alert;
  onFeedback?: () => void;
}

const SEVERITY_CONFIG = {
  critical: { theme: 'danger' as const, label: '严重' },
  warning: { theme: 'warning' as const, label: '警告' },
  info: { theme: 'primary' as const, label: '信息' },
};

export const AlertItem: React.FC<AlertItemProps> = ({ alert: alertData, onFeedback }) => {
  const handleFeedback = async (type: 'ack' | 'dismiss') => {
    try {
      await alertApi.feedback({ alertId: alertData.id, type });
      onFeedback?.();
    } catch (e) {
      // A1 同族：写操作失败必须可见（告警反馈→后端）
      console.error('告警反馈失败:', e);
      MessagePlugin.error('告警反馈失败，请重试');
    }
  };

  const severity = SEVERITY_CONFIG[alertData.severity] || SEVERITY_CONFIG.info;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '8px 12px',
        borderBottom: '1px solid var(--td-border-level-1-color)',
        opacity: alertData.acknowledged ? 0.6 : 1,
      }}
    >
      <Space align="center" size="small">
        <Tag theme={severity.theme} variant="light" size="small">{severity.label}</Tag>
        <span style={{ fontSize: 13 }}>{alertData.message}</span>
        <Tooltip content={formatDateTime(alertData.timestamp)}>
          <span style={{ fontSize: 11, color: 'var(--td-text-color-placeholder)' }}>
            {formatTime(alertData.timestamp)}
          </span>
        </Tooltip>
      </Space>

      {!alertData.acknowledged && (
        <Space size="small">
          <Button
            size="small"
            variant="text"
            theme="success"
            icon={<CheckIcon />}
            onClick={() => handleFeedback('ack')}
          >
            确认
          </Button>
          <Button
            size="small"
            variant="text"
            theme="default"
            icon={<CloseIcon />}
            onClick={() => handleFeedback('dismiss')}
          >
            忽略
          </Button>
        </Space>
      )}
    </div>
  );
};
