// ============================================================
// Worker Dashboard v5 — 布局组件: AppLayout
// 用途: 全局页面布局（侧边栏 + 顶栏 + 内容区）
// P-06: 移动端（<768px）侧栏改为 Drawer 抽屉 + 汉堡按钮触发，
//       内容区收紧留白；高度 100dvh 优先（global.css 回退 100vh）
// ============================================================

import React from 'react';
import { Layout, Drawer } from 'tdesign-react';
import { Sidebar } from './sidebar';
import { Header } from './header';
import { useAppStore } from '@stores/app-store';
import { useIsMobile } from '@hooks/use-mobile';

const { Content, Aside } = Layout;

interface AppLayoutProps {
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({ children }) => {
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const isMobile = useIsMobile();
  const [drawerOpen, setDrawerOpen] = React.useState(false);

  return (
    <Layout style={{ height: 'var(--wd-app-height, 100vh)', overflow: 'hidden' }}>
      {isMobile ? (
        <Drawer
          visible={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          header="Worker Dashboard"
          placement="left"
          size="264px"
          footer={false}
        >
          <Sidebar collapsed={false} onNavigate={() => setDrawerOpen(false)} />
        </Drawer>
      ) : (
        <Aside width={sidebarCollapsed ? '64px' : '220px'} style={{ transition: 'width 0.2s' }}>
          <Sidebar />
        </Aside>
      )}
      <Layout>
        <Header
          isMobile={isMobile}
          onMenuClick={isMobile ? () => setDrawerOpen(true) : undefined}
        />
        <Content
          style={{
            overflow: 'auto',
            padding: isMobile ? '12px' : '16px 24px',
            background: 'var(--td-bg-color-page)',
          }}
        >
          {children}
        </Content>
      </Layout>
    </Layout>
  );
};
