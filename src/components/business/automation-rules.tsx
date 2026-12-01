// ============================================================
// Worker Dashboard v5 — 业务组件: AutomationRules
// 用途: 自动化规则引擎（规则表格 + 新建/编辑弹窗 + 执行日志）
// ============================================================

import React from 'react';
import {
  Card,
  Table,
  Tag,
  Button,
  Space,
  Dialog,
  Form,
  Input,
  Textarea,
  Select,
  InputNumber,
  Switch,
  MessagePlugin,
  Empty,
  Popconfirm,
} from 'tdesign-react';
import { AddIcon, EditIcon, DeleteIcon, RefreshIcon } from 'tdesign-icons-react';
import {
  useAutomationStore,
  AUTONOMY_LEVEL_OPTIONS,
  RULE_TRIGGER_OPTIONS,
  RULE_ACTION_OPTIONS,
} from '@stores/automation-store';
import { automationApi } from '@services/automation-api';
import type { AutomationRule, AutonomyLevel, RuleTrigger, RuleAction } from '@types/index';

const { FormItem } = Form;

// 自治等级 → 标签映射（颜色语义由 Tag theme 承担，不叠 emoji）
const LEVEL_TAG: Record<AutonomyLevel, { theme: 'success' | 'warning' | 'danger'; label: string }> = {
  green: { theme: 'success', label: '低风险' },
  yellow: { theme: 'warning', label: '中风险' },
  red: { theme: 'danger', label: '高风险' },
};

const TRIGGER_LABEL: Record<RuleTrigger, string> = Object.fromEntries(
  RULE_TRIGGER_OPTIONS.map((o) => [o.value, o.label]),
) as Record<RuleTrigger, string>;

const ACTION_LABEL: Record<RuleAction, string> = Object.fromEntries(
  RULE_ACTION_OPTIONS.map((o) => [o.value, o.label]),
) as Record<RuleAction, string>;

interface RuleFormData {
  name: string;
  description: string;
  trigger: RuleTrigger;
  action: RuleAction;
  conditions: string;
  autonomyLevel: AutonomyLevel;
  cooldownSeconds: number;
  enabled: boolean;
}

export const AutomationRulesPanel: React.FC = () => {
  const rules = useAutomationStore((s) => s.rules);
  const logs = useAutomationStore((s) => s.logs);
  const addRule = useAutomationStore((s) => s.addRule);
  const updateRule = useAutomationStore((s) => s.updateRule);
  const deleteRule = useAutomationStore((s) => s.deleteRule);
  const toggleRule = useAutomationStore((s) => s.toggleRule);
  const clearLogs = useAutomationStore((s) => s.clearLogs);
  const setFromRemote = useAutomationStore((s) => s.setFromRemote);

  const [dialogVisible, setDialogVisible] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [form] = Form.useForm();

  const loadRemote = React.useCallback(async () => {
    setLoading(true);
    try {
      const [cfg, logRes] = await Promise.all([
        automationApi.getConfig(),
        automationApi.getLogs(50),
      ]);
      setFromRemote({
        policy: cfg.policy,
        rules: cfg.rules,
        logs: logRes.logs,
      });
    } catch (e: unknown) {
      MessagePlugin.warning(e instanceof Error ? e.message : '加载规则失败，使用本地缓存');
    } finally {
      setLoading(false);
    }
  }, [setFromRemote]);

  React.useEffect(() => {
    loadRemote();
  }, [loadRemote]);

  const openCreate = () => {
    setEditingId(null);
    setDialogVisible(true);
    // 下一帧再设值，确保表单已挂载
    setTimeout(() => {
      form.reset();
      form.setFieldsValue({
        name: '',
        description: '',
        trigger: 'alert',
        action: 'notify',
        conditions: '',
        autonomyLevel: 'green',
        cooldownSeconds: 300,
        enabled: true,
      });
    }, 0);
  };

  const openEdit = (rule: AutomationRule) => {
    setEditingId(rule.id);
    setDialogVisible(true);
    setTimeout(() => {
      form.reset();
      form.setFieldsValue({
        name: rule.name,
        description: rule.description,
        trigger: rule.trigger,
        action: rule.action,
        conditions: rule.conditions,
        autonomyLevel: rule.autonomyLevel,
        cooldownSeconds: rule.cooldownSeconds,
        enabled: rule.status === 'enabled',
      });
    }, 0);
  };

  const handleSubmit = async () => {
    try {
      const valid = await form.validate();
      if (!valid) return;
      const v = form.getFieldsValue(true) as RuleFormData;

      if (editingId) {
        const updated: AutomationRule = {
          ...rules.find((r) => r.id === editingId)!,
          name: v.name,
          description: v.description,
          trigger: v.trigger,
          action: v.action,
          conditions: v.conditions,
          autonomyLevel: v.autonomyLevel,
          cooldownSeconds: Number(v.cooldownSeconds) || 0,
          status: v.enabled ? 'enabled' : 'disabled',
        };
        const res = await automationApi.upsertRule(updated);
        setFromRemote({ rules: res.rules });
        MessagePlugin.success('规则已更新并同步到服务端');
      } else {
        const newRule: AutomationRule = {
          id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: v.name,
          description: v.description,
          trigger: v.trigger,
          action: v.action,
          conditions: v.conditions,
          autonomyLevel: v.autonomyLevel,
          cooldownSeconds: Number(v.cooldownSeconds) || 0,
          status: v.enabled ? 'enabled' : 'disabled',
          triggerCount: 0,
          createdAt: new Date().toISOString(),
        };
        const res = await automationApi.upsertRule(newRule);
        setFromRemote({ rules: res.rules });
        MessagePlugin.success('规则已创建并同步到服务端');
      }
      setDialogVisible(false);
    } catch (e: any) {
      MessagePlugin.error(e.message || '保存失败');
    }
  };

  const handleDelete = async (rule: AutomationRule) => {
    try {
      await automationApi.deleteRule(rule.id);
      deleteRule(rule.id);
      MessagePlugin.success(`已删除规则「${rule.name}」`);
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '删除失败');
    }
  };

  const handleToggle = async (rule: AutomationRule) => {
    const nextStatus = rule.status === 'enabled' ? 'disabled' : 'enabled';
    try {
      await automationApi.upsertRule({ ...rule, status: nextStatus });
      toggleRule(rule.id);
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '更新状态失败');
    }
  };

  const handleRunTick = async () => {
    setLoading(true);
    try {
      const res = await automationApi.tick();
      MessagePlugin.success(`规则引擎执行完成：${res.executed} 条动作 / ${res.events} 个事件`);
      await loadRemote();
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '执行失败');
    } finally {
      setLoading(false);
    }
  };

  const columns = [
    { colKey: 'name', title: '规则名称', width: 180, cell: ({ row }: { row: AutomationRule }) => (
      <div>
        <div style={{ fontWeight: 500 }}>{row.name}</div>
        <div style={{ fontSize: 12, color: 'var(--td-text-color-secondary)' }}>{row.description}</div>
      </div>
    ) },
    { colKey: 'trigger', title: '触发条件', width: 120, cell: ({ row }: { row: AutomationRule }) => (
      <Tag theme="primary" variant="light">{TRIGGER_LABEL[row.trigger]}</Tag>
    ) },
    { colKey: 'action', title: '执行动作', width: 120, cell: ({ row }: { row: AutomationRule }) => (
      <Tag theme="default" variant="outline">{ACTION_LABEL[row.action]}</Tag>
    ) },
    { colKey: 'autonomyLevel', title: '自治等级', width: 110, cell: ({ row }: { row: AutomationRule }) => {
      const t = LEVEL_TAG[row.autonomyLevel];
      return <Tag theme={t.theme} variant="light">{t.label}</Tag>;
    } },
    { colKey: 'conditions', title: '条件', ellipsis: true, cell: ({ row }: { row: AutomationRule }) => (
      <span style={{ fontSize: 12, color: 'var(--td-text-color-secondary)' }}>{row.conditions}</span>
    ) },
    { colKey: 'triggerCount', title: '触发次数', width: 90, align: 'center' as const },
    { colKey: 'status', title: '状态', width: 90, cell: ({ row }: { row: AutomationRule }) => (
      <Switch
        value={row.status === 'enabled'}
        onChange={() => handleToggle(row)}
        size="small"
      />
    ) },
    { colKey: 'actions', title: '操作', width: 120, cell: ({ row }: { row: AutomationRule }) => (
      <Space size="small">
        <Button
          size="small"
          variant="text"
          theme="primary"
          icon={<EditIcon />}
          onClick={() => openEdit(row)}
        />
        <Popconfirm content="确认删除该规则？" onConfirm={() => handleDelete(row)}>
          <Button size="small" variant="text" theme="danger" icon={<DeleteIcon />} />
        </Popconfirm>
      </Space>
    ) },
  ];

  const logColumns = [
    { colKey: 'triggeredAt', title: '时间', width: 160, cell: ({ row }: { row: typeof logs[0] }) =>
      new Date(row.triggeredAt).toLocaleString() },
    { colKey: 'ruleName', title: '规则', width: 160 },
    { colKey: 'action', title: '动作', width: 120, cell: ({ row }: { row: typeof logs[0] }) =>
      ACTION_LABEL[row.action] },
    { colKey: 'result', title: '结果', width: 90, cell: ({ row }: { row: typeof logs[0] }) => {
      const themeMap = { success: 'success', failed: 'danger', skipped: 'warning' } as const;
      const labelMap = { success: '成功', failed: '失败', skipped: '跳过' } as const;
      return <Tag theme={themeMap[row.result]} variant="light">{labelMap[row.result]}</Tag>;
    } },
    { colKey: 'detail', title: '详情', ellipsis: true },
  ];

  return (
    <div>
      <Card
        title="自动化规则引擎"
        bordered
        style={{ marginBottom: 16 }}
        actions={
          <Space>
            <Button icon={<RefreshIcon />} variant="outline" loading={loading} onClick={loadRemote}>
              刷新
            </Button>
            <Button variant="outline" loading={loading} onClick={handleRunTick}>
              立即执行
            </Button>
            <Button theme="primary" icon={<AddIcon />} onClick={openCreate}>
              新建规则
            </Button>
          </Space>
        }
      >
        <Table
          data={rules}
          columns={columns}
          rowKey="id"
          hover
          stripe
          size="small"
          empty={<Empty description="暂无自动化规则，点击「新建规则」创建" />}
        />
      </Card>

      {/* 执行日志 */}
      <Card
        title="执行日志"
        bordered
        actions={
          logs.length > 0 ? (
            <Popconfirm content="确认清空全部日志？" onConfirm={() => { clearLogs(); MessagePlugin.success('日志已清空'); }}>
              <Button variant="text" theme="danger" size="small">清空日志</Button>
            </Popconfirm>
          ) : undefined
        }
      >
        <Table
          data={logs.slice(0, 50)}
          columns={logColumns}
          rowKey="id"
          size="small"
          hover
          empty={<Empty description="暂无执行记录，规则触发后将在此展示" />}
        />
      </Card>

      {/* 新建/编辑弹窗 */}
      <Dialog
        visible={dialogVisible}
        header={editingId ? '编辑规则' : '新建自动化规则'}
        onClose={() => setDialogVisible(false)}
        onConfirm={handleSubmit}
        width={560}
      >
        <Form form={form} labelWidth={100} colon>
          <FormItem label="规则名称" name="name" rules={[{ required: true, message: '请输入规则名称' }]}>
            <Input placeholder="如：告警自动自愈" />
          </FormItem>

          <FormItem label="规则描述" name="description">
            <Textarea placeholder="说明规则用途" autosize={{ minRows: 2, maxRows: 4 }} />
          </FormItem>

          <FormItem label="触发条件" name="trigger" rules={[{ required: true, message: '请选择触发条件' }]}>
            <Select options={RULE_TRIGGER_OPTIONS} />
          </FormItem>

          <FormItem label="执行动作" name="action" rules={[{ required: true, message: '请选择执行动作' }]}>
            <Select options={RULE_ACTION_OPTIONS} />
          </FormItem>

          <FormItem label="条件表达式" name="conditions" help="描述触发后需满足的具体条件">
            <Input placeholder="如：severity != critical 且 命中 green 自治项" />
          </FormItem>

          <FormItem label="自治等级" name="autonomyLevel" help="关联工人自治清单，决定动作是否需授权">
            <Select
              options={AUTONOMY_LEVEL_OPTIONS.map((o) => ({ label: o.label, value: o.value }))}
            />
          </FormItem>

          <FormItem label="冷却时间" name="cooldownSeconds" help="同一规则在此时间内不重复触发">
            <InputNumber min={0} step={60} theme="normal" suffix="秒" style={{ width: 180 }} />
          </FormItem>

          <FormItem label="启用" name="enabled">
            <Switch />
          </FormItem>
        </Form>
      </Dialog>
    </div>
  );
};
