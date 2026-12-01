#!/bin/bash
# 唤醒 NPC —— 唯一的 @ 提及出口
#
# 为什么必须用本脚本：
#   1. 评论中必须带 work_mode: true，NPC 才会进入工作模式（可写代码/推分支/建 PR）
#   2. 普通评论（cnb issues comment）不带 work_mode，即使含 @ 也不会触发 Agent 执行
#   3. 统一出口便于审计与 @ 纪律管控
#
# 为什么「转派」也必须走本脚本：
#   不带 work_mode: true 的 @ 唤醒，对方 NPC 只有只读权限，
#   完成工作后无法 push（403: token 无 repo-code:rw），只能干等。
#   历史事故：PR #2 刑部两次手工 @ 工部（未走脚本），工部两次修复被 403 卡死。
#
# 用法：
#   NPC_NAME="门下省" COMMENT_BODY="请审核" bash scripts/post_issue_comment.sh <repo> <issue_iid>
#   唤醒 PR 上的角色：NPC_NAME="工部" COMMENT_BODY="请返工" \
#     bash scripts/post_issue_comment.sh <repo> pr <pr_number>
#   跨组织唤醒（T-022）：目标仓库非本仓时，NPC_MENTION 需带上本仓 slug 前缀，如：
#     NPC_NAME="太子" NPC_HOME_SLUG="xgzwlkj/npcteam" \
#       bash scripts/post_issue_comment.sh <目标repo> <issue_iid>
set -euo pipefail

# 目标类型：issue（默认）| pr —— 转派/复审 PR 上的角色必须显式指定 pr，
# 否则 @ 发到 Issue 上，PR 场景下不会触发 pull_request.comment@npc 流水线
# 优先级：CNB_TARGET_TYPE 环境变量 > 位置参数；位置参数仅在环境变量未显式设置时解析
if [ -n "${CNB_TARGET_TYPE:-}" ]; then
  # CNB_TARGET_TYPE 显式指定目标类型，但目标编号仍以位置参数优先，避免被环境 CNB_ISSUE_IID 误带
  TARGET_TYPE="$CNB_TARGET_TYPE"
  if [ "$TARGET_TYPE" != "issue" ] && [ "$TARGET_TYPE" != "pr" ]; then
    echo "CNB_TARGET_TYPE 只支持 issue|pr，收到：$TARGET_TYPE" >&2; exit 2
  fi
  # 转派 pr 时位置参数为 <repo> pr <pr_number>；转派 issue 为 <repo> issue <iid>
  if [ "$TARGET_TYPE" = "pr" ]; then
    ISSUE_IID="${3:-${CNB_ISSUE_IID:-}}"
  else
    ISSUE_IID="${2:-${CNB_ISSUE_IID:-}}"
  fi
elif [ "${2:-}" = "issue" ] || [ "${2:-}" = "pr" ]; then
  TARGET_TYPE="$2"
  # 位置参数目标编号 > 环境 CNB_ISSUE_IID（本运行可能由某 Issue 触发，若直接 fallback 会误带其 IID）
  ISSUE_IID="${3:-${CNB_ISSUE_IID:-}}"
else
  # 兼容旧用法：第二个参数直接是 Issue IID
  TARGET_TYPE="issue"
  ISSUE_IID="${2:-${CNB_ISSUE_IID:-}}"
fi
REPO_SLUG="${CNB_REPO_SLUG:-${1:-}}"

if [ "${COMMENT_LIB_ONLY:-0}" != "1" ]; then
  : "${REPO_SLUG:?REPO_SLUG is required. Set CNB_REPO_SLUG or pass it as the first argument.}"
  : "${ISSUE_IID:?ISSUE_IID is required. Set CNB_ISSUE_IID or pass it as the target number argument.}"
fi

# 未指定角色时默认 CodeBuddy（兼容/兜底角色，也是唯一支持 API 触发的身份）
# 跨组织场景（T-022）：目标仓库 REPO_SLUG ≠ NPC 所属仓库时，@ 必须带 NPC 所属仓库前缀，
#   即 @<NPC所属repo>(<角色>)，否则目标仓库找不到该 NPC（这正是 i.o/x Issue #2
#   「只能用中书令、其他 NPC 调不动」的表象成因之一）。
# NPC_HOME_SLUG：NPC 所属仓库（默认当前 CNB_REPO_SLUG）；REPO_SLUG：目标仓库。
NPC_HOME_SLUG="${NPC_HOME_SLUG:-${CNB_REPO_SLUG:-}}"
if [ -n "${NPC_NAME:-}" ]; then
  if [ -n "$NPC_HOME_SLUG" ] && [ -n "$REPO_SLUG" ] && [ "$NPC_HOME_SLUG" != "$REPO_SLUG" ]; then
    # 跨组织：@ 前缀必须指向 NPC 所属仓库
    NPC_MENTION="@${NPC_HOME_SLUG}(${NPC_NAME})"
  else
    NPC_MENTION="@${REPO_SLUG}(${NPC_NAME})"
  fi
else
  NPC_MENTION="@CodeBuddy"
fi

DEFAULT_COMMENT_BODY='请按 AGENTS.md 与 TRACK.md 执行本轮任务。'
COMMENT_BODY="${COMMENT_BODY:-$DEFAULT_COMMENT_BODY}"

# @ 必须独立成段：前置换行，避免被解析进引用/列表而静默失效
COMMENT_BODY="${NPC_MENTION}

${COMMENT_BODY}"

# JSON 转义（抽出为函数，便于 scripts/tests/ 单测）
escape_json() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//$'\n'/\\n}"
  s="${s//$'\r'/\\r}"
  s="${s//$'\t'/\\t}"
  printf '%s' "$s"
}

COMMENT_BODY_ESCAPED="$(escape_json "$COMMENT_BODY")"

# 测试可 source：COMMENT_LIB_ONLY=1 时只加载函数，不发评论
if [ "${COMMENT_LIB_ONLY:-0}" != "1" ]; then
  # 按目标类型路由 API：issue → issues/post-issue-comment；pr → pulls/post-pull-comment
  MODULE="issues"; TOOL="post-issue-comment"
  if [ "$TARGET_TYPE" = "pr" ]; then
    MODULE="pulls"; TOOL="post-pull-comment"
  fi
  # 优先 --body-file + --work-mode（CLI ≥1.15 原生支持，彻底绕开 JSON 转义歧义）；
  # 老版本 CLI 回退 --module/--tool JSON 方式
  # 先把 --help 输出整体捕获再匹配，而非 grep -q 直连管道：
  # grep -q 在首行命中后即关闭管道，写入方可能收 SIGPIPE，偶发使探测结果丢失、误走 legacy 分支。
  cli_help="$(cnb "$MODULE" "$TOOL" --help 2>/dev/null || true)"
  if printf '%s' "$cli_help" | grep -q -- '--body-file'; then
    # 不用 exec + EXIT trap（exec 替换进程后 trap 不执行，临时文件会泄漏，刑部警告项）；
    # 用 || rc=$? 捕获退出码，避免 set -e 在清理前直接杀掉 shell，成功/失败都保证清理
    BODY_FILE="$(mktemp)"
    printf '%s' "$COMMENT_BODY" > "$BODY_FILE"
    rc=0
    cnb "$MODULE" "$TOOL" \
      --repo "$REPO_SLUG" --number "$ISSUE_IID" \
      --body-file "$BODY_FILE" --work-mode || rc=$?
    rm -f "$BODY_FILE"
    exit $rc
  else
    exec cnb --module "$MODULE" --tool "$TOOL" \
      --path "{\"repo\": \"${REPO_SLUG}\", \"number\": ${ISSUE_IID}}" \
      --data "{\"body\": \"${COMMENT_BODY_ESCAPED}\", \"work_mode\": true}"
  fi
fi
