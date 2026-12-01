#!/bin/bash
# pre-push 闸门 —— 直推 main 防线（本地层）
#
# 背景（Issue #136 / b.d/xgz #1 事故）：
#   NPC 在跨仓任务中全程直推 main、零 PR，事后无法回溯评审。
#   参考 xgzwl/website AGENTS.md「main 保护」与 scripts/hooks/pre-push 机制。
#
# 职责（唯一判定真源，CI 与 hook 共用）：
#   1. 推送目标为 main/master/release* 且非豁免场景 → 阻断，提示走分支 + PR
#   2. 豁免：CI 环境自动推送（CNB/CI 环境变量）、MERGE_MSG 存在（合并应用）、
#      BYPASS_MAIN_PUSH=1 显式豁免（须留痕）
#   3. 任务队列闸门（Issue #305）：分支解析出的 Issue 号在队列中处于「排队等待」
#      → 阻断推送（防多会话并行推同任务分支，撞代码/重复 PR 根因）；
#      分支号已持队首 → 放行；分支号不在队列中（本仓分支名是 T-xxx 任务号，
#      与 Issue 号不同源，解析失败是常态）→ 放行不误伤。
#      CI 环境与 BYPASS 豁免不受此限；队列状态不可得时降级放行。
#
# 用法：
#   hook：git config core.hooksPath scripts/hooks 后由 git pre-push 薄壳调用（stdin 逐行）
#   CLI：bash scripts/check-pre-push.sh <local_sha> <remote_ref>
#   lib：CHECK_PRE_PUSH_LIB_ONLY=1 source 本文件只加载函数（单测复用）
# 退出码：0=通过；1=阻断

# 判定函数（可 source）：is_protected_ref <ref> → 0=受保护（main/master/release*）
is_protected_ref() {
  case "$1" in
    refs/heads/main|refs/heads/master|refs/heads/release/*|refs/heads/release-*) return 0 ;;
    *) return 1 ;;
  esac
}

# 判定函数（可 source）：check_push_to_protected <remote_ref> [ci_env] [bypass] [merge_msg_file]
#   返回 0=允许推送；1=阻断
check_push_to_protected() {
  local remote_ref="$1"
  local ci_env="${2:-}"
  local bypass="${3:-}"
  local merge_msg_file="${4:-}"

  # 显式豁免（人工兜底出口，须留痕说明）
  [ "$bypass" = "1" ] && return 0
  # CI 环境自动推送豁免（平台流水线内合法推送；CNB=1 / CI=true 均认可）
  case "$ci_env" in 1|true) return 0 ;; esac
  # 合并应用场景豁免（本地 merge 产生的受保护分支推进）
  [ -n "$merge_msg_file" ] && [ -f "$merge_msg_file" ] && return 0
  # 未指向受保护分支，放行
  is_protected_ref "$remote_ref" || return 0
  # 受保护分支直推 → 阻断
  return 1
}

# 判定函数（可 source）：从分支名解析候选 Issue 号（末尾数字）
#   注意：本仓分支命名惯例是 feat/T-xxx-<部门>（T 号 ≠ Issue 号），解析结果只是
#   「候选锚点」——是否真对应队列中的任务由 check_task_queue_gate 结合队列状态判定。
resolve_issue_from_branch() {
  local bn="${1##*/}"
  printf '%s' "$bn" | grep -oE '#[0-9]+|[0-9]+' | tail -1 || true
}

# 判定函数（可 source）：任务队列闸门 check_task_queue_gate <branch_name> [taskq_issue] [ci_env] [bypass]
#   返回 0=允许推送；1=阻断（任务在队列中排队等待）
#   规则：分支号解析失败 / 不在队列中 → 放行（无锚点不强拦，防 T-xxx 命名误伤）；
#         队列查询失败（离线/API 抖动）→ 放行并 stderr 提示（闸门降级不阻断主干流程）；
#         分支号已持队首 → 放行；
#         分支号在「排队」列表 → 阻断（强信号：明知排队仍并行推送）。
check_task_queue_gate() {
  local branch="$1" taskq_issue="${2:-415}" ci_env="${3:-}" bypass="${4:-}"
  [ "$bypass" = "1" ] && return 0
  case "$ci_env" in 1|true) return 0 ;; esac
  local issue
  issue="$(resolve_issue_from_branch "$branch")"
  [ -z "$issue" ] && return 0
  local REPO="${CNB_REPO_SLUG:-xgzwlkj/npcteam}"
  local snap head_h
  snap="$(TASKQ_ISSUE="$taskq_issue" REPO="$REPO" bash "$(dirname "${BASH_SOURCE[0]}")/task-queue.sh" status 2>/dev/null || true)"
  if [ -z "$snap" ]; then
    echo "⚠️ 任务队列状态不可得（离线/CLI 异常），闸门降级放行；恢复在线后请自查 acquire 状态" >&2
    return 0
  fi
  head_h="$(printf '%s' "$snap" | sed -n 's/^队首: //p')"
  if [ "$head_h" = "#$issue" ]; then
    return 0
  fi
  # 在排队列表 → 阻断
  if printf '%s' "$snap" | grep -q "^queued: #$issue|"; then
    return 1
  fi
  return 0
}

# ── CLI 入口（hook 与手跑共用）──
if [ "${CHECK_PRE_PUSH_LIB_ONLY:-0}" = "1" ]; then
  return 0 2>/dev/null || true
fi

if [ "${1:-}" = "--selftest" ]; then
  echo "check-pre-push selftest 请使用 scripts/tests/test_check_pre_push.sh"
  exit 0
fi

# stdin 模式（git pre-push 薄壳）：每行 <local_ref> <local_sha> <remote_ref> <remote_sha>
if [ $# -eq 0 ] || [ -z "${1:-}" ]; then
  rc=0
  while read -r local_ref local_sha remote_ref remote_sha; do
    [ -z "${remote_ref:-}" ] && continue
    if ! check_push_to_protected "$remote_ref" "${CNB:-}${CI:-}" "${BYPASS_MAIN_PUSH:-0}" "$(git rev-parse --git-dir 2>/dev/null)/MERGE_MSG"; then
      cat >&2 <<'MSG'
❌ pre-push 阻断：禁止直推受保护分支
   三省六部红线：任何代码改动必须走「任务分支 + PR + 刑部/门下省质量门」。
   正确姿势：git checkout -b feat/<task-id>-<部门> → push 分支 → cnb pulls post-pull
   事故背景：Issue #136（b.d/xgz #1 全程零 PR 直推 main）
   确需直推（须留痕说明原因）：BYPASS_MAIN_PUSH=1 git push ...
MSG
      rc=1
    fi
    # 任务队列闸门（Issue #305）：非受保护分支同样校验「当前任务是否持队首」
    local_bn="${remote_ref##*/}"
    if ! check_task_queue_gate "$local_bn" "${TASKQ_ISSUE:-415}" "${CNB:-}${CI:-}" "${BYPASS_MAIN_PUSH:-0}"; then
      cat >&2 <<'MSG2'
❌ pre-push 阻断：任务队列闸门——当前分支对应任务未持有队首
   三省六部串行纪律（Issue #305）：上一任务未完成（PR 合并 + release）前，下一任务不开工。
   正确姿势：
     TASKQ_ISSUE=415 bash scripts/task-queue.sh acquire <本Issue号> <角色> <分支>   # 占位/入队
     占位成功（rc=0）再推送；rc=10 表示已入队等待，请等待队列放行（勿并行开工）。
   已持队首但误报（队列 Issue 号不同）→ TASKQ_ISSUE=<正确号> 指定；确需绕过须留痕：BYPASS_MAIN_PUSH=1
MSG2
      rc=1
    fi
  done
  exit "$rc"
fi

# CLI 模式：bash scripts/check-pre-push.sh <local_sha> <remote_ref>
if ! check_push_to_protected "$2" "${CNB:-}${CI:-}" "${BYPASS_MAIN_PUSH:-0}" "$(git rev-parse --git-dir 2>/dev/null)/MERGE_MSG"; then
  echo "❌ 阻断：$2 为受保护分支，禁止直推（走分支 + PR；豁免：BYPASS_MAIN_PUSH=1）" >&2
  exit 1
fi
exit 0
