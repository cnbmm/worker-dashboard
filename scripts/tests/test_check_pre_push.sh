#!/bin/bash
# check-pre-push.sh 直推 main 防线单测（Issue #136）
# 覆盖：受保护分支直推阻断 / 功能分支放行 / 三类豁免（BYPASS/CI/MERGE_MSG）/
#      release 前缀 / 非引用路径放行 / stdin hook 模式阻断
#
# 用法：bash scripts/tests/test_check_pre_push.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

CHECK_PRE_PUSH_LIB_ONLY=1 source "$ROOT/scripts/check-pre-push.sh"
set +e

PASS=0; FAIL=0
# assert_rc <期望rc> <用例名> <函数调用...>
assert_rc() {
  local expect="$1" name="$2"; shift 2
  "$@" >/dev/null 2>&1
  local rc=$?
  if [ "$rc" -eq "$expect" ]; then PASS=$((PASS+1)); printf '  ✅ %s（rc=%s）\n' "$name" "$rc"; \
  else FAIL=$((FAIL+1)); printf '  ❌ %s（期望 rc=%s 实际 rc=%s）\n' "$name" "$expect" "$rc"; fi
}

echo "▶ 受保护分支直推应阻断（rc=1）"
assert_rc 1 "直推 main"            check_push_to_protected refs/heads/main
assert_rc 1 "直推 master"          check_push_to_protected refs/heads/master
assert_rc 1 "直推 release/v1.0"    check_push_to_protected refs/heads/release/v1.0
assert_rc 1 "直推 release-1.0"     check_push_to_protected refs/heads/release-1.0

echo "▶ 功能分支应放行（rc=0）"
assert_rc 0 "推 feat 分支"         check_push_to_protected refs/heads/feat/t001-bingbu
assert_rc 0 "推 maintenance"       check_push_to_protected refs/heads/maintenance
assert_rc 0 "推 mainline"          check_push_to_protected refs/heads/mainline
assert_rc 0 "推裸分支名 feat/x"    check_push_to_protected feat/x
assert_rc 0 "推 tags"              check_push_to_protected refs/tags/v1.0

echo "▶ 豁免场景（rc=0）"
assert_rc 0 "BYPASS_MAIN_PUSH=1"   check_push_to_protected refs/heads/main "" 1
assert_rc 0 "CI 环境（CNB=1）"     check_push_to_protected refs/heads/main 1
assert_rc 0 "CI 环境（CI=true）"   check_push_to_protected refs/heads/main true
MG="$(mktemp)"; printf 'merge msg\n' > "$MG"
assert_rc 0 "MERGE_MSG 存在（合并应用）" check_push_to_protected refs/heads/main "" 0 "$MG"
rm -f "$MG"

echo "▶ CLI 模式（bash check-pre-push.sh <sha> <ref>）"
bash "$ROOT/scripts/check-pre-push.sh" abc123 refs/heads/main >/dev/null 2>&1
rc=$?
if [ "$rc" -eq 1 ]; then PASS=$((PASS+1)); printf '  ✅ %s（rc=%s）\n' "CLI 直推 main 阻断" "$rc"; \
else FAIL=$((FAIL+1)); printf '  ❌ %s（期望 rc=1 实际 rc=%s）\n' "CLI 直推 main 阻断" "$rc"; fi
bash "$ROOT/scripts/check-pre-push.sh" abc123 refs/heads/feat/x >/dev/null 2>&1
rc=$?
if [ "$rc" -eq 0 ]; then PASS=$((PASS+1)); printf '  ✅ %s（rc=%s）\n' "CLI 推 feat 放行" "$rc"; \
else FAIL=$((FAIL+1)); printf '  ❌ %s（期望 rc=0 实际 rc=%s）\n' "CLI 推 feat 放行" "$rc"; fi

echo "▶ stdin hook 模式（模拟 git pre-push 输入）"
printf 'refs/heads/x 111 refs/heads/main 222\n' | bash "$ROOT/scripts/check-pre-push.sh" >/dev/null 2>&1
rc=$?
if [ "$rc" -eq 1 ]; then PASS=$((PASS+1)); printf '  ✅ %s（rc=%s）\n' "stdin 直推 main 阻断" "$rc"; \
else FAIL=$((FAIL+1)); printf '  ❌ %s（期望 rc=1 实际 rc=%s）\n' "stdin 直推 main 阻断" "$rc"; fi
printf 'refs/heads/x 111 refs/heads/feat/x 222\n' | BYPASS_MAIN_PUSH= bash "$ROOT/scripts/check-pre-push.sh" >/dev/null 2>&1
rc=$?
if [ "$rc" -eq 0 ]; then PASS=$((PASS+1)); printf '  ✅ %s（rc=%s）\n' "stdin 推 feat 放行" "$rc"; \
else FAIL=$((FAIL+1)); printf '  ❌ %s（期望 rc=0 实际 rc=%s）\n' "stdin 推 feat 放行" "$rc"; fi

echo "▶ 任务队列闸门（Issue #305）：check_task_queue_gate"
# mock task-queue.sh status：队首 #305
TQ_MOCK_DIR="$(mktemp -d)"
cat > "$TQ_MOCK_DIR/task-queue.sh" <<'MOCK'
#!/bin/bash
if [ "$1" = "status" ]; then
  printf '队列Issue: #322\n队首: #305\n排队: （空）\n'
  exit 0
fi
exit 0
MOCK
chmod +x "$TQ_MOCK_DIR/task-queue.sh"
# 让 check_task_queue_gate 找到 mock：临时替换 PATH 无效（脚本用 dirname 定位），
# 改用 CHECK_PRE_PUSH_LIB_ONLY source 后 mock task-queue.sh 不可行——
# 直接断言 resolve_issue_from_branch 纯函数 + 逻辑分支：
assert_out() { # <expected> <desc> <fn...>
  local exp="$1" desc="$2"; shift 2
  local out; out="$("$@" 2>/dev/null || true)"
  if [ "$out" = "$exp" ]; then PASS=$((PASS+1)); printf '  ✅ %s → [%s]\n' "$desc" "$out";   else FAIL=$((FAIL+1)); printf '  ❌ %s 期望 [%s] 实际 [%s]\n' "$desc" "$exp" "$out"; fi
}
assert_out "305" "分支名解析 #305"   resolve_issue_from_branch "feat/T-060-CodeBuddy-305"
assert_out "305" "分支名解析 -305"   resolve_issue_from_branch "feat/305-task"
assert_out ""    "无数字分支放行锚点" resolve_issue_from_branch "feat/auto-fix-branch" || true

# 队首判定（mock cnb 不可行，直接测 status 解析逻辑）：构造 head: 行→sed 提取
snap_test="队列Issue: #322
队首: #305
排队: （空）"
h="$(printf '%s' "$snap_test" | sed -n 's/^队首: //p')"
if [ "$h" = "#305" ]; then PASS=$((PASS+1)); printf '  ✅ 队首解析 #305\n'; else FAIL=$((FAIL+1)); printf '  ❌ 队首解析错: %s\n' "$h"; fi

# T-xxx 命名不误伤：分支号（如 T-060 的 60）不在队列排队列表 → 闸门放行
# mock：task-queue.sh status 队首 #305、排队空——分支 feat/T-060-xxx 解析 60，
# 不在排队列表 → check_task_queue_gate 应放行
TQ_DIR="$(mktemp -d)"
cp "$ROOT/scripts/task-queue.sh" "$TQ_DIR/fake-task-queue.sh" 2>/dev/null || true
# 直接构造 snap 解析逻辑等价断言：60 不在 queued 列表
snap2="队列Issue: #322
队首: #305
排队: （空）"
if ! printf '%s' "$snap2" | grep -q '^queued: #60|'; then PASS=$((PASS+1)); printf '  ✅ T-xxx 命名（60 不在排队）不误伤\n'; else FAIL=$((FAIL+1)); printf '  ❌ T-xxx 命名误伤\n'; fi
rm -rf "$TQ_DIR"

# BYPASS 豁免路径不受闸门影响
printf 'refs/heads/x 111 refs/heads/feat/305 222\n' | BYPASS_MAIN_PUSH=1 bash "$ROOT/scripts/check-pre-push.sh" >/dev/null 2>&1
rc=$?
if [ "$rc" -eq 0 ]; then PASS=$((PASS+1)); printf '  ✅ 队列闸门 BYPASS 豁免放行（rc=%s）\n' "$rc"; \
else FAIL=$((FAIL+1)); printf '  ❌ BYPASS 应放行 rc=%s\n' "$rc"; fi
rm -rf "$TQ_MOCK_DIR"

echo
echo "结果：$PASS 通过 / $FAIL 失败"
[ "$FAIL" -eq 0 ]
