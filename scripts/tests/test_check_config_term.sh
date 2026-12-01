#!/bin/bash
# check-config.sh §8 术语一致性守护（assert_term_label）单测
# 覆盖：权威标签「自动解冲=」存在判通过；同义异词回归形态「自动解冲突=」
#      判失败（正负双向，防 F1 #348 型回归假绿）；真实 watchdog.sh 现状判通过。
#
# 用法：bash scripts/tests/test_check_config_term.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

# lib 模式加载（只加载函数，不执行自检主逻辑）
CHECK_CONFIG_LIB_ONLY=1 source "$ROOT/scripts/check-config.sh"
set +e
# 静音 ok/err，计数由本脚本 assert 维护
ok() { :; }
err() { :; }

PASS=0; FAIL=0
# assert_term <期望rc 0|1> <样例文本(写入 tmp 模拟文件)> <用例名>
assert_term() {
  local expect="$1" sample="$2" name="$3" tf rc
  tf="$(mktemp)"
  printf '%s\n' "$sample" > "$tf"
  assert_term_label "$tf" "自动解冲" "自动解冲突" >/dev/null 2>&1
  rc=$?
  rm -f "$tf"
  if [ "$rc" -eq "$expect" ]; then PASS=$((PASS+1)); printf '  ✅ %s（rc=%s）\n' "$name" "$rc"; \
  else FAIL=$((FAIL+1)); printf '  ❌ %s（期望 rc=%s 实际 rc=%s）\n' "$name" "$expect" "$rc"; fi
}

echo "▶ 权威标签「自动解冲=」应判通过（rc=0）"
assert_term 0 '巡检结果：... 自动解冲=${resolved} 队列强制放行=${queue_forced}' \
  "权威标签 自动解冲= 通过"
assert_term 0 '自动解冲=0 合并停摆=0' "独立标签 自动解冲= 通过"

echo "▶ 同义异词回归形态「自动解冲突=」应判失败（rc=1，F1 #348 型）"
assert_term 1 '自动解冲突=${resolved}' "回归形态 自动解冲突= 判失败"
assert_term 1 '巡检完成：... 磨洋工=$slacker 自动解冲突=$resolved 队列强制放行=$queue_forced' \
  "日志行含 自动解冲突= 判失败"

echo "▶ 仅缺权威标签应判失败（守护空转防护，rc=1）"
assert_term 1 '完全没有术语的普通行' "缺权威标签 判失败"

echo "▶ 真实 watchdog.sh 现状应判通过（rc=0，勿回归）"
assert_term_label "$ROOT/scripts/watchdog.sh" "自动解冲" "自动解冲突" >/dev/null 2>&1
if [ $? -eq 0 ]; then PASS=$((PASS+1)); printf '  ✅ %s\n' "真实 watchdog.sh 通过"; \
else FAIL=$((FAIL+1)); printf '  ❌ %s\n' "真实 watchdog.sh 应通过"; fi

echo
if [ "$FAIL" -eq 0 ]; then echo "术语一致性单测全部通过：$PASS 项"; exit 0
else echo "术语一致性单测存在失败项：$FAIL 项"; exit 1; fi
