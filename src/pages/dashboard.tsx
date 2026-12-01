// ============================================================
// Worker Dashboard v5 — 页面: 看板总览
// ============================================================

import React from 'react';
import { Row, Col, Card, Space, Button } from 'tdesign-react';
import {
  UserIcon,
  TaskIcon,
  ChatIcon,
  NotificationIcon,
  AddIcon,
  RobotIcon,
} from 'tdesign-icons-react';
import { StatCard } from '@components/ui/stat-card';
import { WorkerCard } from '@components/ui/worker-card';
import { DispatchDialog } from '@components/business/dispatch-dialog';
import { OrchestrateDialog } from '@components/business/orchestrate-dialog';
import { useDashboardData } from '@hooks/use-dashboard-data';

export const DashboardPage: React.FC = () => {
  const { dashboard, isLoading } = useDashboardData();
  const [dispatchVisible, setDispatchVisible] = React.useState(false);
  const [orchestrateVisible, setOrchestrateVisible] = React.useState(false);

  const stats = dashboard?.stats;

  return (
    <div>
      {/* 标题行 */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 16,
        }}
      >
        <h2 style={{ margin: 0, fontSize: 20 }}>看板总览</h2>
        <Space>
          <Button theme="primary" variant="outline" icon={<RobotIcon />} onClick={() => setOrchestrateVisible(true)}>
            智能编排
          </Button>
          <Button theme="primary" icon={<AddIcon />} onClick={() => setDispatchVisible(true)}>
            派活
          </Button>
        </Space>
      </div>

      {/* 统计卡片 */}
      <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
        <Col xs={6} sm={4} md={3} lg={2}>
          <StatCard
            title="在线工人"
            value={stats?.onlineWorkers ?? '-'}
            icon={<UserIcon />}
            color="var(--td-success-color)"
          />
        </Col>
        <Col xs={6} sm={4} md={3} lg={2}>
          <StatCard
            title="总任务"
            value={stats?.totalTasks ?? '-'}
            icon={<TaskIcon />}
          />
        </Col>
        <Col xs={6} sm={4} md={3} lg={2}>
          <StatCard
            title="待办"
            value={stats?.pendingTasks ?? '-'}
            icon={<TaskIcon />}
            color="var(--td-warning-color)"
          />
        </Col>
        <Col xs={6} sm={4} md={3} lg={2}>
          <StatCard
            title="进行中"
            value={stats?.processingTasks ?? '-'}
            icon={<TaskIcon />}
            color="var(--td-brand-color)"
          />
        </Col>
        <Col xs={6} sm={4} md={3} lg={2}>
          <StatCard
            title="活跃告警"
            value={stats?.alertsActive ?? '-'}
            icon={<NotificationIcon />}
            color="var(--td-error-color)"
          />
        </Col>
        <Col xs={6} sm={4} md={3} lg={2}>
          <StatCard
            title="消息"
            value={stats?.totalMessages ?? '-'}
            icon={<ChatIcon />}
          />
        </Col>
      </Row>

      {/* 工人状态 */}
      <Card title="工人状态" bordered style={{ marginBottom: 16 }}>
        <Row gutter={[12, 12]}>
          {dashboard?.workers?.map((worker) => (
            <Col key={worker.id} xs={12} sm={6} md={4} lg={3} xl={2}>
              <WorkerCard worker={worker} />
            </Col>
          ))}
        </Row>
        {(!dashboard?.workers || dashboard.workers.length === 0) && !isLoading && (
          <div style={{ textAlign: 'center', padding: 40, color: 'var(--td-text-color-placeholder)' }}>
            暂无工人数据
          </div>
        )}
      </Card>

      <OrchestrateDialog
        visible={orchestrateVisible}
        onClose={() => setOrchestrateVisible(false)}
        onSuccess={() => setOrchestrateVisible(false)}
      />

      {/* 派活弹窗 */}
      <DispatchDialog
        visible={dispatchVisible}
        onClose={() => setDispatchVisible(false)}
        onSuccess={() => setDispatchVisible(false)}
      />
    </div>
  );
};
