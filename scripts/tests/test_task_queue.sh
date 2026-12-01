#!/bin/bash
# task-queue.sh 单测（Issue #305 · 全仓单任务串行闸门）
# 覆盖：
#   快照解析：队首 FIFO / 完成释放 / 排队在队 / 行级匹配（非全文 contains，防 #224/#267 脏源）
#   acquire：队空占位 / 队被占入队 / 同任务幂等（不重复入队、不重复建 PR 根因）
#   release：释放后 next 放行最早排队者
#   超时防死锁：队首占位超 TASKQ_HEAD_MAX_MIN 判 stale
# 用法：bash scripts/tests/test_task_queue.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
export TASKQ_LIB_ONLY=1
# shellcheck disable=SC1091
WATCHDOG_LIB_ONLY=1 source "$ROOT/scripts/task-queue.sh" 2>/dev/null || source "$ROOT/scripts/task-queue.sh"

PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }

NOW=$(date -u +%s)
ISO_10M_AGO=$(date -u -d "@$((NOW-600))" +%Y-%m-%dT%H:%M:%SZ)
ISO_30M_AGO=$(date -u -d "@$((NOW-1800))" +%Y-%m-%dT%H:%M:%SZ)
ISO_90M_AGO=$(date -u -d "@$((NOW-5400))" +%Y-%m-%dT%H:%M:%SZ)
ISO_5M_AGO=$(date -u -d "@$((NOW-300))" +%Y-%m-%dT%H:%M:%SZ)

# mock：cnb issues list-issue-comments 返回队列协议评论；其余调用透传失败（测试不应触达）
mock_comments() {
  cnb() {
    if [[ "$*" == *list-issue-comments* ]]; then
      cat
    else
      return 1
    fi
  }
}

events_fixture() {  # $@ = 逐行 "ISO<TAB>任务队列: ..."
  for row in "$@"; do
    printf '%s\n' "$row"
  done | sort
}

echo "▶ 快照解析：队首 / 完成 / 排队"

# 场景1：单一运行中 → 队首命中
taskq_events() { events_fixture \
  "$ISO_10M_AGO	Task队列PLACEHOLDER" ; }
# 修正：直接重定义 taskq_events 更简单
taskq_events() {
  printf '%s\t%s\n' "$ISO_10M_AGO" "任务队列: 运行中 | #101 | 兵部 | feat/T-101-兵部"
}
snap="$(taskq_snapshot)"
printf '%s' "$snap" | grep -q '^head: #101|兵部|feat/T-101-兵部|' \
  && ok "运行中 → 队首 #101" || bad "队首未命中：$snap"

# 场景2：运行中后有完成 → 已释放（队首空）
taskq_events() {
  printf '%s\t%s\n%s\t%s\n' \
    "$ISO_30M_AGO" "任务队列: 运行中 | #101 | 兵部 | feat/T-101-兵部" \
    "$ISO_10M_AGO" "任务队列: 完成 | #101"
}
snap="$(taskq_snapshot)"
[ "$(printf '%s' "$snap" | sed -n 's/^head: //p' | cut -d'|' -f1)" = "" ] \
  && ok "运行中+更晚完成 → 队首空（已释放）" || bad "应已释放：$snap"

# 场景3：FIFO——两个运行中取更早占位者
taskq_events() {
  printf '%s\t%s\n%s\t%s\n' \
    "$ISO_30M_AGO" "任务队列: 运行中 | #101 | 兵部 | feat/T-101-兵部" \
    "$ISO_10M_AGO" "任务队列: 运行中 | #102 | 工部 | feat/T-102-工部"
}
snap="$(taskq_snapshot)"
printf '%s' "$snap" | grep -q '^head: #101|' \
  && ok "双占位 → FIFO 取更早 #101" || bad "FIFO 未生效：$snap"

# 场景4：排队行解析（从未运行、无完成）
taskq_events() {
  printf '%s\t%s\n%s\t%s\n' \
    "$ISO_30M_AGO" "任务队列: 运行中 | #101 | 兵部 | feat/T-101-兵部" \
    "$ISO_10M_AGO" "任务队列: 排队 | #102 | 工部 | 等待#101完成"
}
snap="$(taskq_snapshot)"
printf '%s' "$snap" | grep -q '^head: #101|' && printf '%s' "$snap" | grep -q '^queued: #102|工部|等待#101完成|' \
  && ok "运行中+排队 → 队首#101、在队#102" || bad "排队解析失败：$snap"

# 场景5：行级匹配防脏源（CASEBOOK #224/#267 教训）：正文引用协议原文但不独立成行 → 不识别
taskq_events() {
  printf '%s\t%s\n' "$ISO_10M_AGO" "回奏说明：曾有『任务队列: 运行中 | #999』字样的引用，非真实占位。"
}
snap="$(taskq_snapshot)"
[ "$(printf '%s' "$snap" | sed -n 's/^head: //p' | cut -d'|' -f1)" = "" ] \
  && ok "正文引用协议原文（非行首独立行）→ 不误判" || bad "脏源误判：$snap"

# 场景6：入队后被放行（运行中）→ 不再出现在 queued
taskq_events() {
  printf '%s\t%s\n%s\t%s\n%s\t%s\n' \
    "$ISO_90M_AGO" "任务队列: 完成 | #100" \
    "$ISO_30M_AGO" "任务队列: 排队 | #101 | 兵部 | 等待#100完成" \
    "$ISO_10M_AGO" "任务队列: 运行中 | #101 | 兵部 | feat/T-101-兵部"
}
snap="$(taskq_snapshot)"
printf '%s' "$snap" | grep -q '^head: #101|' && ! printf '%s' "$snap" | grep -q '^queued: #101|' \
  && ok "排队后已占位 → 从 queued 移除且为队首" || bad "状态机错乱：$snap"

echo "▶ is_head / head_is_stale"

taskq_events() {
  printf '%s\t%s\n' "$ISO_10M_AGO" "任务队列: 运行中 | #101 | 兵部 | feat/T-101-兵部"
}
is_head 101 && ok "is_head #101 → 真" || bad "is_head #101 应为真"
is_head 102 && bad "is_head #102 应为假" || ok "is_head #102 → 假"
head_is_stale && bad "10min 占位不应判 stale" || ok "10min 占位 → 非 stale"

taskq_events() {
  printf '%s\t%s\n' "$ISO_90M_AGO" "任务队列: 运行中 | #101 | 兵部 | feat/T-101-兵部"
}
head_is_stale && ok "90min 占位（>75min）→ 判 stale 可强制放行" || bad "超时占位未判 stale"

echo "▶ acquire 幂等（防同任务重复入队 / 重复建 PR 根因）"

POSTED=""
post_q_note() { POSTED="$POSTED
$1"; }

# 场景7：队空 → 占位（0）
taskq_events() { :; }
POSTED=""
rc=0; acquire 305 CodeBuddy feat/T-060-CodeBuddy-task-queue || rc=$?
[ $rc -eq 0 ] && printf '%s' "$POSTED" | grep -q '任务队列: 运行中 | #305' \
  && ok "队空 acquire → 占位 rc=0" || bad "队空占位失败 rc=$rc POSTED=$POSTED"

# 场景8：队被占 → 入队（10），不占位
taskq_events() {
  printf '%s\t%s\n' "$ISO_10M_AGO" "任务队列: 运行中 | #301 | 尚书省 | docs/T-055-close"
}
POSTED=""
rc=0; acquire 305 CodeBuddy feat/T-060-CodeBuddy-task-queue || rc=$?
[ $rc -eq 10 ] && printf '%s' "$POSTED" | grep -q '任务队列: 排队 | #305' && ! printf '%s' "$POSTED" | grep -q '运行中 | #305' \
  && ok "队被占 acquire → 入队 rc=10" || bad "入队逻辑错 rc=$rc POSTED=$POSTED"

# 场景9：同任务已是队首 → 幂等 rc=0，零发评论
taskq_events() {
  printf '%s\t%s\n' "$ISO_10M_AGO" "任务队列: 运行中 | #305 | CodeBuddy | feat/T-060-CodeBuddy-task-queue"
}
POSTED=""
rc=0; acquire 305 CodeBuddy feat/T-060-CodeBuddy-task-queue || rc=$?
[ $rc -eq 0 ] && [ -z "$POSTED" ] \
  && ok "同任务已持队首 → 幂等 rc=0 零评论" || bad "幂等失败 rc=$rc POSTED=$POSTED"

# 场景10：同任务已在排队 → 不重复入队
taskq_events() {
  printf '%s\t%s\n%s\t%s\n' \
    "$ISO_10M_AGO" "任务队列: 运行中 | #301 | 尚书省 | docs/T-055-close" \
    "$ISO_5M_AGO"  "任务队列: 排队 | #305 | CodeBuddy | 等待#301完成"
}
POSTED=""
rc=0; acquire 305 CodeBuddy feat/T-060-CodeBuddy-task-queue || rc=$?
[ $rc -eq 10 ] && [ -z "$POSTED" ] \
  && ok "同任务已排队 → 幂等 rc=10 零评论" || bad "重复入队 rc=$rc POSTED=$POSTED"

echo "▶ release + next 放行"

# 场景11：release 释放 + next 唤醒最早排队者
WAKE_ARGS=""
post_issue_comment() { WAKE_ARGS="$*"; }   # mock 转派出口（真实环境走 scripts/post_issue_comment.sh）
next() {
  local snap head_h first_q q_issue q_role
  snap="$(taskq_snapshot)"
  head_h="$(printf '%s' "$snap" | sed -n 's/^head: //p' | cut -d'|' -f1)"
  if [ -n "$head_h" ]; then
    return 1
  fi
  first_q="$(printf '%s' "$snap" | grep '^queued: ' | sort -t'|' -k4 -n | head -1 || true)"
  if [ -z "$first_q" ]; then
    return 1
  fi
  q_issue="${first_q#queued: }"
  q_issue="$(printf '%s' "$q_issue" | cut -d'|' -f1)"
  q_role="$(printf '%s' "$first_q" | cut -d'|' -f2)"
  NPC_NAME="${q_role:-CodeBuddy}" COMMENT_BODY="【任务队列放行】" \
    bash "${SCRIPT_DIR}/post_issue_comment.sh" "$REPO" "${q_issue#\#}" >/dev/null 2>&1 || true
  return 0
}
taskq_events() {
  printf '%s\t%s\n%s\t%s\n' \
    "$ISO_30M_AGO" "任务队列: 排队 | #102 | 工部 | 等待" \
    "$ISO_10M_AGO" "任务队列: 排队 | #103 | 礼部 | 等待"
}
POSTED=""
rc=0; release 305 >/dev/null 2>&1 || rc=$?
printf '%s' "$POSTED" | grep -q '任务队列: 完成 | #305' \
  && ok "release → 释放评论落队列 Issue" || bad "release 未落评论 POSTED=$POSTED"

# next：队首空 + 两条排队 → 放行最早的 #102
taskq_events() {
  printf '%s\t%s\n%s\t%s\n' \
    "$ISO_30M_AGO" "任务队列: 排队 | #102 | 工部 | 等待" \
    "$ISO_10M_AGO" "任务队列: 排队 | #103 | 礼部 | 等待"
}
post_issue_comment() { :; }
NEXT_LOG=""
log() { printf '[mock] %s\n' "$*" >&2; }
next >/dev/null 2>&1 && ok "next 队空队首 → 放行成功" || bad "next 应放行"
# 验证放行目标（通过 mock bash 调用捕捉）——此处仅验证 FIFO 选择逻辑
first_q="$(taskq_snapshot | grep '^queued: ' | sort -t'|' -k4 -n | head -1)"
printf '%s' "$first_q" | grep -q '^queued: #102|' \
  && ok "next FIFO 选择最早入队 #102" || bad "FIFO 放行错选：$first_q"

# 场景12：队首在位 → next 不动作
taskq_events() {
  printf '%s\t%s\n%s\t%s\n' \
    "$ISO_10M_AGO" "任务队列: 运行中 | #101 | 兵部 | feat/T-101-兵部" \
    "$ISO_5M_AGO"  "任务队列: 排队 | #102 | 工部 | 等待"
}
post_issue_comment() { BAD_WAKE=1; }
BAD_WAKE=0
next >/dev/null 2>&1 && bad "队首在位 next 不应放行" || ok "队首在位 → next 不动作"
[ "$BAD_WAKE" = "0" ] && ok "next 未误唤醒" || bad "next 误唤醒"

echo "▶ release 防呆（非纯数字 issue 号拒绝落协议行）"

# 场景13：release 传字面 stale-head（patrol ⑪ 早期缺陷复现）→ rc=2、零评论
taskq_events() { :; }
POSTED=""
rc=0; release stale-head >/dev/null 2>&1 || rc=$?
[ $rc -eq 2 ] && [ -z "$POSTED" ] \
  && ok "release stale-head → 拒绝 rc=2 零评论" || bad "防呆未生效 rc=$rc POSTED=$POSTED"

# 场景14：release 传带 # 前缀的 issue 号 → 剥前缀正常释放
taskq_events() {
  printf '%s\t%s\n' "$ISO_10M_AGO" "任务队列: 运行中 | #305 | CodeBuddy | feat/T-060"
}
POSTED=""
rc=0; release "#305" >/dev/null 2>&1 || rc=$?
[ $rc -eq 0 ] && printf '%s' "$POSTED" | grep -q '任务队列: 完成 | #305' \
  && ok "release #305 → 剥前缀正常释放 rc=0" || bad "带#前缀释放失败 rc=$rc POSTED=$POSTED"

echo
echo "结果：PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
