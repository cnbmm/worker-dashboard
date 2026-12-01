// ============================================================
// Worker Dashboard v5 — 业务组件: WorkflowCreateDialog
// 用途: 创建 / 编辑工作流（多步骤任务链）—— 增改两用（Issue #30 §3.1-3）
//
// 增改两用的关键约束（Issue #30 六节第 5 条：禁双实现漂移）：
//   编辑态与创建态共用**同一条**校验路径（form.validate + 全空过滤 + ≥3 步确认勾选），
//   只在提交时分流 create / update；任何"编辑态另写一份校验"都算违规。
//
// 编辑态预填的逆向映射（后端 step 形态 → 表单形态）：
//   step.task → title/description（后端权威字段是 task，create 写它、update 读它）
//   step.worker → assignedTo → worker 选择器
// 后端无 description 字段（Issue #30 断点 4），故编辑态对 description 输入做
// 「未生效」标注，禁渲染可输入却永不落库的假字段。
// ============================================================

import React from 'react';
import { Dialog, Form, Input, Textarea, Select, Button, Space, MessagePlugin, Checkbox } from 'tdesign-react';
import { AddIcon, DeleteIcon } from 'tdesign-icons-react';
import { workflowApi, isUnknownActionError } from '@services/api';
import { useWorkers } from '@hooks/use-workers';
import type { Workflow } from '@types/index';

const { FormItem } = Form;

interface WorkflowStepForm {
  title: string;
  description: string;
  worker: string;
}

interface WorkflowCreateDialogProps {
  visible: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  /** 编辑态：传入待编辑工作流；缺省 = 创建态（同一组件两用，禁双实现） */
  editing?: Workflow | null;
}

const EMPTY_STEP: WorkflowStepForm = { title: '', description: '', worker: '' };

export const WorkflowCreateDialog: React.FC<WorkflowCreateDialogProps> = ({
  visible,
  onClose,
  onSuccess,
  editing = null,
}) => {
  const isEdit = Boolean(editing);
  /** 后端是否已认可改工作流入口（Issue #30 §3.3 双阶段判定）。
   *  - 'unknown'  ：尚未探测（后端 action 未部署的常见态）
   *  - 'confirmed'：后端成功受理过 / 未出现 Unknown action → 字段按生效渲染
   *  - 'missing'  ：实测命中 Unknown action → description 标注「未生效」 */
  const [backendState, setBackendState] = React.useState<'unknown' | 'confirmed' | 'missing'>('unknown');
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = React.useState(false);
  const [steps, setSteps] = React.useState<WorkflowStepForm[]>([{ ...EMPTY_STEP }]);
  const { workers } = useWorkers();

  // 编辑态预填：打开即回填（含 steps 逆向映射）
  React.useEffect(() => {
    if (!visible) return;
    setBackendState('unknown');
    if (editing) {
      form.setFieldsValue({
        name: editing.name,
        description: editing.description || '',
        confirmed: true,
      });
      setSteps(
        (editing.steps || []).length > 0
          ? editing.steps.map((s) => ({
              title: s.title || '',
              description: s.description || '',
              worker: s.assignedTo || '',
            }))
          : [{ ...EMPTY_STEP }],
      );
    } else {
      form.reset();
      setSteps([{ ...EMPTY_STEP }]);
    }
    // editing 身份变化（换行编辑）时同样重填
  }, [visible, editing, form]);

  const workerOptions = workers?.map((w) => ({
    label: `${w.name} (${w.id})`,
    value: w.id,
  })) || [];

  const addStep = () => setSteps((prev) => [...prev, { ...EMPTY_STEP }]);
  const removeStep = (index: number) =>
    setSteps((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
  const updateStep = (index: number, patch: Partial<WorkflowStepForm>) =>
    setSteps((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));

  const handleSubmit = async () => {
    try {
      const valid = await form.validate();
      if (!valid) return;

      const filledSteps = steps.filter((s) => s.title.trim() || s.description.trim());
      if (filledSteps.length === 0) {
        MessagePlugin.warning('请至少添加一个工作流步骤');
        return;
      }

      setSubmitting(true);
      const values = form.getFieldsValue(true);
      const needConfirm = filledSteps.length >= 3;
      const payloadSteps = filledSteps.map((s) => ({
        title: s.title,
        description: s.description || s.title,
        worker: s.worker || undefined,
      }));

      // 编辑态 ≥3 步确认勾选同门槛（复用同一读取路径，禁双实现）
      if (isEdit && needConfirm && values.confirmed === false) {
        MessagePlugin.warning('请先勾选确认后再保存');
        return;
      }

      const res = isEdit
        ? await workflowApi.update({
            workflowId: (editing as Workflow).id,
            name: values.name,
            description: values.description || '',
            steps: payloadSteps,
          })
        : await workflowApi.create({
            name: values.name,
            description: values.description || '',
            steps: payloadSteps,
            confirmed: needConfirm ? Boolean(values.confirmed) : true,
          });

      if (!res.success) {
        // 诚实降级（Issue #30 §3.1-5，零假成功）：区分「后端未升级」与业务规则拒绝
        if (isUnknownActionError(res.error)) {
          setBackendState('missing');
          throw new Error(
            '后端云函数未升级：workflow-update 尚未注册，本次改动未生效（契约见 docs/spec/workflow-crud-contract.md）',
          );
        }
        throw new Error(res.error || (isEdit ? '保存工作流失败' : '创建工作流失败'));
      }

      setBackendState('confirmed');
      MessagePlugin.success(isEdit ? '工作流已保存' : '工作流已创建');
      if (!isEdit) {
        form.reset();
        setSteps([{ ...EMPTY_STEP }]);
      }
      onClose();
      onSuccess?.();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : '操作失败';
      MessagePlugin.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      visible={visible}
      header={isEdit ? '编辑工作流' : '创建工作流'}
      onClose={onClose}
      onConfirm={handleSubmit}
      confirmBtn={{ content: isEdit ? '保存' : '创建', loading: submitting }}
      width={640}
    >
      <Form form={form} labelWidth={90} colon>
        <FormItem label="名称" name="name" rules={[{ required: true, message: '请输入工作流名称' }]}>
          <Input placeholder="如：新功能上线流程" />
        </FormItem>

        <FormItem label="描述" name="description">
          <Textarea
            placeholder={
              isEdit && backendState !== 'confirmed'
                ? '工作流整体说明（后端实体暂无 description 字段，当前不落库）'
                : '工作流整体说明（可选）'
            }
            autosize={{ minRows: 2, maxRows: 4 }}
          />
          {isEdit && backendState !== 'confirmed' && (
            <div style={{ fontSize: 12, color: 'var(--td-warning-color, #e37318)', marginTop: 4 }}>
              后端 workflow 实体暂无 description 字段，此处改动暂不生效（不写假字段）
            </div>
          )}
        </FormItem>

        {steps.length >= 3 && (
          <FormItem label="确认" name="confirmed" initialData={false}>
            <Checkbox>
              我已确认{isEdit ? '保存' : '创建'} {steps.length} 步工作流
            </Checkbox>
          </FormItem>
        )}

        <div style={{ marginBottom: 8, fontWeight: 600 }}>步骤列表</div>
        {steps.map((step, index) => (
          <div
            key={index}
            style={{
              border: '1px solid var(--td-border-level-1-color)',
              borderRadius: 8,
              padding: 12,
              marginBottom: 12,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontWeight: 500 }}>步骤 {index + 1}</span>
              {steps.length > 1 && (
                <Button
                  size="small"
                  variant="text"
                  theme="danger"
                  icon={<DeleteIcon />}
                  onClick={() => removeStep(index)}
                >
                  删除
                </Button>
              )}
            </div>
            <Space direction="vertical" style={{ width: '100%' }} size="small">
              <Input
                placeholder="步骤标题"
                value={step.title}
                onChange={(v) => updateStep(index, { title: v })}
              />
              <Textarea
                placeholder="任务描述（发给工人的具体内容）"
                value={step.description}
                onChange={(v) => updateStep(index, { description: v })}
                autosize={{ minRows: 2, maxRows: 4 }}
              />
              <Select
                placeholder="指定工人（留空则智能分配）"
                value={step.worker}
                onChange={(v) => updateStep(index, { worker: String(v || '') })}
                options={workerOptions}
                clearable
                filterable
              />
            </Space>
          </div>
        ))}

        <Button variant="dashed" icon={<AddIcon />} onClick={addStep} block>
          添加步骤
        </Button>
      </Form>
    </Dialog>
  );
};
