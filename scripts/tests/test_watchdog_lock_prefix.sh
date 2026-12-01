#!/bin/bash
# T-044-A2 回归单测：运行锁前缀 bug（watchdog⑨ fold · Issue #194）
#   背景：last_lock_at 用 `${prefix}状态: ${kind}` 做 body contains 匹配，而六部实发锁文本
#   带「部」（「兵部状态: 运行中」），prefix 循环却用单字（吏/户/礼/兵/刑/工）→ 拼出
#   「兵状态: 运行中」永远匹配不上真实「兵部状态: 运行中」→ 巡检⑧b/⑤b 误判断链/磨洋工
#   （本次 09:41 误告警根因）。修复：lock_prefix 把六部单字补「部」，使匹配命中真实带部锁文本。
#   本用例钉死：真实带部锁文本须被 check_target_slack / check_target_lock 正确识别，
#   且太子/监正/CodeBuddy 等全名前缀不受影响。
#
# 用法：bash scripts/tests/test_watchdog_lock_prefix.sh
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WATCHDOG_LIB_ONLY=1 source "$ROOT/scripts/watchdog.sh"
PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }
NOW=$(date -u +%s)
ISO_7M_AGO=$(date -u -d "@$((NOW-420))"   +%Y-%m-%dT%H:%M:%SZ)
ISO_12M_AGO=$(date -u -d "@$((NOW-720))"  +%Y-%m-%dT%H:%M:%SZ)
ISO_16M_AGO=$(date -u -d "@$((NOW-960))"  +%Y-%m-%dT%H:%M:%SZ)
ISO_20M_AGO=$(date -u -d "@$((NOW-1200))" +%Y-%m-%dT%H:%M:%SZ)
ISO_35M_AGO=$(date -u -d "@$((NOW-2100))" +%Y-%m-%dT%H:%M:%SZ)
ISO_40M_AGO=$(date -u -d "@$((NOW-2400))" +%Y-%m-%dT%H:%M:%SZ)

echo "▶ lock_prefix 规范化"
[ "$(lock_prefix 兵)" = "兵部" ] && ok "lock_prefix 兵 → 兵部" || bad "lock_prefix 兵"
[ "$(lock_prefix 刑)" = "刑部" ] && ok "lock_prefix 刑 → 刑部" || bad "lock_prefix 刑"
[ "$(lock_prefix CodeBuddy)" = "CodeBuddy" ] && ok "lock_prefix CodeBuddy → CodeBuddy(不加部)" || bad "lock_prefix CodeBuddy"
[ "$(lock_prefix 监正)" = "监正" ] && ok "lock_prefix 监正 → 监正(不加部)" || bad "lock_prefix 监正"
[ "$(lock_prefix 尚书)" = "尚书" ] && ok "lock_prefix 尚书 → 尚书(不加部)" || bad "lock_prefix 尚书"

echo "▶ 修复前缺陷场景回归：真实六部带部锁文本须被正确识别"
# 场景1：兵部发真实带部锁「兵部状态: 运行中」20 分钟前、零产出 → check_target_slack 应命中磨洋工
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_20M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(兵部)"},body:"兵部状态: 运行中",created_at:$r}]}'
  fi
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -n "$out" ] && ok "真实带部锁「兵部状态」20min零产出 → 磨洋工命中（修复前缺陷）" || bad "带部锁未识别，磨洋工漏报（bug 未修复）：$out"

# 场景2：刑部真实带部锁「刑部状态: 运行中」40 分钟前 → check_target_lock 应判卡死（超 30min 常规锁）
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_40M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(刑部)"},body:"刑部状态: 运行中",created_at:$r}]}'
  fi
}
out="$(check_target_lock xgzwlkj/npcteam issue 42 || true)"
case "$out" in *"刑部执行锁超时"*) ok "真实带部锁「刑部状态」40min → 卡死告警命中" ;; *) bad "带部锁卡死未识别：$out" ;; esac

# 场景3：太子（非六部，锁文本不带部）不受影响——未超时不误报
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_7M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(太子)"},body:"太子状态: 运行中",created_at:$r}]}'
  fi
}
out="$(check_target_lock xgzwlkj/npcteam issue 42 || true)"
[ -z "$out" ] && ok "太子锁 7min 未超时 → 不误报卡死" || bad "太子锁误报：$out"

# 场景4：CodeBuddy 带锁 40 分钟（DEV 60min 未超时）→ 不误报卡死（CodeBuddy 全名非六部，不加部）
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_40M_AGO" '{data:[{author:{username:"CodeBuddy"},body:"CodeBuddy状态: 运行中",created_at:$r}]}'
  fi
}
out="$(check_target_lock xgzwlkj/npcteam issue 42 || true)"
case "$out" in *"CodeBuddy"*) bad "CodeBuddy 40min(<60min DEV) 不应报卡死：$out" ;; *) ok "CodeBuddy 40min 未超 DEV 阈值 → 不误报" ;; esac

# 场景5：工部带部锁完成收尾（运行中 20min、完成 16min）→ 磨洋工不命中（已完成释放）
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_20M_AGO" --arg a "$ISO_16M_AGO" '{data:[
      {author:{username:"xgzwlkj/npcteam(工部)"},body:"工部状态: 运行中",created_at:$r},
      {author:{username:"xgzwlkj/npcteam(工部)"},body:"工部状态: 完成",created_at:$a}]}'
  fi
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -z "$out" ] && ok "工部带部锁已完成(完成在后) → 磨洋工不命中" || bad "已完成仍命中：$out"

unset -f cnb
echo
echo "结果：PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
