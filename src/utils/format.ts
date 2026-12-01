// ============================================================
// Worker Dashboard v5 — 格式化工具函数
// ============================================================

import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

// 工人集群统一时区：北京时间（UTC+8）
// 无论访问者身处哪个时区，群聊/任务/告警时间均按北京时间显示
export const CLUSTER_TZ = 'Asia/Shanghai';

/** 格式化相对时间（如 "3分钟前"），按北京时间基准计算 */
export function formatRelativeTime(isoString: string): string {
  return dayjs.tz(isoString, CLUSTER_TZ).fromNow();
}

/** 格式化日期时间（北京时间） */
export function formatDateTime(isoString: string, format = 'YYYY-MM-DD HH:mm:ss'): string {
  return dayjs.tz(isoString, CLUSTER_TZ).format(format);
}

/** 格式化日期（北京时间） */
export function formatDate(isoString: string): string {
  return dayjs.tz(isoString, CLUSTER_TZ).format('YYYY-MM-DD');
}

/** 格式化时间（北京时间） */
export function formatTime(isoString: string): string {
  return dayjs.tz(isoString, CLUSTER_TZ).format('HH:mm:ss');
}

/** 格式化时分（北京时间，如 "14:05"），用于群聊消息气泡 */
export function formatHourMinute(isoString: string): string {
  return dayjs.tz(isoString, CLUSTER_TZ).format('HH:mm');
}

/** 截断文本 */
export function truncate(text: string, maxLength: number, suffix = '...'): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength) + suffix;
}

/** 计算百分比 */
export function percent(value: number, total: number, decimals = 0): string {
  if (total === 0) return '0%';
  return ((value / total) * 100).toFixed(decimals) + '%';
}
