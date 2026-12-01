// ============================================================
// Worker Dashboard v5 — 布局组件: Header
// 用途: 顶部导航栏（面包屑、智能调度入口、主题切换、通知、用户）
// F1: 「智能」按钮 → SmartPanel 智能调度抽屉
// F4: 「验证身份」→ LoginDialog 登录/注册弹窗
// P-06: 移动端汉堡按钮唤起导航抽屉，触控目标 ≥44px
// ============================================================

import React from 'react';
import { Space, Button, Badge, Dropdown, Tooltip, type DropdownOption } from 'tdesign-react';
import {
  MenuFoldIcon,
  MenuUnfoldIcon,
  SunnyIcon,
  MoonIcon,
  NotificationIcon,
  UserIcon,
  SettingIcon,
  MenuIcon,
  RobotIcon,
} from 'tdesign-icons-react';
import { useNavigate } from 'react-router-dom';
import { useAppStore } from '@stores/app-store';
import { useTheme } from '@hooks/use-theme';
import { SmartPanel } from '@components/business/smart-panel';
import { LoginDialog } from '@components/business/login-dialog';

interface HeaderProps {
  /** P-06: 移动端形态（汉堡按钮 + 收紧留白） */
  isMobile?: boolean;
  /** P-06: 移动端汉堡按钮回调（唤起导航抽屉） */
  onMenuClick?: () => void;
}

export const Header: React.FC<HeaderProps> = ({ isMobile = false, onMenuClick }) => {
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const unreadCount = useAppStore((s) => s.unreadCount);
  const visitor = useAppStore((s) => s.visitor);
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  // F1: 智能调度抽屉
  const [smartOpen, setSmartOpen] = React.useState(false);
  // F4: 登录弹窗
  const [loginOpen, setLoginOpen] = React.useState(false);

  const handleUserMenu = (item: DropdownOption) => {
    const value = item.value as string | undefined;
    if (value === 'verify') setLoginOpen(true);
    if (value === 'settings') navigate('/admin');
  };

  const btnSize = isMobile ? 'large' : 'medium';

  return (
    <div
      style={{
        height: 56,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: isMobile ? '0 8px' : '0 24px',
        background: 'var(--td-bg-color-container)',
        borderBottom: '1px solid var(--td-border-level-1-color)',
      }}
    >
      <Space align="center">
        {isMobile ? (
          // P-06: 移动端 —— 汉堡按钮唤起导航抽屉
          <Button
            variant="text"
            shape="square"
            size={btnSize}
            icon={<MenuIcon />}
            onClick={onMenuClick}
            aria-label="打开导航菜单"
          />
        ) : (
          <Button
            variant="text"
            shape="square"
            icon={sidebarCollapsed ? <MenuUnfoldIcon /> : <MenuFoldIcon />}
            onClick={toggleSidebar}
          />
        )}
        <span style={{ fontSize: isMobile ? 15 : 16, fontWeight: 600, whiteSpace: 'nowrap' }}>
          {isMobile ? 'Worker Dashboard' : 'OpenClaw 工人集群看板'}
        </span>
      </Space>

      <Space align="center" size={isMobile ? 'small' : 'medium'}>
        {/* F1: 智能调度中心入口（移动端隐藏，功能入口在聊天页/各页保留） */}
        {!isMobile && (
          <Tooltip content="智能调度中心 · 派活 / 编排 / 自愈 / 负载">
            <Button variant="text" shape="square" onClick={() => setSmartOpen(true)}>
              <RobotIcon aria-label="智能调度" style={{ fontSize: 18 }} />
            </Button>
          </Tooltip>
        )}

        {/* 通知 */}
        <Badge count={unreadCount} offset={[-2, 2]}>
          <Button variant="text" shape="square" size={btnSize} icon={<NotificationIcon />} />
        </Badge>

        {/* 主题切换 */}
        <Tooltip content={theme === 'light' ? '切换暗色模式' : '切换亮色模式'}>
          <Button
            variant="text"
            shape="square"
            size={btnSize}
            icon={theme === 'light' ? <MoonIcon /> : <SunnyIcon />}
            onClick={toggleTheme}
          />
        </Tooltip>

        {/* 用户信息 */}
        <Dropdown
          options={[
            { content: visitor ? `${visitor.nickname || '访客'}（${visitor.trustLevel || 'L0'}）` : '匿名访客', disabled: true },
            { content: visitor?.verified ? '身份信息' : '验证身份', value: 'verify' },
            { content: '系统设置', value: 'settings', icon: <SettingIcon /> },
          ]}
          onClick={handleUserMenu}
        >
          <Button variant="text" size={btnSize} icon={<UserIcon />}>
            {visitor?.nickname || '访客'}
          </Button>
        </Dropdown>
      </Space>

      {/* F1: 智能调度抽屉 */}
      <SmartPanel visible={smartOpen} onClose={() => setSmartOpen(false)} />
      {/* F4: 登录/注册弹窗 */}
      <LoginDialog visible={loginOpen} onClose={() => setLoginOpen(false)} />
    </div>
  );
};
