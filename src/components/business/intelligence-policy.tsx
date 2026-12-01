// ============================================================
// Worker Dashboard v5 — 业务组件: IntelligencePolicy
// 用途: 智能化策略配置（派活权重 / 告警策略 / 特性开关）
// ============================================================

import React from 'react';
import { Card, Form, Switch, Slider, InputNumber, Button, Space, MessagePlugin, Tag, Divider } from 'tdesign-react';
import { useAutomationStore } from '@stores/automation-store';
import { automationApi } from '@services/automation-api';
import type { DispatchWeights } from '@types/index';

const { FormItem } = Form;

const WEIGHT_LABELS: { key: keyof DispatchWeights; label: string; desc: string }[] = [
  { key: 'skillMatch', label: '技能匹配', desc: '工人技能标签与任务需求的重合度' },
  { key: 'loadBalance', label: '负载均衡', desc: '当前活跃任务数，越少越优先' },
  { key: 'successRate', label: '历史成功率', desc: '工人同类任务的历史完成率' },
  { key: 'responseSpeed', label: '响应速度', desc: '工人平均响应时长，越快越优先' },
];

export const IntelligencePolicyPanel: React.FC = () => {
  const policy = useAutomationStore((s) => s.policy);
  const updateDispatchWeights = useAutomationStore((s) => s.updateDispatchWeights);
  const updateAlertPolicy = useAutomationStore((s) => s.updateAlertPolicy);
  const updatePolicy = useAutomationStore((s) => s.updatePolicy);
  const resetPolicy = useAutomationStore((s) => s.resetPolicy);

  // 派活权重总和提示（归一化参考）
  const weightSum = WEIGHT_LABELS.reduce((s, w) => s + policy.dispatchWeights[w.key], 0);

  const handleSave = async () => {
    if (weightSum === 0) {
      MessagePlugin.warning('派活权重总和不能为 0');
      return;
    }
    try {
      await automationApi.saveConfig({ policy });
      MessagePlugin.success('智能化策略已保存并同步到服务端');
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '保存失败');
    }
  };

  const handleReset = () => {
    resetPolicy();
    MessagePlugin.info('已恢复默认策略');
  };

  return (
    <div>
      {/* 派活路由权重 */}
      <Card title="智能派活 · 路由权重" bordered style={{ marginBottom: 16 }}>
        <div style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: 'var(--td-text-color-secondary)', fontSize: 13 }}>
            各维度权重（0-100），系统按加权评分选择最优工人。当前总和：
          </span>
          <Tag theme={weightSum === 100 ? 'success' : 'warning'} variant="light">
            {weightSum}
          </Tag>
          {weightSum !== 100 && (
            <span style={{ fontSize: 12, color: 'var(--td-warning-color)' }}>
              建议总和为 100 以保证归一化
            </span>
          )}
        </div>
        <Form labelWidth={120}>
          {WEIGHT_LABELS.map((w) => (
            <FormItem key={w.key} label={w.label} help={w.desc}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%' }}>
                <Slider
                  value={policy.dispatchWeights[w.key]}
                  onChange={(v) => updateDispatchWeights({ [w.key]: Number(v) })}
                  min={0}
                  max={100}
                  step={5}
                  style={{ flex: 1, maxWidth: 400 }}
                />
                <InputNumber
                  value={policy.dispatchWeights[w.key]}
                  onChange={(v) => updateDispatchWeights({ [w.key]: Number(v ?? 0) })}
                  min={0}
                  max={100}
                  step={5}
                  theme="normal"
                  style={{ width: 90 }}
                />
              </div>
            </FormItem>
          ))}
        </Form>
      </Card>

      {/* 告警智能策略 */}
      <Card title="告警监控 · 智能策略" bordered style={{ marginBottom: 16 }}>
        <Form labelWidth={140}>
          <FormItem
            label="聚合窗口"
            help="同一根因的告警在此时间窗口内合并为一个事件"
          >
            <InputNumber
              value={policy.alertPolicy.aggregationWindowSec}
              onChange={(v) => updateAlertPolicy({ aggregationWindowSec: Number(v ?? 0) })}
              min={0}
              step={60}
              theme="normal"
              suffix="秒"
              style={{ width: 160 }}
            />
          </FormItem>

          <FormItem
            label="聚合阈值"
            help="窗口内同根因告警达到此数量才触发合并"
          >
            <InputNumber
              value={policy.alertPolicy.aggregationThreshold}
              onChange={(v) => updateAlertPolicy({ aggregationThreshold: Number(v ?? 0) })}
              min={1}
              max={100}
              theme="normal"
              style={{ width: 160 }}
            />
          </FormItem>

          <FormItem label="冷却升级" help="告警未处理时，升级严重等级的等待时间">
            <InputNumber
              value={policy.alertPolicy.cooldownMinutes}
              onChange={(v) => updateAlertPolicy({ cooldownMinutes: Number(v ?? 0) })}
              min={0}
              step={5}
              theme="normal"
              suffix="分钟"
              style={{ width: 160 }}
            />
          </FormItem>

          <FormItem label="自动分级" help="按影响面/紧急度自动打 P0~P3 标签">
            <Switch
              value={policy.alertPolicy.autoSeverity}
              onChange={(v) => updateAlertPolicy({ autoSeverity: Boolean(v) })}
            />
          </FormItem>

          <FormItem label="根因分析" help="关联多源告警，定位根因事件">
            <Switch
              value={policy.alertPolicy.rootCauseAnalysis}
              onChange={(v) => updateAlertPolicy({ rootCauseAnalysis: Boolean(v) })}
            />
          </FormItem>
        </Form>
      </Card>

      {/* 智能特性开关 */}
      <Card title="智能化特性开关" bordered style={{ marginBottom: 16 }}>
        <Form labelWidth={160}>
          <FormItem label="自动派活" help="任务进入看板后自动按策略匹配工人并派发">
            <Switch
              value={policy.autoDispatchEnabled}
              onChange={(v) => updatePolicy({ autoDispatchEnabled: Boolean(v) })}
            />
          </FormItem>
          <FormItem label="群聊智能摘要" help="自动生成今日决策摘要推送给 CEO">
            <Switch
              value={policy.chatSummaryEnabled}
              onChange={(v) => updatePolicy({ chatSummaryEnabled: Boolean(v) })}
            />
          </FormItem>
          <FormItem label="群聊意图识别" help='识别群聊指令（如"@麻薯 去修 xxx"）自动转为任务卡'>
            <Switch
              value={policy.intentRecognition}
              onChange={(v) => updatePolicy({ intentRecognition: Boolean(v) })}
            />
          </FormItem>
          <FormItem label="工人风险动态评估" help="根据近期表现动态调整工人可自治范围（替代静态清单）">
            <Switch
              value={policy.workerRiskDynamic}
              onChange={(v) => updatePolicy({ workerRiskDynamic: Boolean(v) })}
            />
          </FormItem>
        </Form>
      </Card>

      <Divider />
      <Space>
        <Button theme="primary" onClick={handleSave}>
          保存策略
        </Button>
        <Button theme="default" variant="outline" onClick={handleReset}>
          恢复默认
        </Button>
      </Space>
    </div>
  );
};
