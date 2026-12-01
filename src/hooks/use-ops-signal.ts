// ============================================================
// Worker Dashboard v5 — 运维信号巡检 Hook（G1 缺口检测 · 只读）
// ============================================================
// 职责：低频「巡检」而非高频「轮询」—— 这是治理面观测，不追实时。
//   1. refetchInterval 5 分钟（与 relay 审计写入节奏相当，避免密集打网关）；
//   2. refetchIntervalInBackground:false —— 页面隐藏即暂停（沿项目既有约定）；
//   3. 巡检不可用（available:false）与"0 条缺口"在返回值里语义分开，
//      由 UI 负责区分渲染，Hook 不替 UI 做乐观假设。
// ============================================================

import { useQuery } from '@tanstack/react-query';
import { fetchOpsSignalScan, clampHours } from '@services/ops-signal';
import { OPS_SIGNAL_DEFAULT_HOURS } from '@config/ops-signal-rules';
import type { OpsSignalScan } from '@app-types/index';

export interface UseOpsSignalOptions {
  /** 巡检窗口（小时），缺省 24，上限 168（服务端硬限） */
  hours?: number;
  /** 是否启用（关闭时不发请求，零开销） */
  enabled?: boolean;
  /** 巡检间隔（毫秒），默认 5 分钟 */
  intervalMs?: number;
}

export interface UseOpsSignalResult {
  scan?: OpsSignalScan;
  /** 信号源是否可用（false 时 UI 必须渲染"巡检不可用"，不得显示 0 条） */
  available: boolean;
  /** 巡检是否在进行（首次加载） */
  isLoading: boolean;
  isError: boolean;
  error?: string;
  /** 手动立即巡一轮 */
  scanNow: () => void;
  /** 上次巡检时间（epoch ms，UI 用 formatDateTime 转北京时间） */
  scannedAt?: number;
  /** 当前窗口（小时，已夹紧） */
  hours: number;
}

export function useOpsSignal(options: UseOpsSignalOptions = {}): UseOpsSignalResult {
  const hours = clampHours(options.hours ?? OPS_SIGNAL_DEFAULT_HOURS);
  const enabled = options.enabled ?? true;
  const intervalMs = options.intervalMs ?? 5 * 60 * 1000;

  const query = useQuery<OpsSignalScan>({
    queryKey: ['ops-signal', hours],
    queryFn: () => fetchOpsSignalScan({ hours }),
    enabled,
    refetchInterval: intervalMs,
    refetchIntervalInBackground: false,
    staleTime: 60_000,
  });

  return {
    scan: query.data,
    // 数据未到时**不算可用**：没拿到数就是没拿到数（CASEBOOK frontend #8 口径）
    available: Boolean(query.data?.available),
    isLoading: query.isLoading,
    isError: query.isError,
    error:
      query.data?.error ||
      (query.error instanceof Error ? query.error.message : undefined),
    scanNow: () => {
      void query.refetch();
    },
    scannedAt: query.dataUpdatedAt || undefined,
    hours,
  };
}
