// ============================================================
// Worker Dashboard v5 — 业务组件: AlertPanel
// 用途: 告警监控面板
// ============================================================

import React from 'react';
import { Card, Loading, Empty, Space, Tag, Tabs } from 'tdesign-react';
import { useQuery } from '@tanstack/react-query';
import { alertApi } from '@services/api';
import { AlertItem } from '@components/ui/alert-item';
import type { Alert } from '@types/index';

const { TabPanel } = Tabs;

export const AlertPanel: React.FC = () => {
  const [tab, setTab] = React.useState('active');

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['alerts'],
    queryFn: () => alertApi.healScan(),
    refetchInterval: 30000,
  });

  const alerts: Alert[] = (data?.data?.issues as Alert[]) || [];

  const activeAlerts = alerts.filter((a) => !a.acknowledged);
  const resolvedAlerts = alerts.filter((a) => a.acknowledged);

  const renderList = (items: Alert[]) => {
    if (items.length === 0) return <Empty description="暂无告警" size="small" />;
    return items.map((alert) => (
      <AlertItem key={alert.id} alert={alert} onFeedback={refetch} />
    ));
  };

  return (
    <Card title="告警监控" bordered>
      <Tabs value={tab} onChange={(v) => setTab(v as string)}>
        <TabPanel value="active" label={`活跃 (${activeAlerts.length})`}>
          <div style={{ maxHeight: '60vh', overflow: 'auto' }}>
            {isLoading ? <Loading text="加载中..." /> : renderList(activeAlerts)}
          </div>
        </TabPanel>
        <TabPanel value="resolved" label={`已处理 (${resolvedAlerts.length})`}>
          <div style={{ maxHeight: '60vh', overflow: 'auto' }}>
            {isLoading ? <Loading text="加载中..." /> : renderList(resolvedAlerts)}
          </div>
        </TabPanel>
      </Tabs>
    </Card>
  );
};
