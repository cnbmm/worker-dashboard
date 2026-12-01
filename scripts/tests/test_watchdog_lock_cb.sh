#!/bin/bash
# T-023 补验收项单测：check_target_lock 将 CodeBuddy 纳入监正锁巡检（巡检项3 任务卡死）
#   场景：开发宽阈值（LOCK_TIMEOUT_DEV=3600s）下，CodeBuddy 运行锁超时 → 输出
#         「CodeBuddy执行锁超时」；未超时 → 不输出。并校验兵/工部 label 与「空锁不误报」。
#   注：本用例同时钉死 check_target_lock 极性回归——曾因 `if lock_active` 极性反转，
#        导致「运行中未超时」反被误报「超时」、真超时反静默（T-008 起预存缺陷，T-023 修复）。
#
# 用法：bash scripts/tests/test_watchdog_lock_cb.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }
assert_contains() { # assert_contains <needle> <haystack> <用例名>
  case "$2" in *"$1"*) ok "$3" ;; *) bad "$3（未含 '$1'，实得='$2'）" ;; esac
}
assert_not_contains() { # assert_not_contains <needle> <haystack> <用例名>
  case "$2" in *"$1"*) bad "$3（不应含 '$1'，实得='$2'）" ;; *) ok "$3" ;; esac
}
assert_empty() { # assert_empty <str> <用例名>
  [ -z "$1" ] && ok "$2" || bad "$2（应为空，实得='$1'）"
}

# check_target_lock → lock_expired → lock_active → last_lock_at（走 cnb 评论）。触网路径 mock 隔离：
# 覆写 last_lock_at 按「前缀:运行中/完成」路由时间戳，不触网。
WATCHDOG_LIB_ONLY=1 source "$ROOT/scripts/watchdog.sh"

NOW="$(date -u +%s)"
ISO() { date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ; }
T_STALE=$((NOW - 7200))   # 远超 DEV 阈值 3600s → 超时
T_RECENT=$((NOW - 60))    # 远未到阈值 → 持锁不超时

last_lock_at() { # 覆写：repo target_type target prefix kind
  local prefix="$4" kind="$5"
  case "${MOCK_CB_LOCK:-}:${prefix}:${kind}" in
    cb_stale:CodeBuddy:运行中)   ISO "$T_STALE" ;;
    cb_stale:CodeBuddy:完成)     : ;;
    cb_recent:CodeBuddy:运行中)  ISO "$T_RECENT" ;;
    cb_recent:CodeBuddy:完成)    : ;;
    eng_stale:工:运行中)         ISO "$T_STALE" ;;
    eng_stale:工:完成)           : ;;
    eng_recent:工:运行中)        ISO "$T_RECENT" ;;
    eng_recent:工:完成)          : ;;
    ministry_stale:吏:运行中)    ISO "$T_STALE" ;;
    ministry_stale:吏:完成)      : ;;
  esac
}

echo "▶ check_target_lock：CodeBuddy 运行锁超时（DEV 宽阈值 3600s）"
export MOCK_CB_LOCK=cb_stale
out="$(check_target_lock x/y issue 1)"
assert_contains "CodeBuddy执行锁超时（>3600s）" "$out" "CodeBuddy 超时 → 告警「CodeBuddy执行锁超时」"
assert_not_contains "CodeBuddy部" "$out" "label 复用三元规避「CodeBuddy部」误输出"
assert_not_contains "吏部执行锁超时" "$out" "其余无锁角色不被空锁误报"

echo "▶ check_target_lock：CodeBuddy 未超时（<3600s）→ 不告警"
export MOCK_CB_LOCK=cb_recent
out="$(check_target_lock x/y issue 1)"
assert_not_contains "CodeBuddy执行锁超时" "$out" "CodeBuddy 未超时不误告警"

echo "▶ check_target_lock：兵/工 仍走「部」label，超时告警、未超时不告"
export MOCK_CB_LOCK=eng_stale
out="$(check_target_lock x/y issue 1)"
assert_contains "工部执行锁超时（>3600s）" "$out" "工部 DEV 锁超时 → 告警「工部」"
export MOCK_CB_LOCK=eng_recent
out="$(check_target_lock x/y issue 1)"
assert_not_contains "执行锁超时" "$out" "工部未超时不误报"

echo "▶ Issue #144 口径钉死：运行锁超时（任务时长上限）不随检测延迟压缩，仍 1800/3600s"
export MOCK_CB_LOCK=ministry_stale
out="$(check_target_lock x/y issue 1)"
assert_contains "吏部执行锁超时（>1800s）" "$out" "吏部常规锁超时 → 告警「吏部」"
assert_not_contains "CodeBuddy执行锁超时" "$out" "吏部超时不误报 CodeBuddy"

echo "▶ 极性回归：空锁（无任何运行中记录）→ 不误报卡死"
export MOCK_CB_LOCK=none
out="$(check_target_lock x/y issue 1)"
assert_empty "$out" "全部空锁 → 无任何「执行锁超时」误报"

echo
echo "结果：通过 $PASS / 失败 $FAIL"
[ "$FAIL" -eq 0 ]
