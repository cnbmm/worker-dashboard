// ============================================================
// 组件: StatCard — 统计指标卡片
// 用途: 看板顶部的 KPI 统计展示
// ============================================================

import React from 'react';
import { Card, Tooltip } from 'tdesign-react';
import { ArrowUpIcon, ArrowDownIcon } from 'tdesign-icons-react';

interface StatCardProps {
  title: string;
  value: string | number;
  icon?: React.ReactNode;
  trend?: { direction: 'up' | 'down'; value: string };
  description?: string;
  color?: string;
  onClick?: () => void;
}

export const StatCard: React.FC<StatCardProps> = ({ title, value, icon, trend, description, color, onClick }) => {
  return (
    <Card
      bordered
      hoverShadow
      size="small"
      onClick={onClick}
      style={{ cursor: onClick ? 'pointer' : 'default' }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <div>
          <div style={{ fontSize: 13, color: 'var(--td-text-color-secondary)', marginBottom: 4 }}>
            {title}
          </div>
          <div style={{ fontSize: 28, fontWeight: 700, color: color || 'var(--td-text-color-primary)' }}>
            {value}
          </div>
          {trend && (
            <div
              style={{
                fontSize: 12,
                color: trend.direction === 'up' ? 'var(--td-success-color)' : 'var(--td-error-color)',
                display: 'flex',
                alignItems: 'center',
                gap: 2,
                marginTop: 4,
              }}
            >
              {trend.direction === 'up' ? <ArrowUpIcon size="12px" /> : <ArrowDownIcon size="12px" />}
              {trend.value}
            </div>
          )}
        </div>
        {icon && (
          <Tooltip content={description}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 8,
                background: 'var(--td-brand-color-light)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--td-brand-color)',
              }}
            >
              {icon}
            </div>
          </Tooltip>
        )}
      </div>
    </Card>
  );
};
