// ============================================================
// Worker Dashboard v5 — 路由配置
// ============================================================

import React, { Suspense, lazy } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { AppLayout } from '@components/layout/app-layout';
import { Loading } from 'tdesign-react';

// 懒加载页面
const DashboardPage = lazy(() => import('@pages/dashboard').then((m) => ({ default: m.DashboardPage })));
const ChatPage = lazy(() => import('@pages/chat').then((m) => ({ default: m.ChatPage })));
const TasksPage = lazy(() => import('@pages/tasks').then((m) => ({ default: m.TasksPage })));
const WorkflowsPage = lazy(() => import('@pages/workflows').then((m) => ({ default: m.WorkflowsPage })));
const WorkersPage = lazy(() => import('@pages/workers').then((m) => ({ default: m.WorkersPage })));
const AlertsPage = lazy(() => import('@pages/alerts').then((m) => ({ default: m.AlertsPage })));
const BrainstormPage = lazy(() => import('@pages/brainstorm').then((m) => ({ default: m.BrainstormPage })));
const AdminPage = lazy(() => import('@pages/admin').then((m) => ({ default: m.AdminPage })));

const PageLoading = () => (
  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '50vh' }}>
    <Loading text="加载页面..." />
  </div>
);

const withLayout = (Page: React.LazyExoticComponent<React.FC>) => (
  <AppLayout>
    <Suspense fallback={<PageLoading />}>
      <Page />
    </Suspense>
  </AppLayout>
);

const router = createBrowserRouter([
  {
    path: '/',
    element: withLayout(DashboardPage),
  },
  {
    path: '/chat',
    element: withLayout(ChatPage),
  },
  {
    path: '/tasks',
    element: withLayout(TasksPage),
  },
  {
    path: '/workflows',
    element: withLayout(WorkflowsPage),
  },
  {
    path: '/workers',
    element: withLayout(WorkersPage),
  },
  {
    path: '/alerts',
    element: withLayout(AlertsPage),
  },
  {
    path: '/brainstorm',
    element: withLayout(BrainstormPage),
  },
  {
    path: '/admin',
    element: withLayout(AdminPage),
  },
]);

export const AppRouter: React.FC = () => {
  return <RouterProvider router={router} />;
};
