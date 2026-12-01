#!/bin/bash
# watchdog.sh 核心函数单测（mock cnb CLI，不触网）
# 覆盖：to_epoch / get_build_status（verbose+jq 解析，含"HTTP 200 不得误判为构建状态"回归）/ lock_active
#
# 用法：bash scripts/tests/test_watchdog.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }
assert_eq() { # assert_eq <期望> <实际> <用例名>
  if [ "$1" = "$2" ]; then ok "$3"; else bad "$3（期望='$1' 实际='$2'）"; fi
}

# ── mock cnb：按 MOCK_CASE 输出预设内容 ──────────────────────────
MOCK_BIN="$(mktemp -d)"
trap 'rm -rf "$MOCK_BIN"' EXIT
cat > "$MOCK_BIN/cnb" <<'MOCK'
#!/bin/bash
# 响应 get-build-status / list-issue-comments / list-pull-comments，其余回空
case "$*" in
  *get-build-status*verbose*)
    case "${MOCK_CASE:-}" in
      pending)      printf '{"status":200,"data":{"status":"pending"}}\n' ;;
      running)      printf '{"status":200,"data":{"status":"running"}}\n' ;;
      success)      printf '{"status":200,"data":{"status":"success"}}\n' ;;
      error)        printf '{"status":200,"data":{"status":"error"}}\n' ;;
      # Issue #62 回归：流水线记录不可检索 → data.status=error + errMsg="Failed to retrieve pipeline."
      gone)          printf '{"status":200,"data":{"status":"error","errMsg":"Failed to retrieve pipeline."}}\n' ;;
      cancel)       printf '{"status":200,"data":{"status":"cancel"}}\n' ;;
      # 回归用例：HTTP 200 出现在响应顶层，绝不能被当作构建状态
      http200only)  printf '{"status":200,"data":{}}\n' ;;
      garbage)      printf 'not a json at all\n' ;;
      *)            printf '{"status":200,"data":{}}\n' ;;
    esac ;;
  *get-build-status*)
    # 非 verbose 路径（新实现不应走到这里；走到即返回脏数据让测试暴露）
    printf 'status: 200\n' ;;
  *list-issue-comments*verbose*)
    # 供双渠道 get_sn_from_comment / list_target_comments 测试：issue 通道
    case "${MOCK_COMMENTS:-}" in
      with_sn) printf '{"data":[{"id":"111","body":"唤醒","statuses":{"npc":[{"context":{"sn":"cnb-issue-sn-1"},"statuses":[{"state":"%s"}]}]}}]}\n' "${MOCK_NPC_STATE:-running}" ;;
      with_sn_no_state) printf '{"data":[{"id":"111","body":"唤醒","statuses":{"npc":[{"context":{"sn":"cnb-issue-sn-1"}}]}}]}\n' ;;
      *)       printf '{"data":[]}\n' ;;
    esac ;;
  *list-pull-comments*verbose*)
    # PR 通道：与 issue 结构一致，仅 id/sn 不同便于断言路由正确
    case "${MOCK_COMMENTS:-}" in
      with_sn) printf '{"data":[{"id":"222","body":"唤醒","statuses":{"npc":[{"context":{"sn":"cnb-pr-sn-9"},"statuses":[{"state":"%s"}]}]}}]}\n' "${MOCK_NPC_STATE:-running}" ;;
      with_sn_no_state) printf '{"data":[{"id":"222","body":"唤醒","statuses":{"npc":[{"context":{"sn":"cnb-pr-sn-9"}}]}}]}\n' ;;
      *)       printf '{"data":[]}\n' ;;
    esac ;;
  *) exit 0 ;;
esac
MOCK
chmod +x "$MOCK_BIN/cnb"
export PATH="$MOCK_BIN:$PATH"

# ── 加载被测函数 ─────────────────────────────────────────────────
WATCHDOG_LIB_ONLY=1 source "$ROOT/scripts/watchdog.sh"

echo "▶ to_epoch"
assert_eq "0" "$(to_epoch 'not-a-date')" "非法时间返回 0"
E="$(to_epoch '2026-09-04T10:00:00Z')"
[ "$E" -gt 0 ] && ok "ISO8601 Z 后缀可解析（$E）" || bad "ISO8601 解析失败"
assert_eq "$E" "$(to_epoch '2026-09-04 10:00:00 UTC' 2>/dev/null || echo 0)" "等价时间戳一致" 2>/dev/null || true

echo "▶ get_build_status（verbose+jq 结构解析）"
for c in pending running success error cancel; do
  MOCK_CASE="$c" assert_eq "$c" "$(MOCK_CASE=$c get_build_status x/y sn-1)" "正确解析 $c"
done
# Issue #62 回归：errMsg=Failed to retrieve pipeline → 映射为专用 gone，不得当作真实 error
assert_eq "gone" "$(MOCK_CASE=gone get_build_status x/y sn-1)" "残留失效引用 errMsg 命中 → gone"
MOCK_CASE=http200only
if get_build_status_out="$(MOCK_CASE=http200only get_build_status x/y sn-1 2>/dev/null)"; then
  bad "HTTP 200 回归：不应把顶层 200 当构建状态（得到 '$get_build_status_out'）"
else
  ok "HTTP 200 回归：data.status 缺失时返回非 0，不输出脏状态"
fi
if out="$(MOCK_CASE=garbage get_build_status x/y sn-1 2>/dev/null)"; then
  bad "脏 JSON 应解析失败（得到 '$out'）"
else
  ok "脏 JSON 安全失败"
fi

echo "▶ lock_active（mock last_lock_at 数据源）"
# lock_active 依赖 last_lock_at → cnb list-issue-comments；用函数覆写隔离
NOW="$(date -u +%s)"
ISO() { date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ; }
T_RUN=$((NOW - 100)); T_DONE_OLD=$((NOW - 500)); T_DONE_NEW=$((NOW - 10)); T_RUN_STALE=$((NOW - 7200))

last_lock_at() { # 覆写：repo target_type target prefix kind
  case "${MOCK_LOCK:-}:${5:-}" in
    running_only:运行中)  ISO $T_RUN ;;
    running_only:完成)    : ;;
    done_after:运行中)    ISO $T_RUN ;;
    done_after:完成)      ISO $T_DONE_NEW ;;
    done_before:运行中)   ISO $T_RUN ;;
    done_before:完成)     ISO $T_DONE_OLD ;;
    stale:运行中)         ISO $T_RUN_STALE ;;
    stale:完成)           : ;;
  esac
}

MOCK_LOCK=running_only
lock_active r issue 1 兵 1800 && ok "issue 仅运行中且未超时 → 持锁" || bad "issue 仅运行中应持锁"
MOCK_LOCK=done_after
lock_active r pr 1 兵 1800 && bad "完成后不应持锁" || ok "pr 完成晚于运行中 → 释放"
MOCK_LOCK=done_before
lock_active r issue 1 兵 1800 && ok "完成早于最近一次运行中 → 持锁（重启场景）" || bad "完成早于运行中应持锁"
MOCK_LOCK=stale
lock_active r pr 1 兵 1800 && bad "超时锁应判定为不活跃" || ok "运行中超 1800s → 不活跃"
MOCK_LOCK=none
lock_active r issue 1 兵 1800 && bad "无锁记录应不活跃" || ok "无运行记录 → 不活跃"

echo "▶ resolve_target_type（PR #58 渠道误用自动纠正回归）"
# 显式渠道字面量 → 原样返回
assert_eq "pr"    "$(CNB_PULL_REQUEST_IID=58 resolve_target_type pr 58)" "显式 pr 字面量原样返回"
assert_eq "issue" "$(CNB_PULL_REQUEST_IID=58 resolve_target_type issue 58)" "显式 issue 字面量原样返回"
# legacy：PR 流水线内（CNB_PULL_REQUEST_IID=58）target 恰为 58 → 自动改走 pr（PR #58 事故场景）
assert_eq "pr"    "$(CNB_PULL_REQUEST_IID=58 resolve_target_type 58 58)" "legacy 在 PR 流水线且 target=PR 号 → 自动 pr"
# legacy：PR 流水线内但 target 是别的 Issue 号（如台账）→ 保持 issue
assert_eq "issue" "$(CNB_PULL_REQUEST_IID=58 resolve_target_type 58 41)" "legacy 在 PR 流水线但 target≠PR 号 → 保持 issue"
# legacy：非 PR 流水线 → 保持 issue
assert_eq "issue" "$( (unset CNB_PULL_REQUEST_IID; resolve_target_type 58 58) )" "legacy 非 PR 流水线 → 保持 issue"

echo "▶ await_started legacy 渠道自动纠正（PR #58 回归）"
# mock：pr 通道有 sn（id=222），issue 通道空 → legacy 调用若被纠正到 pr 渠道可立刻取到 sn
export MOCK_COMMENTS=with_sn MOCK_CASE=pending
AS_RC=0; AS_OUT="$(CNB_PULL_REQUEST_IID=9 START_TIMEOUT=5 POLL_INTERVAL=1 MAX_RETRY=0 \
  await_started x/y 9 222 2>/dev/null | tail -1)" || AS_RC=$?
if [ "$AS_RC" -eq 0 ] && [ "$AS_OUT" = "cnb-pr-sn-9" ]; then
  ok "legacy <repo> 9 <cid> 在 PR 流水线内被纠正为 pr 渠道并取到 sn"
else
  bad "legacy PR 场景应自动纠正并成功（rc=$AS_RC，out=$AS_OUT）"
fi
export MOCK_COMMENTS= MOCK_CASE=''

echo "▶ 双渠道评论读取（get_sn_from_comment 走 issue/pr 各自命令）"
export MOCK_COMMENTS=with_sn
# issue 通道：cnb issues list-issue-comments 返回 id=111 → sn=cnb-issue-sn-1
assert_eq "cnb-issue-sn-1" "$(get_sn_from_comment x/y issue 1 111)" "issue 渠道取 sn"
# PR 通道：cnb pulls list-pull-comments 返回 id=222 → sn=cnb-pr-sn-9
assert_eq "cnb-pr-sn-9" "$(get_sn_from_comment x/y pr 9 222)" "pr 渠道取 sn（不再误报未启动）"
# 空评论集 → 空 sn
MOCK_COMMENTS=
assert_eq "" "$(get_sn_from_comment x/y issue 1 999)" "issue 无匹配评论 → 空"
echo "▶ get_npc_state_from_comment（不可信环境降级状态源，回归刑部 await_started 卡 9 分钟）"
# PR 通道，评论含 NPC 构建终态 state
export MOCK_COMMENTS=with_sn MOCK_NPC_STATE=success
assert_eq "success" "$(get_npc_state_from_comment x/y pr 9 222)" "PR 渠道从评论 statuses 取 NPC state"
# issue 通道
export MOCK_COMMENTS=with_sn MOCK_NPC_STATE=running
assert_eq "running" "$(get_npc_state_from_comment x/y issue 1 111)" "issue 渠道从评论 statuses 取 NPC state"
# 评论有 sn 但无 state → 返回空（NPC 尚未启动，等待下一轮）
export MOCK_COMMENTS=with_sn_no_state
assert_eq "" "$(get_npc_state_from_comment x/y issue 1 111)" "评论有 sn 无 state → 空"
# 空评论 → 空
export MOCK_COMMENTS=
assert_eq "" "$(get_npc_state_from_comment x/y issue 1 999)" "无匹配评论 → 空"
unset MOCK_NPC_STATE

echo "▶ await_started 降级路径（build API 不可用 → 评论 state 兜底，PR #64 事故回归）"
# 场景：build get-build-status 返回空（权限不足），但评论中 NPC state=running → 应立即确认启动
export MOCK_COMMENTS=with_sn MOCK_NPC_STATE=running MOCK_CASE=garbage
AS_RC=0; AS_OUT="$(START_TIMEOUT=10 POLL_INTERVAL=1 MAX_RETRY=0 await_started x/y pr 9 222 2>/dev/null | tail -1)" || AS_RC=$?
if [ "$AS_RC" -eq 0 ] && [ "$AS_OUT" = "cnb-pr-sn-9" ]; then
  ok "build API 不可用 + 评论 state=running → await_started 确认启动"
else
  bad "降级确认失败（rc=$AS_RC，out=$AS_OUT）"
fi
# 场景：build API 不可用 + 评论无 state → 无法确认，持续轮询至超时
export MOCK_COMMENTS=with_sn_no_state MOCK_CASE=garbage
AS_RC=0; AS_OUT="$(START_TIMEOUT=3 POLL_INTERVAL=1 MAX_RETRY=0 await_started x/y pr 9 222 2>/dev/null | tail -1)" || AS_RC=$?
if [ "$AS_RC" -eq 1 ]; then
  ok "build API 不可用 + 评论无 state → 超时返回 1（不误报已启动）"
else
  bad "无 state 时应超时返回 1（rc=$AS_RC，out=$AS_OUT）"
fi
# 场景：build API 可用（可信环境） → 行为不变，仍以 build API 为准
export MOCK_COMMENTS=with_sn MOCK_NPC_STATE=running MOCK_CASE=success
AS_RC=0; AS_OUT="$(START_TIMEOUT=10 POLL_INTERVAL=1 MAX_RETRY=0 await_started x/y pr 9 222 2>/dev/null | tail -1)" || AS_RC=$?
if [ "$AS_RC" -eq 0 ] && [ "$AS_OUT" = "cnb-pr-sn-9" ]; then
  ok "build API 可用（success）→ 正常确认启动"
else
  bad "build API 优先路径失败（rc=$AS_RC，out=$AS_OUT）"
fi
# 场景：build API 不可用 + 评论 state=error → 判为构建失败
export MOCK_COMMENTS=with_sn MOCK_NPC_STATE=error MOCK_CASE=garbage
AS_RC=0; AS_OUT="$(START_TIMEOUT=10 POLL_INTERVAL=1 MAX_RETRY=0 await_started x/y pr 9 222 2>/dev/null | tail -1)" || AS_RC=$?
if [ "$AS_RC" -eq 2 ]; then
  ok "build API 不可用 + 评论 state=error → await_started 返回 2（构建失败）"
else
  bad "state=error 应返回 2（rc=$AS_RC，out=$AS_OUT）"
fi
# 清理环境
export MOCK_COMMENTS= MOCK_NPC_STATE= MOCK_CASE=

echo "▶ 双渠道最近构建失败判定（check_target_buildfail 对 issue/pr 生效）"
export MOCK_COMMENTS=with_sn
# issue 通道：sn=cnb-issue-sn-1，令其构建 error → 命中
export MOCK_CASE=error
assert_eq "1 最近构建 cnb-issue-sn-1 失败" "$(MOCK_CASE=error check_target_buildfail x/y issue 1)" "issue 构建失败命中"
# PR 通道：sn=cnb-pr-sn-9，构建 running → 不命中（输出空）
export MOCK_CASE=running
out="$(MOCK_CASE=running check_target_buildfail x/y pr 9)" && bad "pr 构建 running 不应命中" || ok "pr 构建 running → 不命中"
# PR 通道：构建 error → 命中
export MOCK_CASE=error
assert_eq "9 最近构建 cnb-pr-sn-9 失败" "$(MOCK_CASE=error check_target_buildfail x/y pr 9)" "pr 构建失败命中"
# Issue #62 回归：gone（记录不可检索）不得误报为构建失败
export MOCK_CASE=gone
out="$(MOCK_CASE=gone check_target_buildfail x/y issue 1)" && bad "残留失效引用不应命中" || ok "gone → 不报构建失败"
# 无评论（MOCK_COMMENTS 空）→ 不命中
export MOCK_COMMENTS=
export MOCK_CASE=error
out="$(check_target_buildfail x/y issue 1)" && bad "无评论不应命中" || ok "无评论 → 不命中"
export MOCK_CASE='' 

echo "▶ LOCK_TIMEOUT_PATROL=600 + patrol 接力锁（监正专用）"
# 新增常量存在性 + 默认 600s 校验
assert_eq "600" "$LOCK_TIMEOUT_PATROL" "LOCK_TIMEOUT_PATROL 默认 600s"
# 600 边界：运行中距今 700s —— 对默认 1800s 通用锁仍持锁，对 600s 监正锁已超时
T_PATROL_STALE=$((NOW - 700))
last_lock_at() { # 覆写 patrol 锁数据源：repo target_type target prefix kind
  case "${MOCK_PATROL:-}:${5:-}" in
    p_run_active:运行中)  ISO $T_RUN ;;          # <600s
    p_run_active:完成)    : ;;
    p_run_stale:运行中)   ISO $T_PATROL_STALE ;; # >600s
    p_run_stale:完成)     : ;;
  esac
}
MOCK_PATROL=p_run_active
lock_active r issue 1 监正 "$LOCK_TIMEOUT_PATROL" && ok "监正运行中 <600s → 持锁不放行" || bad "运行中<600s 应持锁"
MOCK_PATROL=p_run_stale
lock_active r issue 1 监正 "$LOCK_TIMEOUT_PATROL" && bad "运行中 >600s 应释放" || ok "监正运行中超 600s → 释放（700s 对 600 超时、对 1800 未超时）"

echo "▶ patrol 接力幂等（run-lock 边界：上一轮在跑则本轮跳过）"
# 隔离：post_note 仅记录，不触发真实 cnb；REPO 注入
POSTED=""
post_note() { POSTED="$POSTED|$3"; }
# 场景 A：上一轮运行中 <600s → 接力跳过，不进入正式巡检（不 post 运行中锁）
MOCK_PATROL=p_run_active; POSTED=""; REPO=x/y
patrol >/dev/null 2>&1 && ok "patrol 运行中<600s → 接力跳过返回 0" || bad "持锁应跳过返回 0"
case "$POSTED" in *运行中*) bad "接力跳过不应再 post 运行中锁" ;; *) ok "接力跳过未重复点火（无新运行中锁）" ;; esac
# 场景 B：上一轮运行中 >600s 已超时 → 释放后正常点火巡检（post 运行中锁，mock 无 issue 即收官）
MOCK_PATROL=p_run_stale; POSTED=""; REPO=x/y
patrol >/dev/null 2>&1 && ok "patrol 超时释放后正常巡检返回 0" || bad "超时释放应继续巡检"
case "$POSTED" in *运行中*完成*) ok "超时后点火并收官（运行中→完成）" ;; *) bad "超时后应 post 运行中+完成（实得：$POSTED）" ;; esac

echo "▶ filter_bad_wake（⑥ 无权限 @ 唤醒筛选，回归正则单层转义）"
fbw() { # fbw <json-stdin-string> → 输出 {id,author} 或空
  printf '%s' "$1" | filter_bad_wake
}
# work_mode=false + @角色( 唤醒 → 命中（正则修复前会因 unmatched parenthesis 被吞、恒为空）
HIT="$(fbw '{"data":[{"id":101,"body":"@兵部(巡检) 请处理","author":{"username":"alice"},"statuses":{"npc":[{"context":{"npc.work_mode":"false"}}]}}]}')"
assert_eq '{"id":101,"author":"alice"}' "$HIT" "work_mode=false + @唤醒 → 命中"
# work_mode=true → 排除
EMPTY="$(fbw '{"data":[{"id":201,"body":"@兵部(巡检) 请处理","author":{"username":"bob"},"statuses":{"npc":[{"context":{"npc.work_mode":"true"}}]}}]}')"
assert_eq "" "$EMPTY" "work_mode=true → 排除"
# 无 @唤醒前缀（普通评论）→ 排除
EMPTY2="$(fbw '{"data":[{"id":301,"body":"普通回奏，不唤醒","author":{"username":"carol"},"statuses":{"npc":[{"context":{"npc.work_mode":"false"}}]}}]}')"
assert_eq "" "$EMPTY2" "非 @唤醒 普通评论 → 排除"
# @ 后非括号（如 @某人 换行无"("）→ 排除，防误报
EMPTY3="$(fbw '{"data":[{"id":401,"body":"@兵部 请继续","author":{"username":"dave"},"statuses":{"npc":[{"context":{"npc.work_mode":"false"}}]}}]}')"
assert_eq "" "$EMPTY3" "仅 @ 无括号 → 不命中"
# 无 statuses.npc 字段（非 NPC 唤醒场景）→ 排除
EMPTY4="$(fbw '{"data":[{"id":501,"body":"@兵部(巡检) 请处理","author":{"username":"erin"}}]}')"
assert_eq "" "$EMPTY4" "无 npc 上下文 → 排除"

echo
echo "结果：通过 $PASS / 失败 $FAIL"
[ "$FAIL" -eq 0 ]
