// ============================================================
// Worker Dashboard v5 — 页面: 群聊消息
// F1(v2): 新增「Issue 楼」标签 —— 镜像真源（Issue #8 评论区）
// 群聊值守：看消息 · 整理 · 出回复/派活草案（Issue #9 / PR #10）
//           v5.x 起收进页头弹窗入口，不占群聊正文空间
// ============================================================

import React from 'react';
import { Button, Dialog, Space, Tabs } from 'tdesign-react';
import { BrowseIcon, RobotIcon } from 'tdesign-icons-react';
import { ChatPanel } from '@components/business/chat-panel';
import { ChatGuardPanel } from '@components/business/chat-guard-panel';
import { IssueMirror } from '@components/business/issue-mirror';
import { OrchestrateDialog } from '@components/business/orchestrate-dialog';

const { TabPanel } = Tabs;

export const ChatPage: React.FC = () => {
  const [orchestrateVisible, setOrchestrateVisible] = React.useState(false);
  const [guardVisible, setGuardVisible] = React.useState(false);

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
        <h2 style={{ margin: 0, fontSize: 20 }}>群聊消息</h2>
        {/* 图标规范: UI 统一 TDesign 线性图标，禁用 emoji（tools/scan-emoji.mjs 为零容忍回归门） */}
        <Space>
          <Button theme="default" variant="outline" icon={<BrowseIcon />} onClick={() => setGuardVisible(true)}>
            群聊值守
          </Button>
          <Button theme="primary" variant="outline" icon={<RobotIcon />} onClick={() => setOrchestrateVisible(true)}>
            智能编排
          </Button>
        </Space>
      </div>
      {/* 群聊值守：收进页头弹窗，不再占据群聊正文空间。
          首次打开才挂载（lazy 默认）；关闭后不卸载（destroyOnClose 默认 false），
          开过值守再关窗，后台轮询与草案累积照常进行，重开即见。 */}
      <Dialog
        visible={guardVisible}
        header="群聊值守 · 看消息 / 整理 / 出草案"
        onClose={() => setGuardVisible(false)}
        footer={false}
        width={720}
      >
        <ChatGuardPanel />
      </Dialog>
      <Tabs defaultValue="chat">
        <TabPanel value="chat" label="看板群聊">
          <div style={{ marginTop: 16 }}>
            <ChatPanel />
          </div>
        </TabPanel>
        <TabPanel value="issue" label="Issue 楼">
          {/* F1(v2): 真源镜像（Issue #8 评论区），非第二真源 */}
          <IssueMirror />
        </TabPanel>
      </Tabs>
      <OrchestrateDialog
        visible={orchestrateVisible}
        onClose={() => setOrchestrateVisible(false)}
      />
    </div>
  );
};
