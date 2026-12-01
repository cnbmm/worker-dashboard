// ============================================================
// Worker Dashboard v5 — 页面: 告警监控 + 审批闸
// 说明: 「健康告警」标签为告警列表；「审批闸」标签为分级自治审批闸
//       （F-G1 / needs_human 审批队列，来自 main）。
//       页下半为自动化治理面板（Issue 自动收口）——收口属「治理动作」，
//       与告警同属运维面，故合页而非新增路由
//       （避免导航膨胀，也便于「看告警 → 顺手处理待收口 Issue」）。
//      「缺口巡检」标签为 G1 运维信号巡检（Issue #25）——只读识别带权失配/
//       推送被拒/构建失败/容器死亡四类签名并给可复核锚点，**不代持权补发**。
// ============================================================

import React from 'react';
import { Tabs, Badge } from 'tdesign-react';
import { useQuery } from '@tanstack/react-query';
import { AlertPanel } from '@components/business/alert-panel';
import { ApprovalGatePanel } from '@components/business/approval-gate-panel';
import { IssueClosePanel } from '@components/business/issue-close-panel';
import { OpsSignalPanel } from '@components/business/ops-signal-panel';
import { approvalApi } from '@services/approval-queue';

const { TabPanel } = Tabs;

export const AlertsPage: React.FC = () => {
  const [tab, setTab] = React.useState('alerts');

  // 待人工条数上脸到标签徽标：闸里有待办就不该被淹没在标签页里
  const { data } = useQuery({
    queryKey: ['approval-queue'],
    queryFn: () => approvalApi.getQueue({ limit: 100 }),
    refetchInterval: 30000,
    refetchIntervalInBackground: false,
  });
  const pendingCount = (data?.items || []).filter((i) => !i.outcome).length;

  return (
    <div>
      <h2 style={{ margin: '0 0 16px 0', fontSize: 20 }}>告警监控</h2>
      <Tabs value={tab} onChange={(v) => setTab(v as string)}>
        <TabPanel value="alerts" label="健康告警">
          <AlertPanel />
        </TabPanel>
        <TabPanel
          value="approval"
          label={
            <span>
              审批闸
              {pendingCount > 0 && (
                <Badge count={pendingCount} style={{ marginLeft: 6 }} />
              )}
            </span>
          }
        >
          <ApprovalGatePanel />
        </TabPanel>
        <TabPanel value="ops-signal" label="缺口巡检">
          <OpsSignalPanel />
        </TabPanel>
      </Tabs>
      <div style={{ marginTop: 16 }}>
        <IssueClosePanel />
      </div>
    </div>
  );
};
