// ============================================================
// Worker Dashboard v5 — 业务组件: SmartPanel（F1 智能调度面板）
// 用途: 顶部栏「智能」按钮 → 右侧 Drawer，四大 Tab：派活 / 编排 / 自愈 / 负载
// 对应设计基准: openclaw-multi-agent SKILL.md §28.1
// ============================================================

import React from 'react';
import {
  Drawer,
  Tabs,
  Form,
  Input,
  Textarea,
  Select,
  Slider,
  Switch,
  Button,
  Space,
  Tag,
  Loading,
  Empty,
  MessagePlugin,
} from 'tdesign-react';
import { useQuery } from '@tanstack/react-query';
import { taskApi, alertApi, dashboardApi } from '@services/api';
import { orchestratorApi, type OrchestratorPlan } from '@services/orchestrator';
import { getStoredApiSecret } from '@stores/settings-store';
import { useWorkers } from '@hooks/use-workers';
import type { Alert, Worker } from '@types/index';

const { TabPanel } = Tabs;
const { FormItem } = Form;

interface SmartPanelProps {
  visible: boolean;
  onClose: () => void;
}

// ---------------- 派活 ----------------

const DispatchTab: React.FC = () => {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = React.useState(false);
  const { workers } = useWorkers();

  const workerOptions =
    workers?.map((w) => ({ label: `${w.name} (${w.role})`, value: w.id })) || [];

  const handleSubmit = async () => {
    try {
      // A4: 派活是管理员写操作，访客前置拦截
      if (!getStoredApiSecret()) {
        MessagePlugin.warning('派活需要管理员权限：请先在「系统管理 → 系统设置」配置 API Secret');
        return;
      }
      const valid = await form.validate();
      if (!valid) return;
      setSubmitting(true);
      const values = form.getFieldsValue(true);
      const res = await taskApi.dispatch({
        title: values.title,
        description: values.description || '',
        worker: values.worker || undefined,
        priority: values.priority,
      });
      if (!res.success) throw new Error(res.error || '派活失败');
      MessagePlugin.success(`任务已派发：${values.title}`);
      form.reset();
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '派活失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Form form={form} labelWidth={72} colon>
      <FormItem label="任务标题" name="title" rules={[{ required: true, message: '请输入任务标题' }]}>
        <Input placeholder="一句话描述要做的任务" />
      </FormItem>
      <FormItem label="任务描述" name="description">
        <Textarea placeholder="详细描述（支持 Markdown），留空则用标题" autosize={{ minRows: 3, maxRows: 6 }} />
      </FormItem>
      <FormItem label="指定工人" name="worker" help="留空则由智能调度按评分路由">
        <Select placeholder="智能分配" options={workerOptions} clearable filterable />
      </FormItem>
      <FormItem label="优先级" name="priority" initialData={5}>
        <Slider min={1} max={10} step={1} marks={{ 1: '低', 5: '中', 10: '高' }} />
      </FormItem>
      <FormItem label=" ">
        <Button theme="primary" loading={submitting} onClick={handleSubmit}>
          派发任务
        </Button>
      </FormItem>
    </Form>
  );
};

// ---------------- 编排 ----------------

const OrchestrateTab: React.FC = () => {
  const [instruction, setInstruction] = React.useState('');
  const [context, setContext] = React.useState('');
  const [autoStart, setAutoStart] = React.useState(true);
  const [previewing, setPreviewing] = React.useState(false);
  const [executing, setExecuting] = React.useState(false);
  const [plan, setPlan] = React.useState<OrchestratorPlan | null>(null);
  const [result, setResult] = React.useState<string>('');

  const handlePreview = async () => {
    if (!instruction.trim()) {
      MessagePlugin.warning('请输入编排指令');
      return;
    }
    setPreviewing(true);
    setPlan(null);
    setResult('');
    try {
      const res = await orchestratorApi.decompose(instruction.trim(), context || undefined);
      setPlan(res.plan);
      MessagePlugin.success(`已拆解为 ${res.plan?.steps?.length ?? 0} 个步骤`);
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '拆解失败');
    } finally {
      setPreviewing(false);
    }
  };

  const handleExecute = async () => {
    setExecuting(true);
    try {
      const res = await orchestratorApi.orchestrate({
        instruction: instruction.trim(),
        context: context || undefined,
        autoStart,
        broadcast: true,
        plan: plan || undefined,
      });
      if (res.workflowId) {
        setResult(`工作流已创建并启动：${res.workflowId}${res.message ? `（${res.message}）` : ''}`);
        MessagePlugin.success('编排执行成功');
      } else if (res.message) {
        setResult(res.message);
      } else {
        throw new Error(res.error || '编排失败');
      }
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '编排失败');
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div>
      <Textarea
        value={instruction}
        onChange={setInstruction}
        placeholder="用自然语言下达编排指令，如：先让小克收集本周告警汇总，再交给阿岚整理成周报"
        autosize={{ minRows: 3, maxRows: 6 }}
      />
      <Textarea
        value={context}
        onChange={setContext}
        placeholder="补充上下文（可选）"
        autosize={{ minRows: 2, maxRows: 4 }}
        style={{ marginTop: 8 }}
      />
      <Space direction="vertical" style={{ marginTop: 12, width: '100%' }}>
        <Space>
          <Button variant="outline" loading={previewing} onClick={handlePreview}>
            LLM 拆解预览
          </Button>
          <Button theme="primary" loading={executing} onClick={handleExecute}>
            一键编排执行{autoStart ? '（自动启动）' : ''}
          </Button>
        </Space>
        {/* A6: autoStart 此前是死状态（文案永远显示自动启动），补上真实开关 */}
        <Space align="center">
          <span style={{ fontSize: 13 }}>创建后自动启动工作流</span>
          <Switch value={autoStart} onChange={(v) => setAutoStart(Boolean(v))} />
        </Space>
      </Space>

      {plan && (
        <div
          style={{
            marginTop: 16,
            padding: 12,
            border: '1px solid var(--td-border-level-1-color)',
            borderRadius: 6,
          }}
        >
          <div style={{ fontWeight: 600, marginBottom: 8 }}>
            {plan.name || '编排计划'} <Tag theme="primary" variant="light">{plan.steps.length} 步</Tag>
          </div>
          {plan.summary && (
            <div style={{ fontSize: 12, color: 'var(--td-text-color-secondary)', marginBottom: 8 }}>
              {plan.summary}
            </div>
          )}
          {plan.steps.map((s, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, padding: '4px 0', alignItems: 'baseline' }}>
              <Tag theme="default" variant="outline" style={{ flexShrink: 0 }}>
                {i + 1}
              </Tag>
              <span style={{ fontSize: 13, flex: 1 }}>{s.task}</span>
              {s.worker && <Tag theme="success" variant="light">{s.worker}</Tag>}
            </div>
          ))}
        </div>
      )}

      {result && (
        <div style={{ marginTop: 12, fontSize: 13, color: 'var(--td-success-color)' }}>{result}</div>
      )}
    </div>
  );
};

// ---------------- 自愈 ----------------

const HealTab: React.FC = () => {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['smart-panel-heal-scan'],
    queryFn: () => alertApi.healScan(),
    refetchInterval: 60000,
  });
  const [healingId, setHealingId] = React.useState<string>('');

  const issues: Alert[] = (data?.data?.issues as Alert[]) || [];

  const handleHeal = async (alert: Alert) => {
    if (!alert.taskId) {
      MessagePlugin.warning('该告警无关联任务，请到「告警监控」页处理');
      return;
    }
    setHealingId(alert.id);
    try {
      await alertApi.heal({ taskId: alert.taskId, action: 'reassign' });
      MessagePlugin.success(`已触发自愈（改派）：${alert.title}`);
      refetch();
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '自愈失败');
    } finally {
      setHealingId('');
    }
  };

  if (isLoading) return <Loading text="健康扫描中..." />;
  if (issues.length === 0) return <Empty description="扫描完成，未发现问题" />;

  return (
    <div>
      {issues.map((a) => (
        <div
          key={a.id}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 0',
            borderBottom: '1px solid var(--td-border-level-1-color)',
          }}
        >
          <Tag
            theme={a.severity === 'critical' ? 'danger' : a.severity === 'warning' ? 'warning' : 'default'}
            variant="light"
            style={{ flexShrink: 0 }}
          >
            {a.severity === 'critical' ? '严重' : a.severity === 'warning' ? '警告' : '提示'}
          </Tag>
          <span style={{ flex: 1, fontSize: 13 }}>
            {a.title}
            {a.message ? <span style={{ color: 'var(--td-text-color-placeholder)' }}> — {a.message}</span> : null}
          </span>
          <Button size="small" variant="outline" loading={healingId === a.id} onClick={() => handleHeal(a)}>
            一键改派
          </Button>
        </div>
      ))}
    </div>
  );
};

// ---------------- 负载 ----------------

const LoadTab: React.FC = () => {
  const { data, isLoading } = useQuery({
    queryKey: ['smart-panel-load'],
    queryFn: () => dashboardApi.getLoad(),
    refetchInterval: 30000,
  });

  const workers: Worker[] = (data?.data?.workers as Worker[]) || [];

  if (isLoading) return <Loading text="加载负载..." />;
  if (workers.length === 0) return <Empty description="暂无工人数据" />;

  return (
    <div>
      {workers.map((w) => {
        const load = w.activeTasks + w.pendingTasks;
        const cap = Math.max(w.maxConcurrency || 3, 1);
        const ratio = Math.min(load / cap, 1);
        const theme = ratio >= 1 ? '#d54941' : ratio >= 0.7 ? '#e37318' : '#2ba471';
        return (
          <div key={w.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--td-border-level-1-color)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
              <span>
                {w.name}
                <span
                  style={{
                    marginLeft: 8,
                    fontSize: 11,
                    color: w.status === 'online' ? '#2ba471' : 'var(--td-text-color-placeholder)',
                  }}
                >
                  {w.status === 'online' ? '● 在线' : '○ 离线'}
                </span>
              </span>
              <span style={{ color: 'var(--td-text-color-secondary)' }}>
                {w.activeTasks} 进行 / {w.pendingTasks} 待办 / 上限 {cap}
              </span>
            </div>
            <div style={{ height: 8, background: 'var(--td-bg-color-secondarycomponent)', borderRadius: 4 }}>
              <div
                style={{
                  width: `${Math.max(ratio * 100, load > 0 ? 6 : 0)}%`,
                  height: '100%',
                  background: theme,
                  borderRadius: 4,
                  transition: 'width .3s',
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

// ---------------- 主面板 ----------------

export const SmartPanel: React.FC<SmartPanelProps> = ({ visible, onClose }) => {
  return (
    <Drawer
      visible={visible}
      header="智能调度中心"
      onClose={onClose}
      size="480px"
      footer={false}
    >
      <Tabs defaultValue="dispatch" placement="top">
        <TabPanel value="dispatch" label="派活">
          <DispatchTab />
        </TabPanel>
        <TabPanel value="orchestrate" label="编排">
          <OrchestrateTab />
        </TabPanel>
        <TabPanel value="heal" label="自愈">
          <HealTab />
        </TabPanel>
        <TabPanel value="load" label="负载">
          <LoadTab />
        </TabPanel>
      </Tabs>
    </Drawer>
  );
};
