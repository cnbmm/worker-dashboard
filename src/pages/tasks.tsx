// ============================================================
// Worker Dashboard v5 — 页面: 任务看板
// ============================================================

import React from 'react';
import { Button, Space } from 'tdesign-react';
import { AddIcon, RefreshIcon } from 'tdesign-icons-react';
import { TaskBoard } from '@components/business/task-board';
import { DispatchDialog } from '@components/business/dispatch-dialog';
import { useQueryClient } from '@tanstack/react-query';

export const TasksPage: React.FC = () => {
  const [dispatchVisible, setDispatchVisible] = React.useState(false);
  const queryClient = useQueryClient();

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 16,
        }}
      >
        <h2 style={{ margin: 0, fontSize: 20 }}>任务看板</h2>
        <Space>
          <Button
            variant="outline"
            icon={<RefreshIcon />}
            onClick={() => queryClient.invalidateQueries({ queryKey: ['task-board'] })}
          >
            刷新
          </Button>
          <Button theme="primary" icon={<AddIcon />} onClick={() => setDispatchVisible(true)}>
            派活
          </Button>
        </Space>
      </div>

      <TaskBoard />

      <DispatchDialog
        visible={dispatchVisible}
        onClose={() => setDispatchVisible(false)}
        onSuccess={() => {
          setDispatchVisible(false);
          queryClient.invalidateQueries({ queryKey: ['task-board'] });
        }}
      />
    </div>
  );
};
