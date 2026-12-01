// ============================================================
// Worker Dashboard v5 — 页面: 三省六部（原工人管理）
// 编制视图：三省六部 13 角色（源自 cnb.cool/xgzwlkj/npcteam）
//           命中显示层联动（B-04）：运行时在工人 name/desc 中
//           包含匹配角色名，命中才显示「在编 n 人 / 最近活跃」；
//           无匹配不显示，不做硬编码别名
// 在编视图：工人管理（Issue #5 —— 增/删/踢/恢复 CRUD 落地）
//   数据源 = group-members（群态权威，含 offline/kickedAt 全量）
//   + online-status 心跳覆盖 status；在编/离线分页签；行内操作列按角色显隐
//   + fallback 回落告警条（发现名册与心跳真源不吻合时单次提示）
// F3: 第三标签「经验卡」—— 构建期内置 7 张前端经验卡（同步自 docs/casebook/frontend.md）
// ============================================================

import React, { useMemo, useState } from 'react';
import { Card, Table, Tag, Tabs, Space, Button, Alert } from 'tdesign-react';
import { RefreshIcon, AddIcon, ErrorCircleIcon } from 'tdesign-icons-react';
import { StatusBadge } from '@components/ui/status-badge';
import { useWorkers } from '@hooks/use-workers';
import { useRoster, isProtectedRole } from '@hooks/use-roster';
import { RosterMemberDialog } from '@components/business/roster-member-dialog';
import { RosterRowActions } from '@components/business/roster-actions';
import { useAppStore } from '@stores/app-store';
import { MINISTRY_GROUPS, TIER_THEME, type MinistryRole } from '../config/ministries';
import { EXPERIENCE_CARDS } from '../config/experience-cards';
import { formatDateTime, formatHourMinute } from '@utils/format';
import type { Worker } from '@types/index';

const { TabPanel } = Tabs;

/** 三省六部角色卡片（matched 为运行时名册包含匹配命中的在编工人） */
const RoleCard: React.FC<{ role: MinistryRole; matched: Worker[] }> = ({ role, matched }) => {
  // B-04: 最近活跃取命中工人的 lastSeen 最大值（北京时间）
  const lastActive = useMemo(() => {
    const times = matched
      .map((w) => useAppStore.getState().onlineStatus[w.id]?.lastSeen)
      .filter(Boolean)
      .sort();
    return times.length ? times[times.length - 1] : '';
  }, [matched]);
  return (
  <div
    style={{
      display: 'flex',
      gap: 12,
      alignItems: 'flex-start',
      padding: '12px 14px',
      borderRadius: 9,
      background: 'var(--td-bg-color-secondarycontainer)',
      border: '1px solid var(--td-border-level-1-color)',
    }}
  >
    <img
      src={role.avatar}
      alt={role.name}
      width={44}
      height={44}
      style={{ borderRadius: '50%', flexShrink: 0, objectFit: 'cover' }}
    />
    <div style={{ flex: 1, minWidth: 0 }}>
      <Space align="center" size={6}>
        <span style={{ fontWeight: 600, fontSize: 15 }}>{role.name}</span>
        <Tag size="small" variant="light" theme={TIER_THEME[role.tier]}>
          {role.tier}
        </Tag>
      </Space>
      <div style={{ fontSize: 12, color: 'var(--td-text-color-secondary)', marginTop: 2 }}>
        {role.duty}
      </div>
      <div
        style={{
          fontSize: 12,
          color: 'var(--td-text-color-placeholder)',
          marginTop: 6,
          fontStyle: 'italic',
        }}
      >
        「{role.slogan}」
      </div>
      {matched.length > 0 && (
        <div
          style={{
            fontSize: 12,
            color: 'var(--td-success-color)',
            marginTop: 6,
            userSelect: 'none',
          }}
        >
          在编 {matched.length} 人{lastActive ? ` · 最近活跃 ${formatDateTime(lastActive)}` : ''}
        </div>
      )}
    </div>
  </div>
  );
};

/** 三省六部编制视图 */
const MinistryBoard: React.FC = () => {
  const { workers } = useWorkers();
  // B-04: 显示层映射 —— 工人 name/desc 文本包含角色名即命中（数据驱动，无硬编码别名）
  const matchesByRole = useMemo(() => {
    const map = new Map<string, Worker[]>();
    const list = workers || [];
    for (const g of MINISTRY_GROUPS) {
      for (const role of g.roles) {
        const hit = list.filter(
          (w) =>
            (w.name || '').includes(role.name) || (w.desc || '').includes(role.name),
        );
        if (hit.length) map.set(role.name, hit);
      }
    }
    return map;
  }, [workers]);
  return (
  <div>
    <div style={{ fontSize: 12, color: 'var(--td-text-color-placeholder)', marginBottom: 12 }}>
      编制源自 cnb.cool/xgzwlkj/npcteam · 三省六部 13 角色；人设真源为该仓 .cnb/settings.yml
      ；「在编 n 人」为运行时名册 name/desc 包含匹配角色名的显示层联动，无匹配不显示
    </div>
    {MINISTRY_GROUPS.map((g) => (
      <Card key={g.group} bordered style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 12 }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>{g.group}</span>
          <span style={{ fontSize: 12, color: 'var(--td-text-color-secondary)' }}>{g.desc}</span>
          <span style={{ fontSize: 12, color: 'var(--td-text-color-placeholder)' }}>
            {g.roles.length} 员
          </span>
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
            gap: 10,
          }}
        >
          {g.roles.map((role) => (
            <RoleCard key={role.name} role={role} matched={matchesByRole.get(role.name) || []} />
          ))}
        </div>
      </Card>
    ))}
  </div>
  );
};

/**
 * 工人管理表（Issue #5 主目标：增/删/踢/恢复 四操作 + 在编/离线分页签）
 *
 * 数据源切换（范围 4）：group-members 为唯一真源。
 *   为什么不用 meta：meta.members[].status 实测恒为 active（含已 offline 的 8 人），
 *   直接渲染即复现 Issue 所述「旧工人显示在线」事故；group-members 才有真实群态。
 */
const RosterTable: React.FC = () => {
  const {
    buckets,
    reportedTotal,
    fallbackDetected,
    isLoading,
    error,
    refetch: refetchRoster,
  } = useRoster();
  const onlineStatus = useAppStore((s) => s.onlineStatus);
  const [addVisible, setAddVisible] = useState(false);
  const [tab, setTab] = useState<'active' | 'offline'>('active');
  // fallback 告警条可手动关闭；关闭后本轮（组件存活期）不再提示 —— 单次提示、不刷条
  const [fallbackDismissed, setFallbackDismissed] = useState(false);

  const showFallback = fallbackDetected && !fallbackDismissed;
  const rows = tab === 'active' ? buckets.active : buckets.offline;

  const columns = [
    {
      colKey: 'name',
      title: '工人',
      width: 140,
      cell: ({ row }: { row: Worker }) => (
        <Space align="center" size={6}>
          <span style={{ fontWeight: 500 }}>{row.name}</span>
          {isProtectedRole(row.role) && (
            <Tag size="small" variant="light" theme="warning">
              保护
            </Tag>
          )}
        </Space>
      ),
    },
    {
      colKey: 'id',
      title: 'ID',
      width: 190,
      ellipsis: true,
    },
    {
      colKey: 'role',
      title: '角色',
      width: 90,
      cell: ({ row }: { row: Worker }) => (
        <Tag variant="outline" size="small">
          {row.role}
        </Tag>
      ),
    },
    {
      colKey: 'status',
      title: '状态',
      width: 100,
      cell: ({ row }: { row: Worker }) => {
        // G9 + Issue #5：在线态一律以心跳实测为准（名册 status 为登记态，恒 active）
        const live = onlineStatus[row.id];
        const online = live ? live.online : row.status !== 'offline';
        return <StatusBadge status={online ? 'online' : 'offline'} />;
      },
    },
    { colKey: 'platform', title: '平台', width: 110 },
    { colKey: 'desc', title: '描述', ellipsis: true },
    {
      colKey: 'lastActive',
      title: '最后活跃',
      width: 160,
      cell: ({ row }: { row: Worker }) => {
        const last = onlineStatus[row.id]?.lastSeen || row.lastActive;
        return last ? formatDateTime(last) : '-';
      },
    },
    {
      colKey: 'load',
      title: '负载',
      width: 100,
      cell: ({ row }: { row: Worker }) => (
        <span>
          {row.activeTasks || 0} / {row.maxConcurrency || '-'}
        </span>
      ),
    },
    {
      colKey: 'ops',
      title: '操作',
      width: 170,
      cell: ({ row }: { row: Worker }) => (
        <RosterRowActions worker={row} onDone={() => refetchRoster()} />
      ),
    },
  ];

  return (
    <Card bordered>
      {showFallback && (
        <Alert
          theme="warning"
          style={{ marginBottom: 12 }}
          title="动态花名册失效，当前显示兜底名单"
          message={
            `心跳真源（online-status）未覆盖名册全部成员，花名册可能已回落兜底名单（实测参考：群成员 ${reportedTotal} 人）。` +
            '请核对后以本页操作修正，或联系管理员检查 memory-store worker-roster 会话。'
          }
          close
          onClose={() => setFallbackDismissed(true)}
        />
      )}

      {error && (
        <Alert
          theme="error"
          style={{ marginBottom: 12 }}
          icon={<ErrorCircleIcon />}
          title="花名册加载失败"
          message={`${error}（写操作仍可尝试；若持续失败请检查「系统管理」中的 API 地址）`}
        />
      )}

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 8,
          fontSize: 12,
          color: 'var(--td-text-color-placeholder)',
          gap: 12,
        }}
      >
        <span>
          数据源 group-members（群态权威，含离线/踢出记录）· 在线态来自心跳实测（30s 刷新）
          {reportedTotal ? ` · 群成员合计 ${reportedTotal}` : ''}
        </span>
        <Space size={4}>
          <Button size="small" variant="text" icon={<RefreshIcon />} onClick={() => refetchRoster()}>
            刷新
          </Button>
          <Button
            size="small"
            theme="primary"
            icon={<AddIcon />}
            onClick={() => setAddVisible(true)}
          >
            新增工人
          </Button>
        </Space>
      </div>

      <Tabs value={tab} onChange={(v) => setTab(v as 'active' | 'offline')}>
        <TabPanel value="active" label={`在编 (${buckets.active.length})`} />
        <TabPanel value="offline" label={`离线 (${buckets.offline.length})`} />
      </Tabs>

      {isLoading ? (
        <div style={{ padding: 40, textAlign: 'center' }}>加载工人列表...</div>
      ) : (
        <Table
          data={rows}
          columns={columns}
          rowKey="id"
          hover
          stripe
          size="medium"
          empty={tab === 'active' ? '在编工人为空' : '离线工人为空'}
          // 分页依据用「过滤后长度」而非后端 total：实测 total 踢出后不下降
          pagination={{ defaultPageSize: 20, total: rows.length, showJumper: false }}
        />
      )}

      <div
        style={{
          marginTop: 8,
          fontSize: 12,
          color: 'var(--td-text-color-placeholder)',
        }}
      >
        保护角色（boss/owner）不提供删除入口；踢出为软删（置离线，可恢复），删除为彻底移除且不可撤销。
      </div>

      <RosterMemberDialog
        visible={addVisible}
        onClose={() => setAddVisible(false)}
        onSuccess={() => refetchRoster()}
      />
    </Card>
  );
};

/** F3: 经验卡阅读页（构建期内置，运行时零请求；真源 docs/casebook/frontend.md） */
const ExperienceCards: React.FC = () => {
  return (
    <div data-card-count={EXPERIENCE_CARDS.length}>
      <div style={{ fontSize: 12, color: 'var(--td-text-color-placeholder)', marginBottom: 12 }}>
        构建期内置 {EXPERIENCE_CARDS.length} 张前端经验卡 · 真源 docs/casebook/frontend.md
        （先改真源，再同步 src/config/experience-cards.ts）
      </div>
      {EXPERIENCE_CARDS.map((card) => (
        <Card key={card.no} bordered style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
            <span style={{ fontWeight: 600, fontSize: 15 }}>
              {card.no}. {card.title}
            </span>
            <Tag size="small" variant="light" theme="primary">{card.code}</Tag>
          </div>
          <div style={{ fontSize: 13, color: 'var(--td-text-color-secondary)', lineHeight: 1.9 }}>
            <div style={{ marginBottom: 6 }}>
              <span style={{ fontWeight: 600 }}>场景：</span>
              {card.scene}
            </div>
            <div>
              <span style={{ fontWeight: 600 }}>解法：</span>
              {card.solution}
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
};

export const WorkersPage: React.FC = () => {
  return (
    <div>
      <h2 style={{ margin: '0 0 16px 0', fontSize: 20 }}>三省六部</h2>
      <Tabs defaultValue="ministries" placement="top">
        <TabPanel value="ministries" label="朝廷编制">
          <MinistryBoard />
        </TabPanel>
        <TabPanel value="roster" label="在编工人">
          <RosterTable />
        </TabPanel>
        <TabPanel value="experience" label="经验卡">
          <ExperienceCards />
        </TabPanel>
      </Tabs>
    </div>
  );
};
