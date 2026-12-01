// ============================================================
// Worker Dashboard v5 — 业务组件: OrchestrateDialog
// 用途: 领导 Agent — 自然语言指令拆解并自动创建工作流
// ============================================================

import React from 'react';
import {
  Dialog,
  Form,
  Textarea,
  Button,
  Space,
  MessagePlugin,
  Loading,
  Tag,
  Table,
} from 'tdesign-react';
import { orchestratorApi, type OrchestratorPlan } from '@services/orchestrator';

const { FormItem } = Form;

interface OrchestrateDialogProps {
  visible: boolean;
  onClose: () => void;
  onSuccess?: (workflowId?: string) => void;
  defaultInstruction?: string;
}

export const OrchestrateDialog: React.FC<OrchestrateDialogProps> = ({
  visible,
  onClose,
  onSuccess,
  defaultInstruction = '',
}) => {
  const [form] = Form.useForm();
  const [plan, setPlan] = React.useState<OrchestratorPlan | null>(null);
  const [previewing, setPreviewing] = React.useState(false);
  const [executing, setExecuting] = React.useState(false);

  React.useEffect(() => {
    if (visible && defaultInstruction) {
      form.setFieldsValue({ instruction: defaultInstruction });
    }
  }, [visible, defaultInstruction, form]);

  const handlePreview = async () => {
    try {
      const valid = await form.validate(['instruction']);
      if (!valid) return;

      setPreviewing(true);
      setPlan(null);
      const values = form.getFieldsValue(true);
      const res = await orchestratorApi.decompose(values.instruction, values.context);
      setPlan(res.plan);
      MessagePlugin.success(`已拆解为 ${res.plan.steps.length} 个步骤`);
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '拆解失败');
    } finally {
      setPreviewing(false);
    }
  };

  const handleExecute = async () => {
    try {
      const valid = await form.validate(['instruction']);
      if (!valid) return;

      setExecuting(true);
      const values = form.getFieldsValue(true);
      const res = await orchestratorApi.orchestrate({
        instruction: values.instruction,
        context: values.context,
        autoStart: true,
        broadcast: true,
        plan: plan || undefined,
      });

      MessagePlugin.success(res.message || '编排完成');
      form.reset();
      setPlan(null);
      onClose();
      onSuccess?.(res.workflowId);
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '编排失败');
    } finally {
      setExecuting(false);
    }
  };

  const stepColumns = [
    {
      colKey: 'index',
      title: '#',
      width: 50,
      cell: ({ rowIndex }: { rowIndex: number }) => rowIndex + 1,
    },
    { colKey: 'task', title: '任务', ellipsis: true },
    {
      colKey: 'worker',
      title: '工人',
      width: 120,
      cell: ({ row }: { row: OrchestratorPlan['steps'][0] }) =>
        row.worker ? <Tag size="small">{row.worker}</Tag> : <Tag size="small" variant="light">自动</Tag>,
    },
  ];

  return (
    <Dialog
      visible={visible}
      header="领导 Agent · 智能编排"
      onClose={onClose}
      width={720}
      footer={
        <Space>
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button variant="outline" loading={previewing} onClick={handlePreview}>
            预览拆解
          </Button>
          <Button theme="primary" loading={executing} onClick={handleExecute}>
            确认并执行
          </Button>
        </Space>
      }
    >
      <Form form={form} labelWidth={80} colon>
        <FormItem
          label="总裁指令"
          name="instruction"
          rules={[{ required: true, message: '请输入指令' }]}
        >
          <Textarea
            placeholder="用自然语言描述你要完成的目标，例如：「把群聊发送功能补全，写测试，部署到 EdgeOne」"
            autosize={{ minRows: 3, maxRows: 8 }}
          />
        </FormItem>

        <FormItem label="补充背景" name="context">
          <Textarea
            placeholder="可选：项目背景、约束、优先级等"
            autosize={{ minRows: 2, maxRows: 4 }}
          />
        </FormItem>
      </Form>

      {previewing && (
        <div style={{ textAlign: 'center', padding: 24 }}>
          <Loading text="领导 Agent 正在拆解任务…" />
        </div>
      )}

      {plan && !previewing && (
        <div style={{ marginTop: 16 }}>
          <div style={{ marginBottom: 8 }}>
            <strong>{plan.name}</strong>
            <span style={{ marginLeft: 8, color: 'var(--td-text-color-secondary)', fontSize: 13 }}>
              {plan.summary}
            </span>
          </div>
          <Table
            data={plan.steps}
            columns={stepColumns}
            rowKey="task"
            size="small"
            stripe
            maxHeight={240}
          />
        </div>
      )}
    </Dialog>
  );
};
