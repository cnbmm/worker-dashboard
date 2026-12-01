#!/bin/bash
# watchdog.sh 磨洋工巡检（⑤b）单测
# 覆盖 check_target_slack：
#   命中：锁未超时且持锁后评论区零产出超 N 轮
#   排除：有产出 / 锁已超时（归巡检项 3）/ 已完成收尾 / 未到轮数 / 去重宽限
#
# 用法：bash scripts/tests/test_watchdog_slacker.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

WATCHDOG_LIB_ONLY=1 source "$ROOT/scripts/watchdog.sh"

PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }

NOW=$(date -u +%s)
# Issue #144 检测延迟压缩后阈值：常规 2 轮=10min、兵/工 3 轮=15min；锁上限维持 30/60min
ISO_6M_AGO=$(date -u -d "@$((NOW-360))"   +%Y-%m-%dT%H:%M:%SZ)
ISO_7M_AGO=$(date -u -d "@$((NOW-420))"   +%Y-%m-%dT%H:%M:%SZ)
ISO_12M_AGO=$(date -u -d "@$((NOW-720))"  +%Y-%m-%dT%H:%M:%SZ)
ISO_13M_AGO=$(date -u -d "@$((NOW-780))"  +%Y-%m-%dT%H:%M:%SZ)
ISO_16M_AGO=$(date -u -d "@$((NOW-960))"  +%Y-%m-%dT%H:%M:%SZ)
ISO_20M_AGO=$(date -u -d "@$((NOW-1200))" +%Y-%m-%dT%H:%M:%SZ)
ISO_25M_AGO=$(date -u -d "@$((NOW-1500))" +%Y-%m-%dT%H:%M:%SZ)
ISO_35M_AGO=$(date -u -d "@$((NOW-2100))" +%Y-%m-%dT%H:%M:%SZ)
ISO_40M_AGO=$(date -u -d "@$((NOW-2400))" +%Y-%m-%dT%H:%M:%SZ)
ISO_50M_AGO=$(date -u -d "@$((NOW-3000))" +%Y-%m-%dT%H:%M:%SZ)

echo "▶ check_target_slack 磨洋工判定"

# 场景1：常规角色 12 分钟前锁「运行中」，此后零评论 → 命中（默认 2 轮=10min 已过，30min 锁未超时）
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_25M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(吏部)"},body:"吏部状态: 运行中",created_at:$r}]}'
  fi
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -n "$out" ] && ok "吏部锁12min+零产出 → 命中(默认2轮)：$out" || bad "锁12min+零产出应命中"

# 场景2：锁 12 分钟，但 6 分钟前有回奏（有产出）→ 不命中
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_12M_AGO" --arg a "$ISO_6M_AGO" '{data:[
      {author:{username:"xgzwlkj/npcteam(吏部)"},body:"吏部状态: 运行中",created_at:$r},
      {author:{username:"xgzwlkj/npcteam(吏部)"},body:"【回奏】吏部 台账已更新",created_at:$a}]}'
  fi
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -z "$out" ] && ok "锁后有回奏（有产出）→ 不命中" || bad "有产出不应命中：$out"

# 场景3：锁 35 分钟（常规角色超 30min 锁超时）→ 归巡检项 3，磨洋工不命中
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_35M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(吏部)"},body:"吏部状态: 运行中",created_at:$r}]}'
  fi
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -z "$out" ] && ok "锁35min超常规阈值 → 归卡死，磨洋工不命中" || bad "锁已超时不应命中磨洋工：$out"

# 场景4：兵部 20 分钟零产出 → 命中（兵/工放宽档 3 轮=15min 已过，60min 锁未超时）
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_20M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(兵部)"},body:"兵部状态: 运行中",created_at:$r}]}'
  fi
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -n "$out" ] && ok "兵部20min放宽档内零产出 → 命中(3轮)：$out" || bad "兵部放宽档内零产出应命中"

# 场景5：防闷头写码误伤——常规角色锁 7 分钟（未到 2 轮=10min）→ 不命中
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_7M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(刑部)"},body:"刑部状态: 运行中",created_at:$r}]}'
  fi
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -z "$out" ] && ok "刑部锁7min未达2轮(10min) → 不命中（防误伤）" || bad "7min不应命中新阈值：$out"

# 场景5b：兵/工单独放宽——兵部锁 12 分钟（常规档已过 2 轮，放宽档未到 3 轮）→ 不命中
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_12M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(兵部)"},body:"兵部状态: 运行中",created_at:$r}]}'
  fi
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -z "$out" ] && ok "兵部锁12min未达放宽档3轮(15min) → 不命中（单独放宽）" || bad "兵部12min不应命中放宽档：$out"

# 场景6：「运行中」之后已有「完成」→ 该轮已收尾，不命中（锁与完成均取较近的 20/16 分钟，
#        避开 Issue #144 后兵/工磨洋工档 15min 先于收尾判定命中）
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_20M_AGO" --arg a "$ISO_16M_AGO" '{data:[
      {author:{username:"xgzwlkj/npcteam(工部)"},body:"工部状态: 运行中",created_at:$r},
      {author:{username:"xgzwlkj/npcteam(工部)"},body:"工部状态: 完成",created_at:$a}]}'
  fi
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -z "$out" ] && ok "锁已收尾(完成在后) → 不命中" || bad "已收尾不应命中：$out"

# 场景7：去重——宽限期内（现 CONFLICT_GRACE_MIN=10 分钟）同角色已在现场留「监正认领告警」标记 → 不命中
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_20M_AGO" --arg a "$ISO_6M_AGO" '{data:[
      {author:{username:"xgzwlkj/npcteam(兵部)"},body:"兵部状态: 运行中",created_at:$r},
      {author:{username:"OCI"},body:"监正认领告警: 磨洋工#兵",created_at:$a}]}'
  fi
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -z "$out" ] && ok "宽限期内(6min<10min)现场已有认领告警标记 → 去重不命中" || bad "宽限期内不应重复告警：$out"

# 场景8：行为钉死——监正「认领告警」标记本身是锁后新评论，按「有产出」规则先行豁免，
#   与标记时间无关（check_target_slack 的 last_active 判定先于 already_alerted 去重）。
#   即：磨洋工告警一次后，现场标记即活动痕迹，本轮锁内不再重复告警（告警自止）。
cnb() {
  if [[ "$*" == *list-issue-comments* ]]; then
    jq -n --arg r "$ISO_20M_AGO" --arg a "$ISO_12M_AGO" '{data:[
      {author:{username:"xgzwlkj/npcteam(兵部)"},body:"兵部状态: 运行中",created_at:$r},
      {author:{username:"OCI"},body:"监正认领告警: 磨洋工#兵",created_at:$a}]}'
  fi
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -z "$out" ] && ok "现场告警标记=锁后产出 → 磨洋工告警自止（last_active 先于去重）" || bad "标记评论不应再触发磨洋工：$out"

# ===== Issue #188 开发类角色产出扩展：产出落 git/PR/commit 不误报 =====
# 场景9：兵部锁 20 分钟零评论区产出，但引用本 Issue 的 open PR 源分支 head commit
#   晚于锁（12 分钟前有 commit）→ git 有产出 → 不命中（开发类产出豁免）
cnb() {
  case "$*" in
    *list-issue-comments*)
      jq -n --arg r "$ISO_20M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(兵部)"},body:"兵部状态: 运行中",created_at:$r}]}';;
    *list-pulls*)
      jq -n --arg h 'refs/heads/feat/T-xxx-兵部' --arg u "$ISO_20M_AGO" '{data:[{number:"55",body:"Ref: #42",head:{ref:$h},updated_at:$u}]}';;
    *get-commit*)
      jq -n --arg c "$ISO_12M_AGO" '{data:{commit:{committer:{date:$c}}}}';;
  esac
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -z "$out" ] && ok "兵部评论区零产出但源分支有锁后 commit → 不命中（dev 产出豁免）" || bad "兵部有 commit 产出不应命中：$out"

# 场景10：工部锁 20 分钟零评论区产出，引用本 Issue 的 open PR 其 head commit 与
#   PR updated_at 均早于锁（40 分钟前）→ git 无推进 → 命中（放宽档 3 轮=15min 已过）
cnb() {
  case "$*" in
    *list-issue-comments*)
      jq -n --arg r "$ISO_20M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(工部)"},body:"工部状态: 运行中",created_at:$r}]}';;
    *list-pulls*)
      jq -n --arg h 'refs/heads/feat/T-yyy-工部' --arg u "$ISO_40M_AGO" '{data:[{number:"56",body:"Ref: #42",head:{ref:$h},updated_at:$u}]}';;
    *get-commit*)
      jq -n --arg c "$ISO_40M_AGO" '{data:{commit:{committer:{date:$c}}}}';;
  esac
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -n "$out" ] && ok "工部零产出且引用 PR 无锁后推进 → 命中：$out" || bad "工部无任何产出应命中磨洋工"

# 场景10b：兵部锁 20 分钟零评论区产出，引用本 Issue 的 open PR updated_at 晚于锁
#   （PR 建立/推进），但 head commit 查询无结果 → 按 PR updated_at 仍算产出 → 不命中
cnb() {
  case "$*" in
    *list-issue-comments*)
      jq -n --arg r "$ISO_20M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(兵部)"},body:"兵部状态: 运行中",created_at:$r}]}';;
    *list-pulls*)
      jq -n --arg h 'refs/heads/feat/T-zzz-兵部' --arg u "$ISO_12M_AGO" '{data:[{number:"57",body:"#42",head:{ref:$h},updated_at:$u}]}';;
  esac
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -z "$out" ] && ok "引用 PR 锁后更新（updated_at 晚于锁）→ 不命中（PR 推进豁免）" || bad "PR 已推进不应命中：$out"

# 场景11：常规角色（吏部）锁 12 分钟零评论，即便 repo 存在引用 #42 的 open PR →
#   git/PR 产出豁免仅对兵/工，常规角色不回归 → 仍命中（默认 2 轮=10min）
cnb() {
  case "$*" in
    *list-issue-comments*)
      jq -n --arg r "$ISO_12M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(吏部)"},body:"吏部状态: 运行中",created_at:$r}]}';;
    *list-pulls*)
      jq -n --arg h 'refs/heads/feat/T-dev-兵部' --arg u "$ISO_6M_AGO" '{data:[{number:"58",body:"Ref: #42",head:{ref:$h},updated_at:$u}]}';;
    *get-commit*)
      jq -n --arg c "$ISO_6M_AGO" '{data:{commit:{committer:{date:$c}}}}';;
  esac
}
out="$(check_target_slack xgzwlkj/npcteam issue 42 || true)"
[ -n "$out" ] && ok "常规角色不套用 dev 产出豁免 → 仍命中(不回归)：$out" || bad "常规角色应保持原磨洋工判定"

unset -f cnb

echo ""
echo "结果：PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
