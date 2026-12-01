// ============================================================
// Worker Dashboard v5 — 业务组件: AutoMergePanel（自动合并 PR 闸门台）
// ------------------------------------------------------------
// 界面分区（对齐服务层四道闸门 + 对抗式审查口径）：
//   · 值守开关   ：「自动合并」总开关默认**关**——关着时只出决策草案，绝不执行
//   · 白名单配置 ：head 分支前缀 / base 分支 / 合并方式（可编辑，改动即时重算）
//   · 决策列表   ：每个 open PR 一条，展示四道闸门逐条 pass/fail 与拦截理由
//   · 执行       ：「合并」按钮只在「四闸门全过 + 总开关开」时可用，且需二次确认
//
// 对抗式审查（本组件自我约束）：
//   - 默认全关：未配置凭证 / 未配置仓库 / 总开关关 → 一律不出决策，只给配置指引；
//   - 不静默合并：即使闸门全过，执行前也必须用户点确认（按钮 + Popconfirm）；
//   - 缺数据不乐观放行：状态检查/评审拉取失败 → 该 PR 标「拦」，理由如实展示；
//   - 关闭「独立评审」闸门需在 UI 上看到醒目风险提示（放弃质量门 ≠ 无害开关）。
//
// 图标规范: UI 一律 TDesign 线性图标，禁用 emoji。
// ============================================================

import React, { useState } from 'react';
import {
  Card,
  Table,
  Tag,
  Button,
  Space,
  Switch,
  Select,
  MessagePlugin,
  Popconfirm,
  Input,
  Tooltip,
  Loading,
  Empty,
  Alert,
} from 'tdesign-react';
import { RefreshIcon, CheckCircleIcon, ErrorCircleIcon, PlayCircleIcon } from 'tdesign-icons-react';
import {
  DEFAULT_MERGE_CONFIG,
  DEFAULT_BRANCH_PREFIXES,
  DEFAULT_BASE_BRANCHES,
  CNB_TOKEN_MISSING,
  decideAll,
  fetchOpenPullSnapshots,
  mergePull,
  resolveRepo,
  summarize,
} from '@services/auto-merge';
import type { MergeDecision, MergeGateConfig, PullSnapshot } from '@services/auto-merge';
import { useSettingsStore } from '@stores/settings-store';

/** 合并方式选项（对齐 CNB merge-pull 的 merge-style 取值） */
const MERGE_STYLE_OPTIONS = [
  { label: 'merge（保留分支历史）', value: 'merge' },
  { label: 'squash（压成单提交）', value: 'squash' },
  { label: 'rebase（变基）', value: 'rebase' },
];

/** 把逗号/空格分隔的输入解析为字符串数组（去空、去重） */
export function parsePrefixes(text: string): string[] {
  return Array.from(
    new Set(
      text
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

export const AutoMergePanel: React.FC = () => {
  const cnbToken = useSettingsStore((s) => s.cnbToken);
  const cnbRepo = useSettingsStore((s) => s.cnbRepo);
  const setCnbToken = useSettingsStore((s) => s.setCnbToken);
  const setCnBRepo = useSettingsStore((s) => s.setCnBRepo);

  // 配置态（默认全关：enabled=false）
  const [config, setConfig] = useState<MergeGateConfig>({ ...DEFAULT_MERGE_CONFIG });
  const [prefixText, setPrefixText] = useState(DEFAULT_BRANCH_PREFIXES.join(', '));
  const [baseText, setBaseText] = useState(DEFAULT_BASE_BRANCHES.join(', '));

  const [snapshots, setSnapshots] = useState<PullSnapshot[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>('');
  const [merging, setMerging] = useState<number | null>(null);

  const repo = cnbRepo || resolveRepo();
  const tokenMissing = !cnbToken;
  const repoMissing = !repo;

  // 生效配置 = 面板编辑态（白名单文本即时解析，改完立刻重算决策）
  const effective: MergeGateConfig = {
    ...config,
    branchPrefixes: parsePrefixes(prefixText),
    baseBranches: parsePrefixes(baseText),
  };

  const decisions: MergeDecision[] = snapshots ? decideAll(snapshots, effective) : [];
  const stats = summarize(decisions);

  /** 拉取一轮 PR 快照（只读，零写入） */
  const scan = React.useCallback(async () => {
    if (!repo) {
      setError('未配置跟踪仓库：请在上方填写仓库 slug（如 cnbmm/worker-dashboard）');
      return;
    }
    if (!cnbToken) {
      setError('未配置 CNB Token：读 PR 列表 / 状态检查 / 评审均需凭证（无凭证 401）');
      return;
    }
    setLoading(true);
    setError('');
    try {
      setSnapshots(await fetchOpenPullSnapshots(repo));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg === CNB_TOKEN_MISSING ? '未配置 CNB Token' : msg);
      setSnapshots(null);
    } finally {
      setLoading(false);
    }
  }, [repo, cnbToken]);

  /** 执行合并 —— 仅在闸门全过 + 总开关开启时才会出现在按钮上 */
  const doMerge = async (d: MergeDecision) => {
    setMerging(d.pullNumber);
    try {
      const r = await mergePull(repo, d.pullNumber, effective.mergeStyle, `自动合并 PR #${d.pullNumber}`);
      if (!r.ok) {
        MessagePlugin.error(
          `PR #${d.pullNumber} 合并失败：${r.status ? `HTTP ${r.status} ` : ''}${r.detail || '未知原因'}`,
        );
      } else {
        MessagePlugin.success(`PR #${d.pullNumber} 已合并`);
      }
      await scan();
    } finally {
      setMerging(null);
    }
  };

  const columns = [
    {
      colKey: 'number',
      title: 'PR',
      width: 90,
      cell: ({ row }: { row: MergeDecision }) => <span>#{row.pullNumber}</span>,
    },
    {
      colKey: 'title',
      title: '标题 / 分支',
      cell: ({ row }: { row: MergeDecision }) => (
        <div>
          <div style={{ fontWeight: 500 }}>{row.title || '(无标题)'}</div>
          <div style={{ fontSize: 12, color: 'var(--td-text-color-secondary)' }}>
            {row.author} · {row.head || '?'} → {row.base || '?'}
          </div>
        </div>
      ),
    },
    {
      colKey: 'gates',
      title: '四道闸门',
      cell: ({ row }: { row: MergeDecision }) => (
        <Space direction="vertical" size={2} align="start">
          {row.gates.map((g) => (
            <Tooltip key={g.key} content={g.reason} placement="top">
              <Space size={6} align="center">
                {g.pass ? (
                  <CheckCircleIcon style={{ color: 'var(--td-success-color)' }} />
                ) : (
                  <ErrorCircleIcon style={{ color: 'var(--td-error-color)' }} />
                )}
                <span style={{ fontSize: 12 }}>{g.label}</span>
              </Space>
            </Tooltip>
          ))}
        </Space>
      ),
    },
    {
      colKey: 'decision',
      title: '决策',
      width: 110,
      cell: ({ row }: { row: MergeDecision }) => (
        <Tag
          theme={row.kind === 'auto-merge' ? 'success' : row.kind === 'blocked' ? 'warning' : 'default'}
          variant="light"
        >
          {row.kind === 'auto-merge' ? '可合并' : row.kind === 'blocked' ? '条件未满足' : '不在白名单'}
        </Tag>
      ),
    },
    {
      colKey: 'reason',
      title: '拦截理由 / 结论',
      cell: ({ row }: { row: MergeDecision }) => (
        <span style={{ fontSize: 12, color: row.blockers.length ? 'var(--td-error-color)' : 'var(--td-text-color-secondary)' }}>
          {row.blockers.length ? row.blockers.join('；') : row.summary}
        </span>
      ),
    },
    {
      colKey: 'op',
      title: '操作',
      width: 130,
      cell: ({ row }: { row: MergeDecision }) =>
        row.autoMerge ? (
          <Popconfirm
            content={`确认合并 PR #${row.pullNumber}？此操作写目标分支，不可撤销`}
            onConfirm={() => void doMerge(row)}
          >
            <Button theme="primary" size="small" loading={merging === row.pullNumber} icon={<PlayCircleIcon />}>
              执行合并
            </Button>
          </Popconfirm>
        ) : (
          <Tooltip
            content={
              config.enabled
                ? row.blockers[0] || '闸门未全过'
                : '「自动合并」总开关未开启：当前只出决策草案，不执行任何合并'
            }
          >
            <Button size="small" variant="outline" disabled>
              需人工
            </Button>
          </Tooltip>
        ),
    },
  ];

  return (
    <Card
      bordered
      title={
        <Space align="center" size={8}>
          <span>自动合并 PR</span>
          {repo && (
            <Tag size="small" variant="light">
              {repo}
            </Tag>
          )}
        </Space>
      }
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }} align="start">
        {/* 客观陈述（不使用警告底色，避免与风险提示抢注意力） */}
        <div style={{ fontSize: 12, color: 'var(--td-text-color-secondary)', lineHeight: 1.9 }}>
          对 Agent 链路产出的 PR 做机械判据复核：<b>可合性 / CI 全绿 / 独立评审 / 分支白名单</b> 四道闸门全过才可合并。
          默认仅出决策草案，不执行合并；评审缺失、状态检查拉取失败一律按「不通过」处理。
        </div>

        {/* 凭证与仓库（未配置时先配置，未配置一律不出决策） */}
        <Space align="center" size={12}>
          <Space align="center" size={6}>
            <span style={{ fontSize: 13 }}>CNB Token</span>
            <Input
              type="password"
              value={cnbToken}
              onChange={setCnbToken}
              placeholder="读写 PR 的凭证"
              style={{ width: 240 }}
            />
          </Space>
          <Space align="center" size={6}>
            <span style={{ fontSize: 13 }}>跟踪仓库</span>
            <Input
              value={cnbRepo}
              onChange={setCnBRepo}
              placeholder="如 cnbmm/worker-dashboard"
              style={{ width: 240 }}
            />
          </Space>
        </Space>

        {/* 值守开关 + 白名单 + 合并方式（改动即时重算决策） */}
        <Space align="center" size={16}>
          <Space align="center" size={6}>
            <span style={{ fontSize: 13 }}>自动合并</span>
            <Switch
              value={config.enabled}
              onChange={(v) => setConfig((c) => ({ ...c, enabled: Boolean(v) }))}
              label={['关（只出草案）', '开（全过后自动执行）']}
            />
          </Space>
          <Space align="center" size={6}>
            <span style={{ fontSize: 13 }}>head 前缀</span>
            <Input
              value={prefixText}
              onChange={setPrefixText}
              placeholder="auto/"
              style={{ width: 180 }}
            />
          </Space>
          <Space align="center" size={6}>
            <span style={{ fontSize: 13 }}>目标分支</span>
            <Input value={baseText} onChange={setBaseText} placeholder="main" style={{ width: 140 }} />
          </Space>
          <Space align="center" size={6}>
            <span style={{ fontSize: 13 }}>合并方式</span>
            <Select
              value={effective.mergeStyle}
              onChange={(v) =>
                setConfig((c) => ({ ...c, mergeStyle: (v as MergeGateConfig['mergeStyle']) || 'merge' }))
              }
              options={MERGE_STYLE_OPTIONS}
              style={{ width: 200 }}
            />
          </Space>
        </Space>

        {/* 风险提示：总开关开着 → 提示会真写目标分支；关掉独立评审 → 提示质量门被绕过 */}
        {config.enabled && (
          <Alert theme="warning" message="自动合并已开启：四道闸门全过的 PR 将由你点确认后直接写入目标分支，请确认白名单前缀只覆盖 Agent 产出分支" />
        )}
        {!config.requireApproval && (
          <Alert theme="error" message="已关闭「独立评审」闸门：等于放弃「写的人不审自己」质量门，人工分支误合的后果由开启者承担" />
        )}

        <Space align="center" size={12}>
          <Button theme="primary" variant="outline" icon={<RefreshIcon />} loading={loading} onClick={() => void scan()}>
            扫描 PR
          </Button>
          {snapshots && (
            <span style={{ fontSize: 12, color: 'var(--td-text-color-secondary)' }}>
              共 {stats.total} 个 open PR · 可合并 {stats.autoMergeable} · 需人工 {stats.blocked}
            </span>
          )}
        </Space>

        {/* 错误态（缺凭证 / 缺仓库 / 接口失败，一律如实回显，不静默） */}
        {error && (
          <div style={{ fontSize: 12, color: 'var(--td-error-color)' }} data-auto-merge-error="true">
            {error}
          </div>
        )}

        {loading && !snapshots ? (
          <Loading text="正在拉取 PR 快照..." />
        ) : snapshots && decisions.length > 0 ? (
          <Table
            rowKey="pullNumber"
            data={decisions}
            columns={columns}
            size="small"
            bordered
            style={{ width: '100%' }}
          />
        ) : snapshots ? (
          <Empty description="没有 open PR" />
        ) : (
          <Empty description={tokenMissing || repoMissing ? '先配置凭证与跟踪仓库' : '点「扫描 PR」拉取决策草案'} />
        )}
      </Space>
    </Card>
  );
};
