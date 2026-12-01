#!/bin/bash
# 任务队列 —— 全仓单任务串行闸门（Issue #305 · 防撞码/防冲突/防重复建 PR）
#
# 要根治的问题（本仓高发，CASEBOOK pr-conflict-merge 分册在册）：
#   1. 多任务并行改同一批高共写文件（TRACK.md / CASEBOOK.md / CHANGELOG.md）→ 合并撞行/丢行；
#   2. 同一 Issue 被多个会话重复开工 → 同任务重复建 PR；
#   3. 并行 PR 逐一直接合并 → 互相冲突反复返工解冲。
# 落地形态：与「监正巡检」同构的评论协议——队列状态用普通评论（OCI 身份）落在
#   队列专用 Issue（#415，与台账分离）上，队首放行/完成后自动接力下一棒，跨会话跨模型可见可审计，
#   无需服务器常驻（每 5 分钟巡检时也会推进队列，see watchdog 集成）。
#
# 协议（评论行，独立成行）：
#   任务队列: 运行中 | #<issue> | <角色> | <分支>            ← 队首占位（开工）
#   任务队列: 完成 | #<issue>                                ← 释放队首（收尾）
#   任务队列: 排队 | #<issue> | <角色> | <备注>              ← 入队（等待）
# 判定规则（防脏源，沿用 CASEBOOK #224/#267 教训）：
#   - 只匹配**行首**独立行（jq 从 body 提取多行，行级 test），不做全文 contains；
#   - 完成/运行中按 created_at 排序取最新有效状态（完成晚于运行中 → 已释放）；
#   - 排队与运行中冲突时以运行中为准（避免入队晚于启动被判跳队）。
#
# 用法：
#   TASKQ_ISSUE=<队列Issue号> bash scripts/task-queue.sh acquire <issue> <role> <branch>   # 入队+尝试占位
#   TASKQ_ISSUE=<队列Issue号> bash scripts/task-queue.sh release <issue>                   # 释放（收尾必调）
#   TASKQ_ISSUE=<队列Issue号> bash scripts/task-queue.sh status                            # 查看队列快照
#   TASKQ_ISSUE=<队列Issue号> bash scripts/task-queue.sh wait <issue> [max_min]            # 阻塞等待队首（轮询）
#   TASKQ_ISSUE=<队列Issue号> bash scripts/task-queue.sh next                              # 队首释放后放行下一棒（巡检驱动）
#
# 返回码：acquire 0=已占队首可开工 / 10=已入队等待；release 0=已释放；status 0；
#         wait 0=轮到本任务 / 1=超时；next 0=有任务被放行 / 1=队空或无需放行。
# 依赖：cnb CLI + jq。TASKQ_ISSUE 缺省时只做本地语法/单测（TASKQ_LIB_ONLY=1 时纯加载函数）。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="${CNB_REPO_SLUG:-${REPO:-xgzwlkj/npcteam}}"
TASKQ_ISSUE="${TASKQ_ISSUE:-415}"   # 队列专用 Issue（#415，与台账分离，勿混用——台账只做登记/巡检，队列协议行只落 #415）
TASKQ_POLL_INTERVAL="${TASKQ_POLL_INTERVAL:-20}"   # wait 轮询间隔（秒）
TASKQ_WAIT_TIMEOUT_MIN="${TASKQ_WAIT_TIMEOUT_MIN:-90}"  # wait 默认上限（分钟），≥ 兵/工 60min 锁上限
# 队首占位安全上限（分钟）：超过视为持有者崩溃，巡检可强制放行下一棒（防死锁）
TASKQ_HEAD_MAX_MIN="${TASKQ_HEAD_MAX_MIN:-75}"

log() { printf '[task-queue %s] %s\n' "$(TZ='Asia/Shanghai' date +%H:%M:%S)" "$*"; }
to_epoch() { date -u -d "$1" +%s 2>/dev/null || echo 0; }

# ── 底层：拉队列 Issue 全量评论，输出标准 JSON 数组（每条 {at, line}）
#   行级匹配：从每条评论 body 抽出「任务队列: 」开头的独立行
taskq_events() {
  cnb issues list-issue-comments --repo "$REPO" --number "$TASKQ_ISSUE" --verbose --page-size 100 2>/dev/null \
    | jq -r '.data[]? | .created_at as $at | (.body // "") | split("\n")[] | select(test("^任务队列: ")) | "\($at)\t\(.)"' \
    | sort
}

# ── 队列快照：stdout 输出
#   head: <issue>|<role>|<branch>|<epoch>   （当前队首；空=无人占用）
#   queued: <issue>|<role>|<note>|<epoch>   （按入队时间序，0~N 行）
taskq_snapshot() {
  local events
  events="$(taskq_events || true)"
  [ -z "$events" ] && return 0
  # 队首判定：对每个 issue，取其最新「运行中」与「完成」，完成更晚（或无运行中）→ 已释放；
  # 仍在运行中的 issue 中取最早占位的为队首（FIFO）。
  local head_line="" head_at="" head_issue="" head_role="" head_branch=""
  while IFS=$'\t' read -r at line; do
    [ -z "$line" ] && continue
    case "$line" in
      "任务队列: 运行中 | "*)
        local i role branch rest
        rest="${line#任务队列: 运行中 | }"
        i="$(printf '%s' "$rest" | cut -d'|' -f1 | tr -d ' ')"
        role="$(printf '%s' "$rest" | cut -d'|' -f2 | tr -d ' ')"
        branch="$(printf '%s' "$rest" | cut -d'|' -f3 | tr -d ' ')"
        # 是否被更晚的「完成」释放？
        local done_at
        done_at="$(printf '%s\n%s' "$events" | awk -F'\t' -v i="$i" \
          '$2 == ("任务队列: 完成 | " i) {print $1}' | sort | tail -1)"
        if [ -n "$done_at" ] && [ "$(to_epoch "$done_at")" -ge "$(to_epoch "$at")" ]; then
          continue
        fi
        # FIFO：取最早占位且未释放的
        if [ -z "$head_at" ] || [ "$(to_epoch "$at")" -lt "$(to_epoch "$head_at")" ]; then
          head_at="$at"; head_issue="$i"; head_role="$role"; head_branch="$branch"
        fi
        ;;
    esac
  done <<< "$events"
  if [ -n "$head_issue" ]; then
    printf 'head: %s|%s|%s|%s\n' "$head_issue" "$head_role" "$head_branch" "$(to_epoch "$head_at")"
  else
    printf 'head: \n'
  fi
  # 排队中：已入队但从未运行中、且无完成（或完成早于入队——重新排队场景）
  local seen_run done_at q_at
  while IFS=$'\t' read -r at line; do
    [ -z "$line" ] && continue
    case "$line" in
      "任务队列: 排队 | "*)
        local i role note rest
        rest="${line#任务队列: 排队 | }"
        i="$(printf '%s' "$rest" | cut -d'|' -f1 | tr -d ' ')"
        role="$(printf '%s' "$rest" | cut -d'|' -f2 | tr -d ' ')"
        note="$(printf '%s' "$rest" | cut -d'|' -f3 | tr -d ' ')"
        # 从未占位（无运行中）、且无完成 → 在队
        seen_run="$(printf '%s\n%s' "$events" | awk -F'\t' -v i="$i" \
          '$2 ~ ("^任务队列: 运行中 \\| " i) {c++} END {print c+0}')"
        done_at="$(printf '%s\n%s' "$events" | awk -F'\t' -v i="$i" \
          '$2 == ("任务队列: 完成 | " i) {print $1}' | sort | tail -1)"
        if [ "$seen_run" -eq 0 ] && { [ -z "$done_at" ] || [ "$(to_epoch "$at")" -gt "$(to_epoch "$done_at")" ]; }; then
          printf 'queued: %s|%s|%s|%s\n' "$i" "$role" "${note:-等待}" "$(to_epoch "$at")"
        fi
        ;;
    esac
  done <<< "$events"
}

# 队首归属判定（布尔）：0=本 issue 是队首（或队空且刚占位）
is_head() {
  local issue="$1" snap head_h
  snap="$(taskq_snapshot)"
  head_h="$(printf '%s' "$snap" | sed -n 's/^head: //p' | cut -d'|' -f1)"
  [ -z "$head_h" ] && return 1
  [ "$head_h" = "#$issue" ]
}

# 队首超时（持有者崩溃防死锁）：队首占位超 TASKQ_HEAD_MAX_MIN → 视为可强制放行
head_is_stale() {
  local snap head_epoch
  snap="$(taskq_snapshot)"
  head_epoch="$(printf '%s' "$snap" | sed -n 's/^head: //p' | cut -d'|' -f4)"
  [ -z "$head_epoch" ] && return 1
  [ "$head_epoch" != "0" ] && [ $(( $(date -u +%s) - head_epoch )) -ge $(( TASKQ_HEAD_MAX_MIN * 60 )) ]
}

post_q_note() {  # 普通评论（无 @，不触发 NPC；队列协议行必须独立成行）
  local body="$1" f
  f="$(mktemp)"
  printf '%s\n' "$body" > "$f"
  cnb issues post-issue-comment --repo "$REPO" --number "$TASKQ_ISSUE" --body-file "$f" >/dev/null 2>&1 || true
  rm -f "$f"
}

# ── acquire：入队 + 队空则直接占位
#   同任务防重复建 PR：同 issue 已是队首 → 幂等返回 0（不重复入队）；
#   同 issue 已在队中（排队或占位）→ 返回 0/10 不重复追加排队行。
acquire() {
  local issue="$1" role="$2" branch="$3"
  local snap head_h
  snap="$(taskq_snapshot)"
  head_h="$(printf '%s' "$snap" | sed -n 's/^head: //p' | cut -d'|' -f1)"
  # 幂等：已是队首 → 直接开工
  if [ "$head_h" = "#$issue" ]; then
    log "#$issue 已持有队首（幂等），可继续开工"
    return 0
  fi
  # 幂等：已在排队 → 等待
  if printf '%s' "$snap" | grep -q "^queued: #$issue|"; then
    log "#$issue 已在队列中等待，勿重复入队"
    return 10
  fi
  if [ -z "$head_h" ]; then
    post_q_note "任务队列: 运行中 | #$issue | $role | $branch"
    log "#$issue 占据队首，可开工（分支 $branch）"
    return 0
  fi
  # 队首已被占：先入队；若队首超时（持有者疑似崩溃）→ 提示巡检强制放行（本会话不抢，防双写）
  post_q_note "任务队列: 排队 | #$issue | $role | 等待#$head_h完成"
  if head_is_stale; then
    log "#$issue 已入队；当前队首疑似崩溃（占位超 ${TASKQ_HEAD_MAX_MIN}min），等待巡检强制放行"
  else
    log "#$issue 已入队，等待队首 $head_h 完成"
  fi
  return 10
}

# ── release：释放队首
#   防呆：形参必须是纯数字 issue 号（可带 # 前缀）。曾发生调用方传字面 stale-head /
#   其他非 issue 值，落「任务队列: 完成 | #stale-head」垃圾协议行污染审计，且会让
#   真实队首的 is_head 判定与释放记录错位（CASEBOOK pipeline-scripts 在册教训）。
release() {
  local issue="$1"
  case "${issue#\#}" in
    ''|*[!0-9]*)
      log "release 参数非法（应为纯数字 issue 号，实际：$issue）——拒绝落协议行"
      return 2 ;;
  esac
  issue="${issue#\#}"
  post_q_note "任务队列: 完成 | #$issue"
  log "#$issue 已释放队首"
  # 尝试放行下一棒（next 返回码不传染：释放成功即 0，放行只是尽力而为）
  next || true
}

# ── next：队空或队首有效时不动作；队首已释放且有排队 → 放行最早入队者
#   放行动作 = 以「尚书省」身份向被放行任务 Issue 发唤醒（走 post_issue_comment.sh，
#   内置 work_mode: true，被唤醒角色有写权限——红线 5/@ 纪律唯一出口）。
next() {
  local snap head_h first_q q_issue q_role
  snap="$(taskq_snapshot)"
  head_h="$(printf '%s' "$snap" | sed -n 's/^head: //p' | cut -d'|' -f1)"
  if [ -n "$head_h" ]; then
    log "队首 $head_h 仍在位，无需放行"
    return 1
  fi
  first_q="$(printf '%s' "$snap" | grep '^queued: ' | sort -t'|' -k4 -n | head -1 || true)"
  if [ -z "$first_q" ]; then
    log "队列为空"
    return 1
  fi
  q_issue="${first_q#queued: }"
  q_issue="$(printf '%s' "$q_issue" | cut -d'|' -f1)"
  q_role="$(printf '%s' "$first_q" | cut -d'|' -f2)"
  # 放行 = 唤醒该任务 Issue 的负责角色开工（其自身 acquire 会占位队首）
  NPC_NAME="${q_role:-CodeBuddy}" \
    COMMENT_BODY="【任务队列放行】队首已释放，本任务按 FIFO 轮到开工。请按 AGENTS.md 执行：
1. 先在任务分支开工（勿直推 main）；
2. 开工即执行 TASKQ_ISSUE=$TASKQ_ISSUE bash scripts/task-queue.sh acquire <本Issue号> <角色> <分支> 占位队首；
3. 完成（PR 合并）后执行 release 释放，供下一棒接力。" \
    bash "${SCRIPT_DIR}/post_issue_comment.sh" "$REPO" "${q_issue#\#}" >/dev/null 2>&1 || true
  log "已放行下一棒：$q_issue（$q_role）"
  return 0
}

# ── wait：阻塞等待轮到本任务（轮询 acquire，仅本地等待不发评论）
wait_turn() {
  local issue="$1" role="$2" branch="$3" max_min="${4:-$TASKQ_WAIT_TIMEOUT_MIN}"
  local waited=0 max_s=$(( max_min * 60 )) rc=1
  while [ "$waited" -lt "$max_s" ]; do
    if is_head "$issue"; then
      log "#$issue 已轮到队首，开工"
      return 0
    fi
    sleep "$TASKQ_POLL_INTERVAL"
    waited=$(( waited + TASKQ_POLL_INTERVAL ))
  done
  log "#$issue 等待 ${max_min} 分钟未轮到队首，超时退出"
  return 1
}

status() {
  local snap
  snap="$(taskq_snapshot)"
  local head_h
  head_h="$(printf '%s' "$snap" | sed -n 's/^head: //p' | cut -d'|' -f1)"
  printf '队列Issue: #%s\n队首: %s\n' "$TASKQ_ISSUE" "${head_h:-（空）}"
  printf '%s' "$snap" | grep '^queued: ' || printf '排队: （空）\n'
}

# 测试可 source：TASKQ_LIB_ONLY=1 只加载函数不发评论
if [ "${TASKQ_LIB_ONLY:-0}" != "1" ]; then
  cmd="${1:-}"
  case "$cmd" in
    acquire) shift; acquire "${1:?issue required}" "${2:?role required}" "${3:-auto/queued-branch}" ;;
    release) shift; release "${1:?issue required}" ;;
    status)  status ;;
    wait)    shift; wait_turn "${1:?issue required}" "${2:-CodeBuddy}" "${3:-auto/queued-branch}" "${4:-}" ;;
    next)    next ;;
    *) echo "Usage: TASKQ_ISSUE=<n> bash $0 {acquire <issue> <role> <branch> | release <issue> | status | wait <issue> [role] [branch] [max_min] | next}" >&2; exit 2 ;;
  esac
fi
