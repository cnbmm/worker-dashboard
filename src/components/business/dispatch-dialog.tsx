// ============================================================
// Worker Dashboard v5 — 业务组件: DispatchDialog
// 用途: 智能派活弹窗
// ============================================================

import React from 'react';
import { Dialog, Form, Input, Textarea, Select, Slider, Button, MessagePlugin } from 'tdesign-react';
import { taskApi } from '@services/api';
import { getStoredApiSecret } from '@stores/settings-store';
import { useWorkers } from '@hooks/use-workers';

const { FormItem } = Form;

interface DispatchDialogProps {
  visible: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export const DispatchDialog: React.FC<DispatchDialogProps> = ({ visible, onClose, onSuccess }) => {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = React.useState(false);
  const { workers } = useWorkers();

  const workerOptions = workers?.map((w) => ({
    label: `${w.name} (${w.role})`,
    value: w.id,
  })) || [];

  const handleSubmit = async () => {
    try {
      // A4: 派活是管理员写操作，访客前置拦截（与聊天页 P-07 身份分流同口径）
      if (!getStoredApiSecret()) {
        MessagePlugin.warning('派活需要管理员权限：请先在「系统管理 → 系统设置」配置 API Secret');
        return;
      }
      const valid = await form.validate();
      if (!valid) return;

      setSubmitting(true);
      const values = form.getFieldsValue(true);
      await taskApi.dispatch({
        title: values.title,
        description: values.description || '',
        skills: values.skills ? values.skills.split(',').map((s: string) => s.trim()) : undefined,
        worker: values.worker || undefined,
        priority: values.priority,
      });

      MessagePlugin.success('任务已派发');
      form.reset();
      onClose();
      onSuccess?.();
    } catch (e: any) {
      MessagePlugin.error(e.message || '派活失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      visible={visible}
      header="智能派活"
      onClose={onClose}
      onConfirm={handleSubmit}
      confirmBtn={{ content: '派发任务', loading: submitting }}
      width={520}
    >
      <Form form={form} labelWidth={80} colon>
        <FormItem label="任务标题" name="title" rules={[{ required: true, message: '请输入任务标题' }]}>
          <Input placeholder="输入任务标题" />
        </FormItem>

        <FormItem label="任务描述" name="description">
          <Textarea placeholder="描述任务内容（支持 Markdown）" autosize={{ minRows: 3, maxRows: 6 }} />
        </FormItem>

        <FormItem label="所需技能" name="skills" help="多个技能用逗号分隔，留空则自动匹配">
          <Input placeholder="如: Python, Docker, CNB" />
        </FormItem>

        <FormItem label="指定工人" name="worker" help="留空则由系统智能分配">
          <Select placeholder="自动分配" options={workerOptions} clearable filterable />
        </FormItem>

        <FormItem label="优先级" name="priority" initialData={5}>
          <Slider min={1} max={10} step={1} marks={{ 1: '低', 5: '中', 10: '高' }} />
        </FormItem>
      </Form>
    </Dialog>
  );
};
