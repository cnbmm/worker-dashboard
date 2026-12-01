// ============================================================
// Worker Dashboard v5 — 业务组件: IssueClosePanel
// 用途: 功能型 Issue 自动收口（判据逐条亮灯 + 确认后执行关闭）
//
// 挂载点：告警监控页（/alerts）——与「值守/自动合并」同属自动化治理面。
// 设计对齐 AutomationRulesPanel：
//   · 开关默认关、白名单 fail-closed（空 = 禁止一切自动收口）；
//   · 扫描只出「决策草案」，不调任何写接口；执行关闭需逐条二次确认；
//   · 判据逐条展示（哪条过、哪条拦、为什么），不用 console.log 猜。
// 图标规范: UI 一律 TDesign 线性图标，标签/提示为纯文本，不用 emoji。
// ============================================================

import React from 'react';
import {
  Card,
  Table,
  Tag,
  Button,
  Space,
  Switch,
  Input,
  Form,
  MessagePlugin,
  Empty,
  Popconfirm,
  Tooltip,
  Dialog,
} from 'tdesign-react';
import { RefreshIcon, CheckCircleIcon, CloseCircleIcon, SearchIcon } from 'tdesign-icons-react';
import {
  DEFAULT_ISSUE_CLOSE_CONFIG,
  closeIssue,
  fetchIssues,
  readIssueCloseConfig,
  scanToDecisions,
  summarizeDecisions,
  writeIssueCloseConfig,
  type IssueCloseConfig,
  type IssueCloseDecision,
  type IssueRaw,
} from '@services/issue-auto-close';
import { getStoredCnbRepo, useSettingsStore } from '@stores/settings-store';
import { formatDateTime } from '@utils/format';

const { FormItem } = Form;

// 决策三态 → 标签语义（颜色由 Tag theme 承担，不叠 emoji）
const KIND_TAG: Record<
  IssueCloseDecision['kind'],
  { theme: 'success' | 'warning' | 'default'; label: string }
> = {
  closeable: { theme: 'success', label: '可收口' },
  blocked: { theme: 'warning', label: '条件未满足' },
  excluded: { theme: 'default', label: '范围外' },
};

export const IssueClosePanel: React.FC = () => {
  const cnbRepo = useSettingsStore((s) => s.cnbRepo);
  const cnbToken = useSettingsStore((s) => s.cnbToken);
  const setCnbRepo = useSettingsStore((s) => s.setCnbRepo);
  const setCnbToken = useSettingsStore((s) => s.setCnbToken);
  const saveSettings = useSettingsStore((s) => s.saveSettings);

  const [config, setConfig] = React.useState<IssueCloseConfig>(() => readIssueCloseConfig());
  // 白名单/关键词的编辑草稿（保存时才落盘，避免边输边生效导致误判）
  const [reposDraft, setReposDraft] = React.useState(() => readIssueCloseConfig().repos.join(','));
  const [keywordsDraft, setKeywordsDraft] = React.useState(() =>
    readIssueCloseConfig().doneKeywords.join(','),
  );
  const [repoDraft, setRepoDraft] = React.useState(cnbRepo);
  const [tokenDraft, setTokenDraft] = React.useState('');

  const [issues, setIssues] = React.useState<IssueRaw[]>([]);
  const [scanning, setScanning] = React.useState(false);
  const [busy, setBusy] = React.useState<number | null>(null);
  const [scannedAt, setScannedAt] = React.useState('');
  const [detail, setDetail] = React.useState<IssueCloseDecision | null>(null);

  const effectiveRepo = (repoDraft || getStoredCnbRepo()).trim();
  const decisions = React.useMemo(
    () => (issues.length ? scanToDecisions(issues, config, effectiveRepo) : []),
    [issues, config, effectiveRepo],
  );
  const summary = summarizeDecisions(decisions);

  React.useEffect(() => {
    setRepoDraft(cnbRepo);
  }, [cnbRepo]);

  // ---- 配置变更：即时持久化（开关需即时生效；文本项由「保存」按钮统一提交） ----
  const applyConfig = (next: Partial<IssueCloseConfig>) => {
    const merged: IssueCloseConfig = {
      ...config,
      ...next,
      repos: next.repos ?? config.repos,
      doneKeywords: next.doneKeywords ?? config.doneKeywords,
    };
    setConfig(merged);
    writeIssueCloseConfig(merged);
    return merged;
  };

  const handleSaveConfig = () => {
    const repos = reposDraft
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean);
    const doneKeywords = keywordsDraft
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    applyConfig({ repos, doneKeywords });
    saveSettings({ cnbRepo: repoDraft, cnbToken: tokenDraft || cnbToken });
    MessagePlugin.success('自动收口配置已保存');
  };

  const handleScan = async () => {
    setScanning(true);
    try {
      const rows = await fetchIssues(repoDraft || undefined, tokenDraft || undefined, 'open');
      setIssues(rows);
      setScannedAt(formatDateTime(new Date().toISOString()));
      const s = summarizeDecisions(scanToDecisions(rows, config, repoDraft || getStoredCnbRepo()));
      MessagePlugin.success(
        `扫描完成：共 ${rows.length} 条 open Issue，可收口 ${s.closeable} / 条件未满足 ${s.blocked} / 范围外 ${s.excluded}`,
      );
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '扫描失败');
    } finally {
      setScanning(false);
    }
  };

  const handleClose = async (row: IssueCloseDecision) => {
    // 三重前置（缺一不发写请求）：开关已开 / 决策可收口 / 调用方传入了收口文案
    if (!config.enabled) {
      MessagePlugin.warning('自动收口总开关未开启，已阻止执行');
      return;
    }
    if (row.kind !== 'closeable' || !row.closeComment) {
      MessagePlugin.warning('该条不满足收口条件，已阻止执行');
      return;
    }
    setBusy(row.number);
    try {
      await closeIssue(effectiveRepo, row.number, row.closeComment, tokenDraft || undefined);
      MessagePlugin.success(`Issue #${row.number} 已关闭（含收口说明）`);
      setIssues((prev) => prev.filter((i) => i.number !== row.number));
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '关闭失败');
    } finally {
      setBusy(null);
    }
  };

  const columns = [
    {
      colKey: 'number',
      title: 'Issue',
      width: 90,
      cell: ({ row }: { row: IssueCloseDecision }) => (
        <span style={{ fontWeight: 500 }}>#{row.number}</span>
      ),
    },
    {
      colKey: 'title',
      title: '标题',
      ellipsis: true,
      cell: ({ row }: { row: IssueCloseDecision }) => (
        <span title={row.title}>{row.title || '（无标题）'}</span>
      ),
    },
    {
      colKey: 'kind',
      title: '判定',
      width: 110,
      cell: ({ row }: { row: IssueCloseDecision }) => {
        const t = KIND_TAG[row.kind];
        return <Tag theme={t.theme} variant="light">{t.label}</Tag>;
      },
    },
    {
      colKey: 'gates',
      title: '四项判据',
      width: 200,
      cell: ({ row }: { row: IssueCloseDecision }) => (
        <Space size={4} breakLine>
          {row.gates.map((g) => (
            <Tooltip key={g.key} content={`${g.label}：${g.detail}`}>
              {g.passed ? (
                <CheckCircleIcon style={{ color: 'var(--td-success-color)' }} />
              ) : (
                <CloseCircleIcon style={{ color: 'var(--td-error-color)' }} />
              )}
            </Tooltip>
          ))}
        </Space>
      ),
    },
    {
      colKey: 'reasons',
      title: '拦截/范围说明',
      ellipsis: true,
      cell: ({ row }: { row: IssueCloseDecision }) =>
        row.reasons.length ? (
          <span style={{ fontSize: 12, color: 'var(--td-text-color-secondary)' }}>
            {row.reasons[0]}
          </span>
        ) : (
          <span style={{ fontSize: 12, color: 'var(--td-success-color)' }}>四项判据全过</span>
        ),
    },
    {
      colKey: 'actions',
      title: '操作',
      width: 150,
      cell: ({ row }: { row: IssueCloseDecision }) => (
        <Space size="small">
          <Button size="small" variant="text" theme="primary" onClick={() => setDetail(row)}>
            详情
          </Button>
          <Popconfirm
            content={`确认关闭 Issue #${row.number}？将先落收口说明再关单。`}
            onConfirm={() => handleClose(row)}
          >
            <Button
              size="small"
              variant="text"
              theme="primary"
              disabled={row.kind !== 'closeable' || !config.enabled}
              loading={busy === row.number}
            >
              确认收口
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      {/* 一、配置区 */}
      <Card title="Issue 自动收口 · 配置" bordered style={{ marginBottom: 16 }}>
        <Form labelWidth={140}>
          <FormItem label="总开关" help="默认关；关闭时扫描只出决策草案，不调用任何写接口">
            <Space>
              <Switch
                value={config.enabled}
                onChange={(v) => {
                  applyConfig({ enabled: Boolean(v) });
                  MessagePlugin.info(v ? '已开启：确认后可执行收口' : '已关闭：只出草案，不执行');
                }}
              />
              <Tag theme={config.enabled ? 'warning' : 'default'} variant="light">
                {config.enabled ? '已开启（写操作需逐条确认）' : '已关闭（仅草案）'}
              </Tag>
            </Space>
          </FormItem>
          <FormItem
            label="白名单仓库"
            help="逗号分隔，格式 组织/仓库。留空 = 禁止一切自动收口（fail-closed，配置缺失不等于全放开）"
          >
            <Input
              value={reposDraft}
              onChange={setReposDraft}
              placeholder={`例如 ${effectiveRepo || 'cnbmm/worker-dashboard'}`}
              style={{ width: 420 }}
            />
          </FormItem>
          <FormItem label="CNB 仓库" help="扫描与关闭的目标仓库，与「系统设置」中的字段共用">
            <Input
              value={repoDraft}
              onChange={setRepoDraft}
              placeholder="组织/仓库，例如 cnbmm/worker-dashboard"
              style={{ width: 420 }}
            />
          </FormItem>
          <FormItem label="CNB Token" help="需 issue 读写权限；仅保存在本浏览器，不落日志">
            <Input
              type="password"
              value={tokenDraft}
              onChange={setTokenDraft}
              placeholder={cnbToken ? '已配置（留空则沿用）' : '输入 CNB Token'}
              style={{ width: 420 }}
            />
          </FormItem>
          <FormItem
            label="完成信号词"
            help="逗号分隔；正文/评论命中任一即视为「已声称完成」（缺省不拦，仍由已合并 PR 证据兜底）"
          >
            <Input value={keywordsDraft} onChange={setKeywordsDraft} style={{ width: 420 }} />
          </FormItem>
          <FormItem label=" ">
            <Space>
              <Button theme="primary" onClick={handleSaveConfig}>
                保存配置
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  const d = DEFAULT_ISSUE_CLOSE_CONFIG;
                  setReposDraft(d.repos.join(','));
                  setKeywordsDraft(d.doneKeywords.join(','));
                  applyConfig({ repos: d.repos, doneKeywords: d.doneKeywords });
                  MessagePlugin.info('已恢复默认（白名单仍为空，保持 fail-closed）');
                }}
              >
                恢复默认
              </Button>
            </Space>
          </FormItem>
        </Form>
      </Card>

      {/* 二、扫描与决策列表 */}
      <Card
        title="收口决策"
        bordered
        actions={
          <Space>
            <Button
              icon={<RefreshIcon />}
              variant="outline"
              loading={scanning}
              onClick={handleScan}
            >
              扫描 Issue
            </Button>
            <Tooltip content="需要先配置 CNB Token 与仓库">
              <span>
                <Button icon={<SearchIcon />} variant="text" onClick={() => setDetail(decisions[0] || null)} disabled={!decisions.length}>
                  查看首条详情
                </Button>
              </span>
            </Tooltip>
          </Space>
        }
      >
        <Space size="small" style={{ marginBottom: 12 }} breakLine>
          <Tag theme="default" variant="light">共 {summary.total} 条</Tag>
          <Tag theme="success" variant="light">可收口 {summary.closeable}</Tag>
          <Tag theme="warning" variant="light">条件未满足 {summary.blocked}</Tag>
          <Tag theme="default" variant="outline">范围外 {summary.excluded}</Tag>
          {scannedAt && (
            <span style={{ fontSize: 12, color: 'var(--td-text-color-placeholder)' }}>
              扫描时间：{scannedAt}
            </span>
          )}
        </Space>

        <Table
          data={decisions}
          columns={columns}
          rowKey="number"
          hover
          stripe
          size="small"
          empty={
            <Empty
              description={
                issues.length
                  ? '本次扫描没有出现在办的 Issue'
                  : '尚未扫描：填好 Token 与仓库后点「扫描 Issue」'
              }
            />
          }
        />
      </Card>

      {/* 三、详情弹窗（逐条判据 + 收口文案预览） */}
      <Dialog
        header={detail ? `Issue #${detail.number} · 判定详情` : '判定详情'}
        visible={Boolean(detail)}
        onClose={() => setDetail(null)}
        footer={false}
        width={680}
      >
        {detail && (
          <div style={{ lineHeight: 1.9 }}>
            <p style={{ fontWeight: 600, marginBottom: 8 }}>{detail.title || '（无标题）'}</p>
            <Table
              data={detail.gates.map((g, i) => ({ ...g, id: String(i) }))}
              rowKey="id"
              size="small"
              columns={[
                {
                  colKey: 'label',
                  title: '判据',
                  width: 260,
                },
                {
                  colKey: 'passed',
                  title: '结果',
                  width: 80,
                  cell: ({ row }: { row: { passed: boolean } }) => (
                    <Tag theme={row.passed ? 'success' : 'danger'} variant="light">
                      {row.passed ? '通过' : '拦截'}
                    </Tag>
                  ),
                },
                { colKey: 'detail', title: '说明', ellipsis: true },
              ]}
            />
            {detail.reasons.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <p style={{ fontWeight: 600 }}>拦截理由</p>
                <ul style={{ paddingLeft: 20 }}>
                  {detail.reasons.map((r) => (
                    <li key={r} style={{ color: 'var(--td-text-color-secondary)' }}>
                      {r}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {detail.closeComment && (
              <div style={{ marginTop: 12 }}>
                <p style={{ fontWeight: 600 }}>将写入的收口说明</p>
                <pre
                  style={{
                    whiteSpace: 'pre-wrap',
                    background: 'var(--td-bg-color-secondarycontainer)',
                    padding: 12,
                    borderRadius: 6,
                    fontSize: 12,
                  }}
                >
                  {detail.closeComment}
                </pre>
              </div>
            )}
            <p style={{ marginTop: 12, fontSize: 12, color: 'var(--td-text-color-placeholder)' }}>
              判定时间：{detail.decideAt}（北京时间 UTC+8）
            </p>
          </div>
        )}
      </Dialog>
    </div>
  );
};
