#!/bin/bash
# 僵尸 stage 检测单测（mock cnb CLI，不触网）
# 场景（阈值 SILENT_STAGE_MIN=30，即 1800s）：
#   A running stage 超阈值 + 日志静默 70 分钟 → 命中告警（回归事故 sn cnb-f2o-1k1m3qerr）
#   B running stage 超阈值 + 日志活跃（刚刚有输出） → 不报
#   C running stage 未超阈值 → 不拉日志不报
#   D 构建整体非 running（success/error） → 直接跳过
#   E running stage 超阈值但日志无时间戳 → 无证据不误报
#
# 用法：SILENT_STAGE_MIN=30 bash scripts/tests/test_watchdog_silent_stage.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }

MOCK_BIN="$(mktemp -d)"
trap 'rm -rf "$MOCK_BIN"' EXIT

NOW_EPOCH="$(date -u +%s)"
TS_ACTIVE="$(date -u -d "@$(( NOW_EPOCH - 120 ))" '+%Y-%m-%d %H:%M:%S')"   # 2 分钟前（活跃）
TS_STALE="$(date -u -d "@$(( NOW_EPOCH - 4200 ))" '+%Y-%m-%d %H:%M:%S')"  # 70 分钟前（静默）

cat > "$MOCK_BIN/cnb" <<'MOCK'
#!/bin/bash
# 由环境变量控制：MOCK_BUILD_STATUS（构建整体状态）/ MOCK_DURATION_MS（running stage 时长）/
#                MOCK_LOG_TS（日志时间戳，空 = 无时间戳日志）
case "$*" in
  *"list-issue-comments"*verbose*)
    printf '{"data":[{"id":"1","body":"wake","statuses":{"npc":[{"context":{"sn":"cnb-mock-sn"}}]}}]}\n' ;;
  *"list-pull-comments"*verbose*)
    printf '{"data":[{"id":"1","body":"wake","statuses":{"npc":[{"context":{"sn":"cnb-mock-sn"}}]}}]}\n' ;;
  *"build get-build-stage"*)
    if [ -n "${MOCK_LOG_TS:-}" ]; then
      printf '{"status":200,"data":{"duration":100,"content":["Master[agent] %s [agent] started","some log line without ts"]}}\n' "${MOCK_LOG_TS}"
    else
      printf '{"status":200,"data":{"duration":100,"content":["no timestamp at all"]}}\n'
    fi ;;
  *"build get-build-status"*verbose*)
    printf '{"status":200,"data":{"status":"%s","pipelinesStatus":{"cnb-mock-sn-001":{"id":"cnb-mock-sn-001","status":"%s","stages":[{"status":"success","id":"prepare","duration":100},{"status":"running","id":"stage-0","name":"刑部自动审查","duration":%s},{"status":"skipped","id":"debugDetection","duration":0}]}}}}\n' \
      "${MOCK_BUILD_STATUS:-running}" "${MOCK_BUILD_STATUS:-running}" "${MOCK_DURATION_MS:-5400000}" ;;
  *"build get-build-status"*)
    printf '{"status":200,"data":{"status":"%s"}}\n' "${MOCK_BUILD_STATUS:-running}" ;;
  *) exit 0 ;;
esac
MOCK
chmod +x "$MOCK_BIN/cnb"
export PATH="$MOCK_BIN:$PATH"

export SILENT_STAGE_MIN=30
WATCHDOG_LIB_ONLY=1 source "$ROOT/scripts/watchdog.sh"

echo "▶ silent_seconds"
f="$(mktemp)"
printf 'line1\nMaster[agent] %s started\n' "$TS_STALE" > "$f"
got="$(silent_seconds "$f")"
[ -n "$got" ] && [ "$got" -ge 4000 ] && [ "$got" -le 4400 ] && ok "静默秒数计算正确（$got）" || bad "静默秒数异常（$got）"
printf 'no timestamp\n' > "$f"
silent_seconds "$f" >/dev/null 2>&1 && bad "无时间戳应返回非 0" || ok "无时间戳安全失败"
: > "$f"
silent_seconds "$f" >/dev/null 2>&1 && bad "空文件应返回非 0" || ok "空文件安全失败"
rm -f "$f"

echo "▶ check_target_silent_stage"
out="$(MOCK_BUILD_STATUS=running MOCK_DURATION_MS=5400000 MOCK_LOG_TS="$TS_STALE" check_target_silent_stage x/y issue 1 || true)"
case "$out" in
  *"cnb-mock-sn"*"刑部自动审查"*"疑似平台调度层卡死"*) ok "A 超阈值+日志静默 → 命中告警（含 stage 名/sn/处置建议）" ;;
  *) bad "A 应命中告警（实际：$out）" ;;
esac

out="$(MOCK_BUILD_STATUS=running MOCK_DURATION_MS=5400000 MOCK_LOG_TS="$TS_ACTIVE" check_target_silent_stage x/y issue 1 || true)"
[ -z "$out" ] && ok "B 超阈值但日志活跃 → 不报" || bad "B 不应告警（实际：$out）"

out="$(MOCK_BUILD_STATUS=running MOCK_DURATION_MS=600000 MOCK_LOG_TS="$TS_STALE" check_target_silent_stage x/y issue 1 || true)"
[ -z "$out" ] && ok "C running 未超阈值 → 不报" || bad "C 不应告警（实际：$out）"

out="$(MOCK_BUILD_STATUS=success MOCK_DURATION_MS=5400000 MOCK_LOG_TS="$TS_STALE" check_target_silent_stage x/y issue 1 || true)"
[ -z "$out" ] && ok "D 构建整体非 running → 跳过" || bad "D 不应告警（实际：$out）"
out="$(MOCK_BUILD_STATUS=error MOCK_DURATION_MS=5400000 MOCK_LOG_TS="$TS_STALE" check_target_silent_stage x/y issue 1 || true)"
[ -z "$out" ] && ok "D 构建 error → 跳过（归构建失败检查项管）" || bad "D error 不应告警（实际：$out）"

out="$(MOCK_BUILD_STATUS=running MOCK_DURATION_MS=5400000 MOCK_LOG_TS="" check_target_silent_stage x/y issue 1 || true)"
[ -z "$out" ] && ok "E 日志无时间戳 → 无证据不误报" || bad "E 不应告警（实际：$out）"

echo
printf '结果：PASS=%d FAIL=%d\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
