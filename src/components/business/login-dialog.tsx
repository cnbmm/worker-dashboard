// ============================================================
// Worker Dashboard v5 — 业务组件: LoginDialog（F4 登录/注册弹窗）
// 用途: 顶部栏 用户入口 → 登录/注册切换弹窗
//       对接 visitorApi（verify-visitor 访客认证链路）；
//       若后端后续提供 auth-verify 账号体系 action，
//       仅需在本组件切换 API 调用，UI 不变。
// 对应设计基准: openclaw-multi-agent SKILL.md §28.2
// ============================================================

import React from 'react';
import { Dialog, Tabs, Form, Input, Button, MessagePlugin } from 'tdesign-react';
import { CheckCircleIcon } from 'tdesign-icons-react';
import { visitorApi } from '@services/api';
import { useAppStore } from '@stores/app-store';

const { TabPanel } = Tabs;
const { FormItem } = Form;

interface LoginDialogProps {
  visible: boolean;
  onClose: () => void;
}

export const LoginDialog: React.FC<LoginDialogProps> = ({ visible, onClose }) => {
  const setVisitor = useAppStore((s) => s.setVisitor);
  const visitor = useAppStore((s) => s.visitor);
  const [tab, setTab] = React.useState('login');
  const [loading, setLoading] = React.useState(false);

  const loginForm = Form.useForm();
  const login = loginForm[0];
  const regForm = Form.useForm();
  const register = regForm[0];

  const handleLogin = async () => {
    try {
      const valid = await login.validate();
      if (!valid) return;
      setLoading(true);
      const values = login.getFieldsValue(true);
      // 访客认证链路：邮箱 + 验证码（后端 action: verify-visitor）
      const res = await visitorApi.verify({ email: values.email, code: values.code });
      if (res.success && res.data) {
        setVisitor(res.data);
        MessagePlugin.success(`欢迎回来，${(res.data as { nickname?: string }).nickname || '访客'}`);
        onClose();
      } else {
        throw new Error(res.error || '登录失败');
      }
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '登录失败');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async () => {
    try {
      const valid = await register.validate();
      if (!valid) return;
      setLoading(true);
      const values = register.getFieldsValue(true);
      // 注册 = 首次访客验证（同链路，昵称随验证请求提交）
      const res = await visitorApi.verify({ email: values.email, code: values.code });
      if (res.success && res.data) {
        setVisitor({ ...(res.data as Record<string, unknown>), nickname: values.nickname });
        MessagePlugin.success('注册成功，已升级为可信访客（L1）');
        onClose();
      } else {
        throw new Error(res.error || '注册失败');
      }
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '注册失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      visible={visible}
      header={tab === 'login' ? '登录' : '注册'}
      onClose={onClose}
      footer={false}
      width={420}
    >
      {visitor?.verified ? (
        <div style={{ textAlign: 'center', padding: '16px 0' }}>
          <CheckCircleIcon style={{ fontSize: 32, marginBottom: 8, color: 'var(--td-success-color)' }} />
          <div>当前身份：{visitor.nickname || '可信访客'}</div>
          <div style={{ color: 'var(--td-text-color-secondary)', fontSize: 12, marginTop: 4 }}>
            信任等级：{visitor.trustLevel || 'L1'}
          </div>
        </div>
      ) : (
        <>
          <Tabs value={tab} onChange={(v) => setTab(v as string)}>
            <TabPanel value="login" label="登录">
              <Form form={login} labelWidth={64} colon style={{ paddingTop: 8 }}>
                <FormItem label="邮箱" name="email" rules={[{ required: true, message: '请输入邮箱' }]}>
                  <Input placeholder="you@example.com" />
                </FormItem>
                <FormItem label="验证码" name="code" rules={[{ required: true, message: '请输入验证码' }]}>
                  <Input placeholder="邮箱收到的验证码" />
                </FormItem>
                <FormItem label=" ">
                  <Button theme="primary" block loading={loading} onClick={handleLogin}>
                    登录
                  </Button>
                </FormItem>
              </Form>
            </TabPanel>
            <TabPanel value="register" label="注册">
              <Form form={register} labelWidth={64} colon style={{ paddingTop: 8 }}>
                <FormItem label="昵称" name="nickname" rules={[{ required: true, message: '请输入昵称' }]}>
                  <Input placeholder="怎么称呼你" />
                </FormItem>
                <FormItem label="邮箱" name="email" rules={[{ required: true, message: '请输入邮箱' }]}>
                  <Input placeholder="you@example.com" />
                </FormItem>
                <FormItem label="验证码" name="code" rules={[{ required: true, message: '请输入验证码' }]}>
                  <Input placeholder="邮箱收到的验证码" />
                </FormItem>
                <FormItem label=" ">
                  <Button theme="primary" block loading={loading} onClick={handleRegister}>
                    注册并认证
                  </Button>
                </FormItem>
              </Form>
            </TabPanel>
          </Tabs>
          <div
            style={{
              fontSize: 12,
              color: 'var(--td-text-color-placeholder)',
              padding: '0 8px 4px',
            }}
          >
            验证后可升级为 L1 可信访客，获得 @工人派活能力。
          </div>
        </>
      )}
    </Dialog>
  );
};
