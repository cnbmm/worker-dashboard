// ============================================================
// Worker Dashboard v5 — 页面: 工作流管理
// ============================================================

import React from 'react';
import { WorkflowPanel } from '@components/business/workflow-panel';

export const WorkflowsPage: React.FC = () => {
  return (
    <div>
      <h2 style={{ margin: '0 0 16px 0', fontSize: 20 }}>工作流管理</h2>
      <WorkflowPanel />
    </div>
  );
};
