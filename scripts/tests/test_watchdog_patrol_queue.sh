#!/bin/bash
# patrol ⑪ 任务队列推进集成测试（PR #313 · Issue #305）
#   覆盖全路径：队首超时 → 强制释放（release 传真实队首 issue 号，非字面 stale-head）
#   → FIFO 放行下一棒；以及不超时不动、队首在位 next 不动作、release 防呆。
#
# 核心回归点：早期缺陷是 `task-queue.sh release stale-head`——release 形参应为
# 队首 issue 号，传字面 stale-head 会落垃圾协议行 `任务队列: 完成 | #stale-head`
# 且绕过真实队首导致双写并发。本测试从 patrol 入口端到端验证。
#
# 用法：bash scripts/tests/test_watchdog_patrol_queue.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }
assert_eq(){ [ "$1" = "$2" ] && ok "$3" || bad "$3（期望=$1 实际=$2）"; }

MOCK_BIN="$(mktemp -d)"
export MOCK_RECORD="$(mktemp)"
export TQ_CALLS="$(mktemp)"      # patrol 对 task-queue.sh 的子进程调用记录
export TQ_STATE="$(mktemp)"      # mock task-queue.sh 的内部状态（存根 Issue 数据源）
trap 'rm -rf "$MOCK_BIN" "$MOCK_RECORD" "$TQ_CALLS" "$TQ_STATE"' EXIT

# ── mock post_issue_comment.sh：wake() 落点，只记录
cat > "$MOCK_BIN/post_issue_comment.sh" <<'MWAKE'
#!/bin/bash
printf '%s\n' "$*" >> "${MOCK_RECORD}"
exit 0
MWAKE
chmod +x "$MOCK_BIN/post_issue_comment.sh"

# ── mock cnb：open Issue 空评论 + open PR 空
cat > "$MOCK_BIN/cnb" <<'MCNB'
#!/bin/bash
case "$*" in
  *"issues list-issues"*)          printf '{"data":[{"number":90,"labels":[],"comment_count":0,"updated_at":"2026-09-07T01:00:00Z","created_at":"2026-09-07T01:00:00Z","assignees":[],"author":{"username":"human_x"}}]}\n' ;;
  *"pulls list-pulls"*)            printf '{"data":[]}\n' ;;
  *"list-issue-comments"*|*"list-pull-comments"*) printf '{"data":[]}\n' ;;
  *"build get-build-status"*)       printf '{"status":200,"data":{}}\n' ;;
  *) exit 0 ;;
esac
MCNB
chmod +x "$MOCK_BIN/cnb"
export PATH="$MOCK_BIN:$PATH"

# ── mock task-queue.sh：可编程存根
#   状态文件（TQ_STATE）三行：
#     head:<issue 号纯数字或空>       当前队首（含占位时间由 STALE 决定）
#     stale:<0|1>                     head_is_stale 返回
#     queued:<issue>,<issue>,...       排队（FIFO 序）
#   调用记录（TQ_CALLS）：每次被调用追加 "release <arg>" 或 "next"
#   release 语义按修复后协议实现：参数非纯数字 → rc=2 拒绝；否则落一行到 TQ_STATE 的 done 记录
cat > "$MOCK_BIN/task-queue.sh" <<'MTQ'
#!/bin/bash
STATE="${TQ_STATE:?}" ; CALLS="${TQ_CALLS:?}"
get() { sed -n "s/^$1://p" "$STATE" | head -1; }
if [ "${TASKQ_LIB_ONLY:-0}" != "1" ]; then
cmd="${1:-}"
case "$cmd" in
  release)
    shift
    arg="${1:-}"
    printf 'release %s\n' "$arg" >> "$CALLS"
    case "${arg#\#}" in
      ''|*[!0-9]*) echo "[mock] release 参数非法: $arg" >&2; exit 2 ;;
    esac
    printf 'done:%s\n' "${arg#\#}" >> "$STATE"
    sed -i "s/^head:.*/head:/" "$STATE"    # 完成→队首释放（模拟真实协议行效果）
    exit 0 ;;
  next)
    printf 'next\n' >> "$CALLS"
    # 队首空且有排队 → 放行最早排队者，移出队列
    head="$(get head)"
    if [ -n "$head" ]; then exit 1; fi
    q="$(get queued)"
    [ -z "$q" ] && exit 1
    first="${q%%,*}"
    rest="${q#*,}"; [ "$rest" = "$q" ] && rest=""
    sed -i "s/^queued:.*/queued:$rest/" "$STATE"
    printf 'promoted:%s\n' "$first" >> "$STATE"
    exit 0 ;;
  *)
    # 其余子命令
    exit 0 ;;
esac
fi
MTQ
chmod +x "$MOCK_BIN/task-queue.sh"

# 但 patrol ⑪ 的 stale 判定不走 task-queue.sh 子进程的 release/next，而是
# `TASKQ_LIB_ONLY=1 ... bash -c 'source .../task-queue.sh; head_is_stale ...'`
# ——source 加载后调 head_is_stale + taskq_snapshot。mock 脚本需支持被 source：
# 追加函数定义（bash -c source 时执行到底部，无 main 分支副作用）
cat >> "$MOCK_BIN/task-queue.sh" <<'MTQ2'

# ── source 模式支持（TASKQ_LIB_ONLY=1 时 patrol 用 bash -c 'source …' 调用）──
taskq_snapshot() {
  local head; head="$(get head)"
  if [ -n "$head" ]; then
    printf 'head: #%s|角色|分支|%s\n' "$head" "$( [ "$(get stale)" = "1" ] && echo 1 || echo "$(date -u +%s)")"
  else
    printf 'head: \n'
  fi
  local q q1 r rest; q="$(get queued)"; rest="$q"
  while [ -n "$rest" ]; do
    q1="${rest%%,*}"; printf 'queued: #%s|角色|等待|%s\n' "$q1" "$(date -u +%s)"
    r="${rest#*,}"; [ "$r" = "$rest" ] && rest="" || rest="$r"
  done
}
head_is_stale() { [ "$(get stale)" = "1" ]; }
MTQ2

# patrol 用 `${SCRIPT_DIR}/task-queue.sh` 绝对路径调 mock —— 把 SCRIPT_DIR 指到 mock bin
# 做法：拷贝整个 scripts 目录到临时处并替换 task-queue.sh / post_issue_comment.sh
SANDBOX="$(mktemp -d)"
cp "$ROOT/scripts/watchdog.sh" "$SANDBOX/watchdog.sh"
cp "$MOCK_BIN/task-queue.sh" "$SANDBOX/task-queue.sh"
cp "$MOCK_BIN/post_issue_comment.sh" "$SANDBOX/post_issue_comment.sh"

WATCHDOG_LIB_ONLY=1 source "$SANDBOX/watchdog.sh"
post_note() { :; }
wake() { printf '%s|%s|%s\n' "$2" "$3" "$4" >> "${MOCK_RECORD}"; }

run_patrol() { REPO="x/y" LEDGER_ISSUE="1" TASKQ_ISSUE="322" patrol >/dev/null 2>&1; }

# ════════════════════════════════════════════════════════════════
echo "▶ 场景A：队首超时 → 强制释放传真实 issue 号（核心回归：非 stale-head）"
printf 'head:305\nstale:1\nqueued:308,309\n' > "$TQ_STATE"
: > "$TQ_CALLS"
run_patrol
rel="$(grep '^release ' "$TQ_CALLS" | head -1)"
assert_eq "release 305" "$rel" "强制放行 release 收到真实队首号 305"
grep -qx 'next' "$TQ_CALLS" && ok "release 后触发 next 补放行" || bad "next 未被调用: $(cat "$TQ_CALLS")"
promoted="$(sed -n 's/^promoted://p' "$TQ_STATE" | head -1)"
assert_eq "308" "$promoted" "next FIFO 放行最早排队者 308"
grep -qx 'done:305' "$TQ_STATE" && ok "队首 305 释放记录落档" || bad "缺释放记录: $(cat "$TQ_STATE")"

echo "▶ 场景B：队首未超时 → 不强制放行，仅常规 next 探测"
printf 'head:305\nstale:0\nqueued:308\n' > "$TQ_STATE"
: > "$TQ_CALLS"
run_patrol
if grep -q '^release ' "$TQ_CALLS"; then bad "未超时不应 release"; else ok "未超时 → 零 release 调用"; fi
grep -qx 'next' "$TQ_CALLS" && ok "常规 next 探测仍执行" || bad "常规 next 缺失"

echo "▶ 场景C：队首空 + 有排队（release 网络抖动后补放行路径）"
printf 'head:\nstale:0\nqueued:310,311\n' > "$TQ_STATE"
: > "$TQ_CALLS"
run_patrol
promoted="$(sed -n 's/^promoted://p' "$TQ_STATE" | head -1)"
assert_eq "310" "$promoted" "队首空 → next 补放行 310"
rel_n="$(grep -c '^release ' "$TQ_CALLS" || true)"
assert_eq "0" "$rel_n" "队首空不触发 release"

echo "▶ 场景D：队列全空 → 仅常规 next 探测，零副作用"
printf 'head:\nstale:0\nqueued:\n' > "$TQ_STATE"
: > "$TQ_CALLS"
run_patrol
rel_d="$(grep -c '^release ' "$TQ_CALLS" || true)"
prom_d="$(grep -c '^promoted:' "$TQ_STATE" || true)"
assert_eq "0" "$rel_d" "空队列 → 零 release"
assert_eq "0" "$prom_d" "空队列 → 零放行"

echo
echo "结果：通过 $PASS / 失败 $FAIL"
[ "$FAIL" -eq 0 ]
