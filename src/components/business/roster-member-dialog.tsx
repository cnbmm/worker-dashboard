// ============================================================
// Worker Dashboard v5 — 业务组件: RosterMemberDialog（新增工人）
// 用途: Issue #5 范围 1 —— org-add-member 表单弹窗（id/name/role/desc/platform）
//
// 防呆设计（对抗式自查 1：无密钥点击）：
//   提交前校验 getStoredApiSecret()，缺失即提示并 return —— 不发请求。
//   口径对齐 chat 页 P-07 / dispatch-dialog：指向「系统管理 → 系统设置」。
// 防呆设计（对抗式自查 2：双击重复提交）：
//   submitting 本地态 + Dialog confirmBtn.loading —— 按钮物理不可点第二次。
// ============================================================

import React from 'react';
import { Dialog, Form, Input, Select, MessagePlugin } from 'tdesign-react';
import { useRosterMutation, describeRosterError } from '@hooks/use-roster';
import { getStoredApiSecret } from '@stores/settings-store';

const { FormItem } = Form;

/** 角色选项：与后端校验一致（boss/owner 不可由界面新增，防越权造号） */
const ROLE_OPTIONS = [
  { label: 'member（普通工人）', value: 'member' },
  { label: 'admin（管理员）', value: 'admin' },
];

/** 平台选项：取自线上名册实测出现过的平台值，可自由输入 */
const PLATFORM_OPTIONS = [
  '微信',
  '企业微信',
  '飞书',
  'OpenClaw',
  'CNB',
  'ZCode',
  'QwenWork',
  'Cursor',
].map((p) => ({ label: p, value: p }));

interface RosterMemberDialogProps {
  visible: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export const RosterMemberDialog: React.FC<RosterMemberDialogProps> = ({
  visible,
  onClose,
  onSuccess,
}) => {
  const [form] = Form.useForm();
  const mutation = useRosterMutation();
  const [submitting, setSubmitting] = React.useState(false);

  const handleSubmit = async () => {
    // 防御 1：无密钥 → 不发请求，给明确指引（后端只会回同一句「仅允许管理员」，
    // 不区分「没带」与「带错」，前端必须自己把这条路堵死）
    if (!getStoredApiSecret()) {
      MessagePlugin.warning('新增工人需要管理员权限：请先在「系统管理 → 系统设置」配置 API Secret');
      return;
    }
    if (submitting || mutation.isPending) return; // 防御 2：在途重复提交直接丢弃

    const valid = await form.validate();
    if (!valid) return;

    const values = form.getFieldsValue(true) as {
      id: string;
      name: string;
      role: string;
      desc?: string;
      platform?: string;
    };

    setSubmitting(true);
    try {
      await mutation.mutateAsync({
        action: 'add',
        id: String(values.id).trim(),
        name: String(values.name || values.id).trim(),
        role: values.role || 'member',
        desc: values.desc || '',
        platform: values.platform || '微信',
      });
      MessagePlugin.success(`已新增工人 ${values.name || values.id}`);
      form.reset();
      onClose();
      onSuccess?.();
    } catch (e) {
      MessagePlugin.error(describeRosterError(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      visible={visible}
      header="新增工人"
      onClose={onClose}
      onConfirm={handleSubmit}
      confirmBtn={{ content: '新增', loading: submitting || mutation.isPending }}
      width={520}
    >
      <Form form={form} labelWidth={80} colon>
        <FormItem
          label="工人 ID"
          name="id"
          rules={[{ required: true, message: '请输入工人 ID' }]}
          help="集群内唯一标识，如 openclaw-g；创建后不可改"
        >
          <Input placeholder="如: openclaw-g" />
        </FormItem>

        <FormItem
          label="显示名"
          name="name"
          rules={[{ required: true, message: '请输入显示名' }]}
        >
          <Input placeholder="如: 阿甘(G)" />
        </FormItem>

        <FormItem
          label="角色"
          name="role"
          initialData="member"
          help="boss/owner 为保护角色，不支持由界面新增"
        >
          <Select options={ROLE_OPTIONS} />
        </FormItem>

        <FormItem label="平台" name="platform" initialData="微信">
          <Select options={PLATFORM_OPTIONS} clearable filterable creatable />
        </FormItem>

        <FormItem label="描述" name="desc" help="宿主 / 能力标签，方便派活时辨认">
          <Input placeholder="如: E-020 · Ubuntu 宿主 / docker" />
        </FormItem>
      </Form>
    </Dialog>
  );
};
