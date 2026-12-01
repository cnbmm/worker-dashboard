// ============================================================
// Worker Dashboard v5 — 看板数据 Hook
// ============================================================

import { useQuery } from '@tanstack/react-query';
import { dashboardApi } from '@services/api';
import { useAppStore } from '@stores/app-store';
import { useEffect } from 'react';

export function useDashboardData() {
  const setOnlineStatus = useAppStore((s) => s.setOnlineStatus);
  const setRoster = useAppStore((s) => s.setRoster);

  const dashboardQuery = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => dashboardApi.getDashboard(),
    refetchInterval: 10000,
  });

  const onlineStatusQuery = useQuery({
    queryKey: ['online-status'],
    queryFn: () => dashboardApi.getOnlineStatus(),
    // P-03: 该接口实测 4s+（后端串行 upstream 查询），5s 轮询属放大攻击面；
    // 降频至 30s，且页面隐藏时暂停（refetchIntervalInBackground 默认 false，显式声明）
    refetchInterval: 30000,
    refetchIntervalInBackground: false,
  });

  // 同步在线状态到 store
  useEffect(() => {
    if (onlineStatusQuery.data?.success && onlineStatusQuery.data.data) {
      setOnlineStatus(onlineStatusQuery.data.data as Record<string, { online: boolean; lastSeen: string }>);
    }
  }, [onlineStatusQuery.data, setOnlineStatus]);

  // 同步 roster 到 store（从 dashboard 数据中提取）
  useEffect(() => {
    if (dashboardQuery.data?.success && dashboardQuery.data.data?.workers) {
      setRoster(dashboardQuery.data.data.workers);
    }
  }, [dashboardQuery.data, setRoster]);

  return {
    dashboard: dashboardQuery.data?.success ? dashboardQuery.data.data : null,
    isLoading: dashboardQuery.isLoading,
    isError: dashboardQuery.isError,
    error: dashboardQuery.error,
    refetch: dashboardQuery.refetch,
  };
}
