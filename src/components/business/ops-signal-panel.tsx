// ============================================================
// Worker Dashboard v5 — 业务组件: OpsSignalPanel（G1 缺口巡检 · 只读）
// ============================================================
// 第一性原理（承接 Issue #25 §一 E1/E2/E5）：
//   1. 守门动作不该长期依赖人肉 —— 「带权失配」「容器死亡」都是有签名的事实，
//      有签名就该被自动认出来并挂到台面上；
//   2. **认出 ≠ 处置**：本面板只做「认出来 / 说出来」，补发是持权高危动作，
//      必须人工或审批闸显式放行（本组件一行写请求都不发）；
//   3. 没有锚点的告警等于新的考古（E2/E4 复发）—— 每条信号必须能点回原处。
//
// 职责边界（红线）：
//   ✅ 展示缺口信号 + 归类（G0 契约 / G1 自愈）+ 可复核锚点 + 建议动作
//   ✅ 明确区分「巡检不可用」与「0 条缺口」（防假绿）
//   ❌ 绝不自动补发 / 自动重试（Issue #25 R2：死循环烧预算）
//   ❌ 绝不伪造信号（信号源不可用 → 显式报"取不到数"）
//
// 对抗式验收锚点（可外部观测，非「界面看起来完成」）：
//   data-testid="ops-signal-available"    信号源可用性 true|false
//   data-testid="ops-signal-count"        缺口条数
//   data-testid="ops-signal-scanned"      窗口内扫过的行数（分母，防"0/0"假绿）
//   data-testid="ops-signal-window"       巡检窗口小时数
//   data-testid="ops-signal-row-<id>"     单条缺口
//   data-testid="ops-signal-rule-<id>"    该条命中的信号类型标签
//   data-testid="ops-signal-anchor-<id>"  该条的可复核锚点
//   data-testid="ops-signal-suggestion-<id>" 该条的建议动作（只描述不执行）
//   data-testid="ops-signal-manual-only"  只读声明（本面板零写动作）
// ============================================================

import React from 'react';
import { Card, Table, Tag, Space, Button, Alert, Loading, Tooltip, Select } from 'tdesign-react';
import { RefreshIcon, TimeIcon, SearchIcon, ErrorCircleIcon } from 'tdesign-icons-react';
import type { PrimaryTableCol, TableRowData } from 'tdesign-react';
import { useOpsSignal } from '@hooks/use-ops-signal';
import {
  OPS_SIGNAL_RULES,
  OPS_SIGNAL_GROUP_LABEL,
  OPS_SIGNAL_SOURCE_LABEL,
  OPS_SIGNAL_DEFAULT_HOURS,
} from '@config/ops-signal-rules';
import { RELAY_LOG_LIMIT, RELAY_LOG_LIMIT_MAX } from '@services/ops-signal';
import {
  STUCK_RULES,
  STUCK_SLA_LABEL,
  STUCK_SOURCE_COVERAGE_NOTE,
} from '@config/stuck-task-rules';
import { formatDateTime, formatRelativeTime } from '@utils/format';
import type { OpsSignal, OpsSignalGroup, OpsSignalScan, StuckObservation, StuckWaitKind } from '@app-types/index';

interface OpsSignalPanelProps {
  /** 面板高度（与告警页其余 Tab 视觉对齐） */
  height?: string;
}

/** 信号类型 → 视觉语义（缺口越需人动手，语义越重） */
const SIGNAL_THEME: Record<string, 'danger' | 'warning' | 'primary' | 'default'> = {
  work_mode_false: 'danger',
  push_403: 'danger',
  container_dead: 'warning',
  build_failed: 'warning',
};

/** 等待类型 → 视觉语义（等得越久/越需人决策，语义越重） */
const STUCK_THEME: Record<StuckWaitKind, 'danger' | 'warning' | 'primary'> = {
  human: 'danger',
  review: 'warning',
  dispatch: 'primary',
};

/** 窗口可选项（小时）—— 上限 168 与服务端 /digest 硬限一致 */
const WINDOW_OPTIONS = [
  { label: '近 1 小时', value: 1 },
  { label: '近 6 小时', value: 6 },
  { label: '近 24 小时', value: OPS_SIGNAL_DEFAULT_HOURS },
  { label: '近 3 天', value: 72 },
  { label: '近 7 天', value: 168 },
];

/** 已等分钟数 → 人可读时长（分钟 / 小时 / 天），卡点时钟的第一性展示单位 */
function formatWaited(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 0) return '—';
  if (minutes < 60) return `${Math.round(minutes)} 分钟`;
  if (minutes < 60 * 24) return `${(minutes / 60).toFixed(1)} 小时`;
  return `${(minutes / 1440).toFixed(1)} 天`;
}

/** 锚点 → 可点开的链接（无锚点则不渲染链接，只留文字） */
function anchorNode(signal: OpsSignal): React.ReactNode {
  const { issueNo, buildSn, logId, excerpt } = signal.anchors;
  return (
    <div data-testid={`ops-signal-anchor-${signal.id}`} style={{ fontSize: 11, lineHeight: 1.8 }}>
      {issueNo !== undefined && Number.isFinite(issueNo) && (
        <a
          href={`https://cnb.cool/cnbmm/worker-dashboard/-/issues/${issueNo}`}
          target="_blank"
          rel="noreferrer"
          style={{ marginRight: 8 }}
        >
          Issue #{issueNo}
        </a>
      )}
      {buildSn && <span style={{ marginRight: 8 }}>build: {buildSn}</span>}
      {logId && (
        <span style={{ marginRight: 8, color: 'var(--td-text-color-placeholder)' }}>
          日志 {String(logId).slice(0, 8)}
        </span>
      )}
      {excerpt && (
        <div
          title={excerpt}
          style={{ color: 'var(--td-text-color-secondary)', maxWidth: 380, wordBreak: 'break-all' }}
        >
          {excerpt}
        </div>
      )}
      {issueNo === undefined && !buildSn && !logId && !excerpt && (
        <span style={{ color: 'var(--td-text-color-placeholder)' }}>（无锚点 · 待补）</span>
      )}
    </div>
  );
}

export const OpsSignalPanel: React.FC<OpsSignalPanelProps> = ({ height = '60vh' }) => {
  const [hours, setHours] = React.useState<number>(OPS_SIGNAL_DEFAULT_HOURS);
  const [groupFilter, setGroupFilter] = React.useState<OpsSignalGroup | 'all'>('all');

  const { scan, available, isLoading, isError, error, scanNow, scannedAt } = useOpsSignal({ hours });

  const signals = React.useMemo(() => {
    const all = scan?.signals ?? [];
    return groupFilter === 'all' ? all : all.filter((s) => s.group === groupFilter);
  }, [scan, groupFilter]);

  // ---- H4 卡点时钟派生值（与缺口共用同一 scan 快照，零额外请求）----
  const stuckClock = scan?.stuck;
  const stuckAvailable = Boolean(stuckClock?.available);
  const stuckObservations = React.useMemo(() => stuckClock?.observations ?? [], [stuckClock]);
  const stuckOverdue = stuckObservations.length;
  const stuckByKind = stuckClock?.byWaitKind ?? { dispatch: 0, human: 0, review: 0 };

  const columns: PrimaryTableCol<TableRowData>[] = [
    {
      colKey: 'signal',
      title: '信号',
      width: 190,
      cell: ({ row }) => {
        const s = row as unknown as OpsSignal;
        return (
          <Space direction="vertical" size={2}>
            <Tag
              theme={SIGNAL_THEME[s.signalId] || 'default'}
              variant="light"
              size="small"
              data-testid={`ops-signal-rule-${s.id}`}
            >
              {s.label}
            </Tag>
            <Tag variant="outline" size="small">
              {OPS_SIGNAL_GROUP_LABEL[s.group]}
            </Tag>
          </Space>
        );
      },
    },
    {
      colKey: 'reason',
      title: '为什么算缺口',
      cell: ({ row }) => {
        const s = row as unknown as OpsSignal;
        return (
          <div style={{ fontSize: 12, lineHeight: 1.7, maxWidth: 420 }} title={s.reason}>
            {s.reason}
          </div>
        );
      },
    },
    {
      colKey: 'anchors',
      title: '可复核锚点',
      width: 400,
      cell: ({ row }) => anchorNode(row as unknown as OpsSignal),
    },
    {
      colKey: 'suggestion',
      title: '建议动作（不自动执行）',
      width: 260,
      cell: ({ row }) => {
        const s = row as unknown as OpsSignal;
        return (
          <div
            data-testid={`ops-signal-suggestion-${s.id}`}
            style={{ fontSize: 11, lineHeight: 1.7, color: 'var(--td-text-color-secondary)' }}
          >
            {s.suggestion}
          </div>
        );
      },
    },
    {
      colKey: 'actor',
      title: '行为人 / 动作',
      width: 150,
      cell: ({ row }) => {
        const s = row as unknown as OpsSignal;
        return (
          <div style={{ fontSize: 12 }}>
            <div>{s.actor}</div>
            <div style={{ fontSize: 11, color: 'var(--td-text-color-placeholder)' }}>
              {s.action} · {s.result}
            </div>
          </div>
        );
      },
    },
    {
      colKey: 'createdAt',
      title: '北京时间',
      width: 165,
      cell: ({ row }) => {
        const s = row as unknown as OpsSignal;
        return (
          <div>
            <div style={{ fontSize: 12 }}>{formatDateTime(s.createdAt)}</div>
            <div style={{ fontSize: 11, color: 'var(--td-text-color-placeholder)' }}>
              {formatRelativeTime(s.createdAt)}
            </div>
          </div>
        );
      },
    },
  ];

  const stuckColumns: PrimaryTableCol<TableRowData>[] = [
    {
      colKey: 'label',
      title: '卡点',
      width: 200,
      cell: ({ row }) => {
        const o = row as unknown as StuckObservation;
        return (
          <Space direction="vertical" size={2}>
            <Tag theme={STUCK_THEME[o.waitKind] || 'default'} variant="light" size="small" data-testid={`stuck-rule-${o.id}`}>
              {o.label}
            </Tag>
            <span style={{ fontSize: 11, color: 'var(--td-text-color-placeholder)' }}>在等：{o.waitingOn}</span>
          </Space>
        );
      },
    },
    {
      colKey: 'waited',
      title: '已等时长',
      width: 150,
      cell: ({ row }) => {
        const o = row as unknown as StuckObservation;
        return (
          <div data-testid={`stuck-waited-${o.id}`}>
            <div style={{ fontSize: 13, color: 'var(--td-error-color)', fontWeight: 600 }}>{formatWaited(o.waitedMinutes)}</div>
            <div style={{ fontSize: 11, color: 'var(--td-text-color-placeholder)' }}>SLA {o.slaLabel}</div>
          </div>
        );
      },
    },
    {
      colKey: 'anchors',
      title: '可复核锚点',
      width: 380,
      cell: ({ row }) => anchorNode(row as unknown as OpsSignal),
    },
    {
      colKey: 'suggestion',
      title: '建议动作（不自动执行）',
      width: 300,
      cell: ({ row }) => {
        const o = row as unknown as StuckObservation;
        return (
          <div
            data-testid={`stuck-suggestion-${o.id}`}
            style={{ fontSize: 11, lineHeight: 1.7, color: 'var(--td-text-color-secondary)' }}
          >
            {o.suggestion}
          </div>
        );
      },
    },
    {
      colKey: 'actor',
      title: '行为人 / 动作',
      width: 150,
      cell: ({ row }) => {
        const o = row as unknown as StuckObservation;
        return (
          <div style={{ fontSize: 12 }}>
            <div>{o.actor}</div>
            <div style={{ fontSize: 11, color: 'var(--td-text-color-placeholder)' }}>
              {o.action} · {o.result}
            </div>
          </div>
        );
      },
    },
    {
      colKey: 'sinceAt',
      title: '等待起点（北京时间）',
      width: 175,
      cell: ({ row }) => {
        const o = row as unknown as StuckObservation;
        return (
          <div>
            <div style={{ fontSize: 12 }}>{formatDateTime(o.sinceAt)}</div>
            <div style={{ fontSize: 11, color: 'var(--td-text-color-placeholder)' }}>{formatRelativeTime(o.sinceAt)}</div>
          </div>
        );
      },
    },
  ];

  const byGroup = scan?.byGroup ?? { g1_selfheal: 0, g0_contract: 0 };

  return (
    <div>
      {/* 原理与红线：把「为什么只读」写在界面上 */}
      <Alert
        theme="info"
        style={{ marginBottom: 12 }}
        title="认出 ≠ 处置"
        message={
          <span style={{ fontSize: 12 }} data-testid="ops-signal-manual-only">
            本面板只从 relay 审计日志（<strong>只读</strong>）识别「带权失配 / 推送被拒 / 构建失败 / 容器死亡」
            四类缺口签名并挂上台面，<strong>不发任何写请求、不代持权身份补发、不自动重试</strong>
            （自动补发属高危动作，且需先落 ≤2 次/24h 硬限防死循环烧预算，动作权归人工与审批闸）。
          </span>
        }
      />

      {/* 概览条：可用性先行 —— 「取不到数」必须与「0 条缺口」显式区分 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 12,
          fontSize: 12,
          color: 'var(--td-text-color-secondary)',
        }}
      >
        <span>
          缺口{' '}
          <b
            data-testid="ops-signal-count"
            style={{ color: signals.length > 0 ? 'var(--td-error-color)' : 'var(--td-success-color)' }}
          >
            {signals.length}
          </b>{' '}
          条 / 窗口内扫过{' '}
          <b data-testid="ops-signal-scanned">{scan?.scannedRows ?? 0}</b> 行（服务端共 {scan?.totalRows ?? 0} 行）
        </span>
        <Tag
          data-testid="ops-signal-available"
          theme={available ? 'success' : 'danger'}
          variant="light"
          size="small"
        >
          {scan === undefined ? '待巡检' : available ? '信号源可用' : '巡检不可用'}
        </Tag>
        <Tag variant="outline" size="small" data-testid="ops-signal-window">
          窗口 {hours}h
        </Tag>
        <Tag variant="outline" size="small">
          {OPS_SIGNAL_GROUP_LABEL.g0_contract} {byGroup.g0_contract} · {OPS_SIGNAL_GROUP_LABEL.g1_selfheal}{' '}
          {byGroup.g1_selfheal}
        </Tag>
        <span>扫读 {OPS_SIGNAL_SOURCE_LABEL.relay_log}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <TimeIcon />
          {scannedAt ? formatDateTime(new Date(scannedAt).toISOString()) : '—'}
        </span>
        <Select
          size="small"
          style={{ width: 130 }}
          value={hours}
          options={WINDOW_OPTIONS}
          onChange={(v) => setHours(Number(v))}
        />
        <Select
          size="small"
          style={{ width: 150 }}
          value={groupFilter}
          options={[
            { label: '全部归类', value: 'all' },
            { label: OPS_SIGNAL_GROUP_LABEL.g0_contract, value: 'g0_contract' },
            { label: OPS_SIGNAL_GROUP_LABEL.g1_selfheal, value: 'g1_selfheal' },
          ]}
          onChange={(v) => setGroupFilter(v as OpsSignalGroup | 'all')}
        />
        <Button size="small" variant="text" icon={<RefreshIcon />} onClick={scanNow}>
          立即巡检
        </Button>
      </div>

      {/* 信号清单（唯一真源）—— 让「什么算缺口」对操作者透明 */}
      <div style={{ marginBottom: 12, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <span style={{ fontSize: 12, color: 'var(--td-text-color-placeholder)' }}>信号清单：</span>
        {OPS_SIGNAL_RULES.map((r) => (
          <Tooltip key={r.id} content={r.reason}>
            <Tag size="small" variant="outline" theme={SIGNAL_THEME[r.id] || 'default'}>
              {r.label}
            </Tag>
          </Tooltip>
        ))}
      </div>

      {/* 不可用态：明确"取不到数"，绝不渲染成"0 条缺口" */}
      {!available && !isLoading && (
        <Alert
          theme="error"
          style={{ marginBottom: 12 }}
          icon={<ErrorCircleIcon />}
          title="巡检不可用 —— 这不是「0 条缺口」"
          message={
            <span style={{ fontSize: 12 }}>
              {error || '信号源未返回数据'}
              <br />
              检测窗口仅覆盖 relay 审计日志；取不到数时<strong>不具备任何"一切正常"的含义</strong>。
              请确认 relay-gateway 可达（<code>GET /relay/log</code>，上限 {RELAY_LOG_LIMIT_MAX} 条）后重试。
            </span>
          }
        />
      )}

      {isError && available && (
        <Alert
          theme="warning"
          style={{ marginBottom: 12 }}
          title="巡检刷新失败（保留上一轮结果）"
          message={<span style={{ fontSize: 12 }}>{error || '未知错误'}</span>}
        />
      )}

      {/* 0 条 + 可用：明确"在被观测窗口里没看见签名"，而非"系统没问题" */}
      {available && signals.length === 0 && !isLoading && (
        <Alert
          theme="success"
          style={{ marginBottom: 12 }}
          title="本窗口未见缺口签名"
          message={
            <span style={{ fontSize: 12 }}>
              近 {hours} 小时内扫过 {scan?.scannedRows ?? 0} 行审计记录，未命中四类信号中的任何一类。
              注意这是<strong>「没看见」而非「不存在」</strong>：窗口外、以及不落 relay 审计的失败
              （如沙箱内自检失败）不在此覆盖范围。
            </span>
          }
        />
      )}

      <div style={{ maxHeight: height, overflow: 'auto' }}>
        {isLoading ? (
          <Loading text="巡检中..." />
        ) : (
          <Table
            data={signals.map((s) => ({ ...s }))}
            columns={columns}
            rowKey="id"
            size="small"
            bordered
            empty={
              available
                ? `本窗口（${hours}h）未见缺口签名（扫过 ${scan?.scannedRows ?? 0} 行）`
                : '巡检不可用：暂无可信数据（不等于 0 条缺口）'
            }
            // 逐条 data-testid，供 DOM 断言定位
            onRowClick={() => undefined}
            rowAttributes={({ row }) => ({
              'data-testid': `ops-signal-row-${(row as unknown as OpsSignal).id}`,
            })}
          />
        )}
      </div>


      {/* ============ H4 卡点时钟（超时识别 · 只读）============ */}
      <div style={{ marginTop: 24, borderTop: '1px solid var(--td-component-stroke)', paddingTop: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>卡点时钟（超时未接续 · 只读）</h3>
          <Tag variant="outline" size="small" data-testid="stuck-waiting-only">
            只计时 · 不催办
          </Tag>
        </div>
        <Alert
          theme="info"
          style={{ marginBottom: 12 }}
          title="卡点没有时钟，等待就没有出口"
          message={
            <span style={{ fontSize: 12 }} data-testid="stuck-manual-only">
              本区从<strong>同一份只读审计日志</strong>识别「阻塞型失败之后长时间无接续」的等待，并给出
              <strong>已等时长</strong>与<strong>在等谁</strong>。
              <strong>绝不自动催办、绝不自动升级</strong>（催办=写动作、升级=通知链，动作权归人工与审批闸）。
              SLA 口径：等派发 ≥30 分钟 / 等人工 ≥4 小时 / 等评审 ≥24 小时。
            </span>
          }
        />

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
            marginBottom: 8,
            fontSize: 12,
            color: 'var(--td-text-color-secondary)',
          }}
        >
          <span>
            超时卡点{' '}
            <b
              data-testid="stuck-count"
              style={{ color: stuckOverdue > 0 ? 'var(--td-error-color)' : 'var(--td-success-color)' }}
            >
              {stuckOverdue}
            </b>{' '}
            条（扫过 {scan?.stuck.scannedRows ?? 0} 行）
          </span>
          <Tag
            data-testid="stuck-available"
            theme={stuckAvailable ? 'success' : 'danger'}
            variant="light"
            size="small"
          >
            {stuckClock === undefined ? '待计时' : stuckAvailable ? '信号源可用' : '计时不可用'}
          </Tag>
          <Tag variant="outline" size="small">
            等派发 {stuckByKind.dispatch} · 等人工 {stuckByKind.human} · 等评审 {stuckByKind.review}
          </Tag>
          <span>口径：{STUCK_SLA_LABEL.dispatch} / {STUCK_SLA_LABEL.human} / {STUCK_SLA_LABEL.review}</span>
        </div>

        <div style={{ marginBottom: 8, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: 'var(--td-text-color-placeholder)' }}>卡点清单：</span>
          {STUCK_RULES.map((r) => (
            <Tooltip key={r.id} content={r.reason}>
              <Tag size="small" variant="outline" theme={STUCK_THEME[r.waitKind]}>
                {r.label}
              </Tag>
            </Tooltip>
          ))}
        </div>

        {/* 不可用态：明确"取不到数"，绝不渲染成"0 条卡点" */}
        {!stuckAvailable && !isLoading && (
          <Alert
            theme="error"
            style={{ marginBottom: 12 }}
            title="卡点计时不可用 —— 这不是「0 条卡点」"
            message={
              <span style={{ fontSize: 12 }}>
                取不到数时<strong>不具备任何"没人在等"的含义</strong>。
                <br />
                {STUCK_SOURCE_COVERAGE_NOTE}
              </span>
            }
          />
        )}

        {/* 可用且 0 条：明确"在被观测窗口里没看见超时卡点" */}
        {stuckAvailable && stuckObservations.length === 0 && !isLoading && (
          <Alert
            theme="success"
            style={{ marginBottom: 12 }}
            title="本窗口未见超时卡点"
            message={
              <span style={{ fontSize: 12 }} data-testid="stuck-zero-note">
                近 {hours} 小时内未发现「阻塞型失败后超过 SLA 仍无接续」的等待。
                注意这是「没看见」而非「没人在等」——{STUCK_SOURCE_COVERAGE_NOTE}
              </span>
            }
          />
        )}

        {stuckObservations.length > 0 && (
          <Table
            data={stuckObservations.map((o) => ({ ...o }))}
            columns={stuckColumns}
            rowKey="id"
            size="small"
            bordered
            rowAttributes={({ row }) => ({
              'data-testid': `stuck-row-${(row as unknown as StuckObservation).id}`,
            })}
          />
        )}
      </div>

      {/* 口径说明：检测上限与假阴性边界，写清才可对抗复核 */}
      <div
        style={{
          marginTop: 12,
          fontSize: 11,
          color: 'var(--td-text-color-placeholder)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <SearchIcon />
        检测口径：relay 审计日志最近 {RELAY_LOG_LIMIT} 条（服务端硬限）∩ {hours}h 窗口；
        注释：0 条缺口 ≠ 一切正常，仅表示「在被观测的窗口里没看见缺口签名」——是「没看见」而非「不存在」。
      </div>
    </div>
  );
};

/** 供页面/验收复用的类型导出（避免页面再次 import 服务层） */
export type { OpsSignal, OpsSignalScan };
