// ============================================================
// Worker Dashboard v5 — 布局组件: Sidebar
// 用途: 侧边导航栏（桌面 Aside / P-06 移动端 Drawer 共用）
// ============================================================

import React from 'react';
import { Menu } from 'tdesign-react';
import {
  DashboardIcon,
  ChatIcon,
  TaskIcon,
  UserIcon,
  SettingIcon,
  ViewListIcon,
  NotificationIcon,
  Ai1Icon,
} from 'tdesign-icons-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAppStore } from '@stores/app-store';
import { ChangelogDialog } from '@components/business/changelog-dialog';

const { MenuItem, SubMenu } = Menu;

const NAV_ITEMS = [
  { path: '/', label: '看板总览', icon: <DashboardIcon /> },
  { path: '/chat', label: '群聊消息', icon: <ChatIcon /> },
  { path: '/tasks', label: '任务看板', icon: <TaskIcon /> },
  { path: '/workflows', label: '工作流', icon: <ViewListIcon /> },
  { path: '/workers', label: '三省六部', icon: <UserIcon /> },
  { path: '/brainstorm', label: '头脑风暴', icon: <Ai1Icon /> },
  { path: '/alerts', label: '告警监控', icon: <NotificationIcon /> },
  { path: '/admin', label: '系统管理', icon: <SettingIcon /> },
];

interface SidebarProps {
  /** P-06: 抽屉模式下强制展开并使用（缺省时跟随全局折叠态） */
  collapsed?: boolean;
  /** P-06: 抽屉模式下导航后收起抽屉 */
  onNavigate?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ collapsed: collapsedProp, onNavigate }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const globalCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const sidebarCollapsed = collapsedProp ?? globalCollapsed;
  const version = useAppStore((s) => s.version);
  // F3: 版本记录弹窗
  const [changelogOpen, setChangelogOpen] = React.useState(false);

  const activePath = '/' + (location.pathname.split('/')[1] || '');

  const handleNavigate = (path: string) => {
    navigate(path);
    onNavigate?.();
  };

  return (
    <div
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--td-bg-color-container)',
        borderRight: '1px solid var(--td-border-level-1-color)',
      }}
    >
      {/* Logo */}
      <div
        style={{
          height: 56,
          display: 'flex',
          alignItems: 'center',
          justifyContent: sidebarCollapsed ? 'center' : 'flex-start',
          padding: sidebarCollapsed ? 0 : '0 16px',
          borderBottom: '1px solid var(--td-border-level-1-color)',
          fontWeight: 700,
          fontSize: sidebarCollapsed ? 14 : 16,
          color: 'var(--td-brand-color)',
          cursor: 'pointer',
        }}
        onClick={() => handleNavigate('/')}
      >
        {sidebarCollapsed ? 'WD' : 'Worker Dashboard'}
      </div>

      {/* 导航菜单 */}
      <Menu
        value={activePath}
        collapsed={sidebarCollapsed}
        style={{ flex: 1, border: 'none' }}
        onChange={(value) => handleNavigate(value as string)}
      >
        {NAV_ITEMS.map((item) => (
          <MenuItem key={item.path} value={item.path} icon={item.icon}>
            {item.label}
          </MenuItem>
        ))}
      </Menu>

      {/* 底部版本号（F3: 点击查看版本记录） */}
      {!sidebarCollapsed && (
        <div
          style={{
            padding: '8px 16px',
            fontSize: 11,
            color: 'var(--td-text-color-placeholder)',
            borderTop: '1px solid var(--td-border-level-1-color)',
            textAlign: 'center',
            cursor: 'pointer',
            userSelect: 'none',
          }}
          title="点击查看版本记录"
          onClick={() => setChangelogOpen(true)}
        >
          v{version}
        </div>
      )}

      {/* F3: 版本记录弹窗 */}
      <ChangelogDialog visible={changelogOpen} onClose={() => setChangelogOpen(false)} />
    </div>
  );
};
