// ============================================================
// Worker Dashboard v5 — 页面: 系统管理
// ============================================================

import React from 'react';
import { Card, Tabs, Form, Input, Button, MessagePlugin, Tag } from 'tdesign-react';
import { IntelligencePolicyPanel } from '@components/business/intelligence-policy';
import { AutomationRulesPanel } from '@components/business/automation-rules';
import { AutoMergePanel } from '@components/business/auto-merge-panel';
import { WorkModeDesk } from '@components/business/work-mode-desk';
import {
  DEFAULT_API_BASE,
  DEFAULT_ORCHESTRATOR_BASE,
  migrateLegacySettings,
  useSettingsStore,
} from '@stores/settings-store';

const { TabPanel } = Tabs;
const { FormItem } = Form;

export const AdminPage: React.FC = () => {
  const apiSecret = useSettingsStore((s) => s.apiSecret);
  const cnbToken = useSettingsStore((s) => s.cnbToken);
  const apiBase = useSettingsStore((s) => s.apiBase);
  const orchestratorBase = useSettingsStore((s) => s.orchestratorBase);
  const setApiSecret = useSettingsStore((s) => s.setApiSecret);
  const setCnbToken = useSettingsStore((s) => s.setCnbToken);
  const setApiBase = useSettingsStore((s) => s.setApiBase);
  const setOrchestratorBase = useSettingsStore((s) => s.setOrchestratorBase);
  const saveSettings = useSettingsStore((s) => s.saveSettings);

  const [editingSecret, setEditingSecret] = React.useState(false);
  const [draftSecret, setDraftSecret] = React.useState('');
  // F1(v2): 选配只读凭证草稿态（对齐 apiSecret 的「先编辑后保存」模式）
  const [editingToken, setEditingToken] = React.useState(false);
  const [draftToken, setDraftToken] = React.useState('');

  React.useEffect(() => {
    migrateLegacySettings();
  }, []);

  React.useEffect(() => {
    if (!apiBase) setApiBase(DEFAULT_API_BASE);
    if (!orchestratorBase) setOrchestratorBase(DEFAULT_ORCHESTRATOR_BASE);
  }, [apiBase, orchestratorBase, setApiBase, setOrchestratorBase]);

  const handleSave = () => {
    // A5: 空草稿不得覆盖已存密钥——否则管理员身份被静默清空
    if (editingSecret && !draftSecret.trim()) {
      MessagePlugin.warning('新密钥为空，已保留原密钥；如需清除请直接说明');
      setEditingSecret(false);
      setDraftSecret('');
      return;
    }
    saveSettings({
      apiSecret: editingSecret ? draftSecret : apiSecret,
      cnbToken: editingToken ? draftToken : cnbToken,
      apiBase,
      orchestratorBase,
    });
    if (editingSecret) {
      setEditingSecret(false);
      setDraftSecret('');
    }
    if (editingToken) {
      setEditingToken(false);
      setDraftToken('');
    }
    MessagePlugin.success('设置已保存，刷新后仍会保留');
  };

  return (
    <div>
      <h2 style={{ margin: '0 0 16px 0', fontSize: 20 }}>系统管理</h2>

      <Tabs defaultValue="settings">
        <TabPanel value="settings" label="系统设置">
          <Card bordered style={{ marginTop: 16 }}>
            <Form labelWidth={120}>
              <FormItem
                label="API Secret"
                help="用于认证写操作（send/dispatch/report 等），保存在本浏览器中"
              >
                {apiSecret && !editingSecret ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <Tag theme="success" variant="light">已配置</Tag>
                    <span style={{ color: 'var(--td-text-color-secondary)' }}>
                      密钥已保存，刷新后无需重新填写
                    </span>
                    <Button variant="text" theme="primary" onClick={() => setEditingSecret(true)}>
                      修改
                    </Button>
                  </div>
                ) : (
                  <Input
                    type="password"
                    value={editingSecret ? draftSecret : apiSecret}
                    onChange={editingSecret ? setDraftSecret : setApiSecret}
                    placeholder="输入 API Secret"
                    style={{ width: 400 }}
                  />
                )}
              </FormItem>
              <FormItem
                label="CNB Token"
                help="F1(v2) 选配只读凭证：读取 Issue 楼评论区（该接口需凭证，无凭证 401）。本地保存，仅走 Authorization 请求头，不落 URL"
              >
                {cnbToken && !editingToken ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <Tag theme="success" variant="light">已配置</Tag>
                    <span style={{ color: 'var(--td-text-color-secondary)' }}>
                      令牌已保存，刷新后无需重新填写
                    </span>
                    <Button variant="text" theme="primary" onClick={() => setEditingToken(true)}>
                      修改
                    </Button>
                  </div>
                ) : (
                  <Input
                    type="password"
                    value={editingToken ? draftToken : cnbToken}
                    onChange={editingToken ? setDraftToken : setCnbToken}
                    placeholder="输入 CNB Token（只读）"
                    style={{ width: 400 }}
                  />
                )}
              </FormItem>
              <FormItem label="API 地址" help="worker-dashboard 云函数地址">
                <Input
                  value={apiBase}
                  onChange={setApiBase}
                  placeholder={DEFAULT_API_BASE}
                  style={{ width: 400 }}
                />
              </FormItem>
              <FormItem label="Orchestrator" help="头脑风暴 / 编排引擎地址（CloudRun 云托管）">
                <Input
                  value={orchestratorBase}
                  onChange={setOrchestratorBase}
                  placeholder={DEFAULT_ORCHESTRATOR_BASE}
                  style={{ width: 400 }}
                />
              </FormItem>
              <FormItem label=" ">
                <Button theme="primary" onClick={handleSave}>保存设置</Button>
              </FormItem>
            </Form>
          </Card>
        </TabPanel>

        <TabPanel value="intelligence" label="智能化策略">
          <div style={{ marginTop: 16 }}>
            <IntelligencePolicyPanel />
          </div>
        </TabPanel>

        <TabPanel value="automation" label="自动化规则">
          <div style={{ marginTop: 16 }}>
            <AutomationRulesPanel />
          </div>
        </TabPanel>

        <TabPanel value="auto-merge" label="自动合并 PR">
          <div style={{ marginTop: 16 }}>
            <AutoMergePanel />
          </div>
        </TabPanel>

        <TabPanel value="work-mode" label="替我上班">
          <WorkModeDesk />
        </TabPanel>

        <TabPanel value="about" label="关于">
          <Card bordered style={{ marginTop: 16 }}>
            <div style={{ lineHeight: 2 }}>
              <p><strong>Worker Dashboard v5.0.0</strong></p>
              <p>OpenClaw 多 Agent 协作系统前端看板</p>
              <p>技术栈: React 18 + TypeScript + TDesign + Zustand + TanStack Query</p>
              <p>构建工具: Vite 6</p>
              <hr />
              <p style={{ color: 'var(--td-text-color-secondary)' }}>
                Made by the OpenClaw worker cluster
              </p>
            </div>
          </Card>
        </TabPanel>
      </Tabs>
    </div>
  );
};
