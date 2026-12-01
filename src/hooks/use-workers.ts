// ============================================================
// Worker Dashboard v5 — 工人数据 Hook
// G9: 保证「在编工人」实时性 ——
//   meta(名册) 30s + online-status(真实在线/最后活跃,与看板页共享缓存) 30s
//   + load(真实任务负载) 15s，三源合并输出；页面隐藏时暂停轮询。
// ============================================================

import { useQuery } from '@tanstack/react-query';
import { initApi, dashboardApi } from '@services/api';
import { useAppStore } from '@stores/app-store';
import { useEffect, useMemo } from 'react';
import type { Worker } from '@types/index';

export function useWorkers() {
  const setRoster = useAppStore((s) => s.setRoster);
  const setOnlineStatus = useAppStore((s) => s.setOnlineStatus);

  // meta action 返回完整花名册（含 name/role/desc/platform 等静态档案），
  // 注意其中 status 为名册登记态（写死 active），不可作为在线依据
  const metaQuery = useQuery({
    queryKey: ['meta'],
    queryFn: () => initApi.meta(),
    refetchInterval: 30000,
    staleTime: 10000,
  });

  // G9: 真实在线状态（谁真的在心跳）——与看板页共享 ['online-status'] 缓存
  const onlineStatusQuery = useQuery({
    queryKey: ['online-status'],
    queryFn: () => dashboardApi.getOnlineStatus(),
    refetchInterval: 30000,
    refetchIntervalInBackground: false,
  });

  // G9: 真实任务负载（pending/processing/maxConcurrent）
  const loadQuery = useQuery({
    queryKey: ['load'],
    queryFn: () => dashboardApi.getLoad(),
    refetchInterval: 15000,
    staleTime: 5000,
  });

  useEffect(() => {
    if (metaQuery.data?.success && metaQuery.data.data?.roster) {
      setRoster(metaQuery.data.data.roster as Worker[]);
    }
  }, [metaQuery.data, setRoster]);

  // 在线状态同步到全局 store（worker-card / status 列消费）
  useEffect(() => {
    if (onlineStatusQuery.data?.success && onlineStatusQuery.data.data) {
      setOnlineStatus(onlineStatusQuery.data.data as Record<string, { online: boolean; lastSeen: string }>);
    }
  }, [onlineStatusQuery.data, setOnlineStatus]);

  // G9: 三源合并 —— 名册为底，负载(真实 pending/processing/上限)与在线状态(在线/最后活跃)覆盖
  const workers = useMemo<Worker[]>(() => {
    const roster = (metaQuery.data?.success ? metaQuery.data.data?.roster : null) as Worker[] | undefined;
    if (!roster) return [];
    const loadRows = (loadQuery.data?.success ? loadQuery.data.data : null) as Worker[] | undefined;
    const loadMap = new Map((loadRows || []).map((w) => [w.id, w]));
    const statusMap = (onlineStatusQuery.data?.success ? onlineStatusQuery.data.data : null) as
      | Record<string, { online: boolean; lastSeen: string }>
      | undefined;
    return roster.map((w) => {
      const l = loadMap.get(w.id);
      const live = statusMap?.[w.id];
      return {
        ...w,
        ...(l ? { activeTasks: l.activeTasks, pendingTasks: l.pendingTasks, maxConcurrency: l.maxConcurrency || w.maxConcurrency } : {}),
        lastActive: live?.lastSeen || w.lastActive,
      };
    });
  }, [metaQuery.data, loadQuery.data, onlineStatusQuery.data]);

  return {
    workers,
    loadData: loadQuery.data?.success ? loadQuery.data.data : null,
    onlineStatus: (onlineStatusQuery.data?.success ? onlineStatusQuery.data.data : null) as
      | Record<string, { online: boolean; lastSeen: string }>
      | undefined,
    onlineUpdatedAt: onlineStatusQuery.dataUpdatedAt,
    isLoading: metaQuery.isLoading,
    refetch: () => {
      metaQuery.refetch();
      onlineStatusQuery.refetch();
      loadQuery.refetch();
    },
  };
}
