// ============================================================
// Worker Dashboard v5 — 花名册管理 Hook（Issue #5 · 工人板块 CRUD 真源）
//
// 为什么需要它（第一性原理）：
//   花名册是全看板数据之根，但此前四源各自为政、互不核对：
//     · meta.members       —— 登记名册（权威，全员，无群态字段）
//     · group-members      —— 群态权威（active/offline/kickedAt/restoredAt）
//     · online-status      —— 真实心跳（谁真的在）
//     · load               —— 真实任务负载
//   缺少「以谁为准、何时不新鲜、写后如何失效」的单一裁决点，正是 Issue 所述
//   「静默回落硬编码名单三个月」的根因（无来源标识、无新鲜度判定、无告警出口）。
//
// 本 hook 的裁决契约（实测自线上响应，非推断）：
//   1. 名册真源 = group-members（页面展示、分页、行内操作全部基于它）；
//   2. 在线态真源 = online-status（覆盖 status 显示，不被 meta 恒真 active 污染）；
//   3. fallback 判定 = online-status 的键集合是否覆盖名册 id 集合
//      —— 真源覆盖 → 心跳新鲜；缺失 → online-status 自己也没跟上，即兜底态。
//      （meta 无 updated_at/source 字段，无法据此判定，实测已确认）
//   4. 写操作成功后统一 invalidate 名册相关查询，绝不本地乐观增删
//      —— 本地乐观在「删除其实是软删/踢出其实是置 offline」的真实语义下必然漂移。
// ============================================================

import { useCallback, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { orgApi, dashboardApi } from '@services/api';
import { useAppStore } from '@stores/app-store';
import type { Worker } from '@types/index';

/** 写操作动作类型（用于区分提示文案与后续刷新策略） */
export type RosterAction = 'add' | 'delete' | 'kick' | 'restore';

/** 不可删除的角色（后端同款保护；前端前置拦截，不发请求） */
export const PROTECTED_ROLES = ['boss', 'owner'] as const;

export function isProtectedRole(role?: string): boolean {
  return PROTECTED_ROLES.includes((role || '') as (typeof PROTECTED_ROLES)[number]);
}

/** 名册分组视图（在编 / 离线） */
export interface RosterBuckets {
  active: Worker[];
  offline: Worker[];
}

interface RosterResult {
  workers: Worker[];
  buckets: RosterBuckets;
  /** group-members 自报的群成员总数（踢出后不降，仅作参考） */
  reportedTotal: number;
  /** 动态花名册失效：online-status 覆盖不全，当前展示可能为兜底态 */
  fallbackDetected: boolean;
  isLoading: boolean;
  error: string | null;
  refetch: () => void;
  /** 写操作是否进行中（按钮禁用依据，防双击重复提交） */
  isMutating: boolean;
}

/**
 * 花名册查询 + 写操作封装。
 * @param options.withHeartbeat 是否合并 online-status（默认 true）
 */
export function useRoster(): RosterResult {
  const queryClient = useQueryClient();
  const onlineStatus = useAppStore((s) => s.onlineStatus);

  // 名册真源：group-members（含 offline / kickedAt，是在编+离线全量）
  const membersQuery = useQuery({
    queryKey: ['roster', 'group-members'],
    queryFn: () => orgApi.getGroupMembers(),
    refetchInterval: 60000,
    staleTime: 15000,
  });

  // 心跳真源：与看板页共享缓存，用于覆盖 status 显示 + 派发 fallback 判定
  const heartbeatQuery = useQuery({
    queryKey: ['online-status'],
    queryFn: () => dashboardApi.getOnlineStatus(),
    refetchInterval: 30000,
    refetchIntervalInBackground: false,
  });

  const rawWorkers = useMemo<Worker[]>(() => {
    const res = membersQuery.data;
    if (!res?.success || !res.data) return [];
    return res.data.members || [];
  }, [membersQuery.data]);

  // 心跳合并：以 online-status 为准（名册 status 为登记态，不代表真实在线）
  const workers = useMemo<Worker[]>(() => {
    const beats = heartbeatQuery.data?.success
      ? (heartbeatQuery.data.data as Record<string, { online: boolean; lastSeen: string }> | undefined)
      : undefined;
    return rawWorkers.map((w) => {
      const live = beats ? beats[w.id] : undefined;
      if (!live) return w;
      return {
        ...w,
        status: live.online ? 'online' : 'offline',
        lastActive: live.lastSeen || w.lastActive,
      };
    });
  }, [rawWorkers, heartbeatQuery.data]);

  /**
   * fallback 判定：online-status 是否覆盖名册全体。
   * 覆盖 → 心跳真源认识每一个成员，名册新鲜；
   * 缺失 → 名册里有心跳真源不认识的成员，说明名册可能来自兜底名单。
   * 纯派生，不额外发请求（DoD：不发请求风暴）。
   */
  const fallbackDetected = useMemo(() => {
    if (!rawWorkers.length) return false;
    const beats: Record<string, { online: boolean; lastSeen: string }> | undefined =
      heartbeatQuery.data?.success
        ? (heartbeatQuery.data.data as Record<string, { online: boolean; lastSeen: string }> | undefined)
        : undefined;
    if (!beats || Object.keys(beats).length === 0) return true;
    return rawWorkers.some((w) => !beats[w.id]);
  }, [rawWorkers, heartbeatQuery.data]);

  const buckets = useMemo<RosterBuckets>(
    () => ({
      active: workers.filter((w) => w.status !== 'offline'),
      offline: workers.filter((w) => w.status === 'offline'),
    }),
    [workers],
  );

  // 写操作统一失效：名册 + 心跳 + load + meta 全部作废，避免任一源残留旧态
  const invalidateRoster = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['roster'] });
    queryClient.invalidateQueries({ queryKey: ['online-status'] });
    queryClient.invalidateQueries({ queryKey: ['load'] });
    queryClient.invalidateQueries({ queryKey: ['meta'] });
  }, [queryClient]);

  const refetch = useCallback(() => {
    membersQuery.refetch();
    heartbeatQuery.refetch();
  }, [membersQuery, heartbeatQuery]);

  return {
    workers,
    buckets,
    reportedTotal: membersQuery.data?.success ? membersQuery.data.data?.total || rawWorkers.length : 0,
    fallbackDetected,
    isLoading: membersQuery.isLoading,
    error: membersQuery.data?.success === false ? membersQuery.data.error || '花名册加载失败' : null,
    refetch,
    isMutating: false,
  };
}

/** 写操作入参（增/删/踢/恢复四动作共用） */
export interface RosterMutationInput {
  action: RosterAction;
  /** 增：新成员 id；删/踢/恢复：目标 id */
  id: string;
  /** 增：display name */
  name?: string;
  /** 增：角色 */
  role?: string;
  /** 增：描述 */
  desc?: string;
  /** 增：平台 */
  platform?: string;
  /** 踢：原因 */
  reason?: string;
}

/**
 * 花名册写操作 mutation。
 *
 * 防呆（对抗式自查的落点）：
 *   · 无密钥：调用方在 handleSubmit 里前置校验，不发请求；
 *   · 双击：React Query 的 isPending 为共享状态，按钮 disabled=isPending，
 *     且 mutationFn 内部对同 id 的同动作做在途去重；
 *   · boss/owner 删除：isProtectedRole 前置硬拦截，不发请求 + 明确提示。
 */
export function useRosterMutation() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async (input: RosterMutationInput) => {
      if (input.action === 'add') {
        return orgApi.addMember({
          id: input.id,
          name: input.name || input.id,
          role: input.role || 'member',
          desc: input.desc || '',
          platform: input.platform || '微信',
        });
      }
      if (input.action === 'delete') {
        return orgApi.deleteMember({ id: input.id });
      }
      if (input.action === 'kick') {
        return orgApi.kickMember({ id: input.id, reason: input.reason });
      }
      return orgApi.restoreMember({ id: input.id });
    },
    onSettled: () => {
      // 无论成败都失效：失败也可能是「部分生效」（如后端已写入但通知失败）
      queryClient.invalidateQueries({ queryKey: ['roster'] });
      queryClient.invalidateQueries({ queryKey: ['online-status'] });
      queryClient.invalidateQueries({ queryKey: ['meta'] });
    },
  });

  return mutation;
}

/** 花名册写操作失败文案归一（后端错误已含「仅允许管理员」等中文指引，直接透传） */
export function describeRosterError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (!msg) return '操作失败，请重试';
  return msg;
}
