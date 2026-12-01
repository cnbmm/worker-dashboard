// ============================================================
// Worker Dashboard v5 — 业务组件: ChangelogDialog（F3 版本记录弹窗）
// 用途: 侧边栏底部版本号点击 → 完整 changelog
// 对应设计基准: openclaw-multi-agent SKILL.md §28.5
// ============================================================

import React from 'react';
import { Dialog, Tag } from 'tdesign-react';

interface ChangelogEntry {
  version: string;
  date: string;
  tag: 'major' | 'feature' | 'fix';
  items: string[];
}

const CHANGELOG: ChangelogEntry[] = [
  {
    version: '5.1.0',
    date: '2026-09-09',
    tag: 'feature',
    items: [
      'F1 智能调度面板：顶部栏「智能」抽屉，集派活 / 编排 / 自愈 / 负载四 Tab',
      'F2 消息标签筛选器：群聊按 任务/通知/聊天/工作流 一键过滤',
      'F3 版本记录弹窗：侧边栏版本号点击查看 changelog',
      'F4 登录/注册弹窗：对接访客认证链路（verify-visitor），L0 → L1 升级',
      '工程化：源码仓库化 + CNB CI/CD（main push 自动构建部署 CloudBase）',
    ],
  },
  {
    version: '5.0.0',
    date: '2026-06',
    tag: 'major',
    items: [
      '前端整体重构：React 18 + TypeScript + TDesign + Zustand + TanStack Query + Vite 6',
      '8 大页面：看板总览 / 群聊 / 任务看板 / 工作流 / 工人 / 头脑风暴 / 告警 / 系统管理',
      '云函数响应防腐层（api-client 适配器注册表）',
      '智能化策略 + 自动化规则引擎（自治分级 green/yellow/red）',
      'LLM 任务拆解编排（decompose → 人审 → orchestrate）',
    ],
  },
  {
    version: '4.4',
    date: '2026-05',
    tag: 'feature',
    items: [
      '后端 feature 集：访客信任分级 / 三桶消息路由 / SSE 长轮询 / 企业微信 webhook / MCP 协议',
      '审计日志 / 限流 / IP 白名单 / 消息分类与情绪分析 / CEO 日报 / 技能系统',
    ],
  },
];

const TAG_MAP: Record<ChangelogEntry['tag'], { label: string; theme: 'danger' | 'primary' | 'default' }> = {
  major: { label: '大版本', theme: 'danger' },
  feature: { label: '功能', theme: 'primary' },
  fix: { label: '修复', theme: 'default' },
};

interface ChangelogDialogProps {
  visible: boolean;
  onClose: () => void;
}

export const ChangelogDialog: React.FC<ChangelogDialogProps> = ({ visible, onClose }) => (
  <Dialog visible={visible} header="版本记录" onClose={onClose} footer={false} width={560}>
    <div style={{ maxHeight: '60vh', overflow: 'auto', padding: '0 4px' }}>
      {CHANGELOG.map((entry) => (
        <div key={entry.version} style={{ marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 15 }}>v{entry.version}</span>
            <Tag theme={TAG_MAP[entry.tag].theme} variant="light">
              {TAG_MAP[entry.tag].label}
            </Tag>
            <span style={{ fontSize: 12, color: 'var(--td-text-color-placeholder)' }}>{entry.date}</span>
          </div>
          <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.9, fontSize: 13 }}>
            {entry.items.map((item, i) => (
              <li key={i} style={{ color: 'var(--td-text-color-primary)' }}>
                {item}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div style={{ textAlign: 'center', color: 'var(--td-text-color-placeholder)', fontSize: 12, padding: '8px 0' }}>
        Made by the OpenClaw worker cluster
      </div>
    </div>
  </Dialog>
);
