#!/bin/bash
# check-config.sh 单测循环失败分支 stderr 尾部明细 独立单测（T-053 收口 P2 附加条件②）
# 覆盖：run_one_test_script ——
#   ① 单测通过（rc=0）：输出「✅ 单测通过」，不打印 stderr 尾部，不置全局 fail；
#   ② 单测失败（rc=1）：输出「❌ 单测失败」，把失败单测的 stderr 尾部（tail -20，6 空格缩进）
#      打到 stdout，并置全局 fail=1（驱动 check-config.sh 最终退出码 1）。
# 全过保持「✅ 单测通过」+ 退出码 0 语义（下方 fail 计数/rc 断言覆盖）。
#
# 用法：bash scripts/tests/test_check_config_suite.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

# lib 模式加载（只加载函数，不执行自检主逻辑）；ok/err/fail 定义于 check-config.sh 顶部
CHECK_CONFIG_LIB_ONLY=1 source "$ROOT/scripts/check-config.sh"
# source 继承 check-config 顶部的 set -e，放开以便捕获"期望失败"的用例
set +e

PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }

# ── 构造 mock 单测脚本（临时目录；经 run_one_test_script 捕获的是 stderr）──
D="$(mktemp -d)"
trap 'rm -rf "$D"' EXIT

# ① 通过的 mock：正常退出 0，stderr 空
cat > "$D/pass.sh" <<'EOF'
#!/bin/bash
echo "pass-ok"
EOF

# ② 失败的 mock：向 stderr 写可辨识多行（>20 行验证 tail -20 截断）并退出 1
cat > "$D/fail.sh" <<'EOF'
#!/bin/bash
i=1
while [ $i -le 30 ]; do
  echo "stderr-line-$i" >&2
  i=$((i+1))
done
exit 1
EOF

echo "▶ 单测通过：rc=0、不打印 stderr 尾部、不置全局 fail"
fail=0
run_one_test_script "$D/pass.sh" >"$D/out1" 2>&1
rc=$?
OUT1="$(cat "$D/out1")"
if [ $rc -eq 0 ]; then ok "pass mock 返回 rc=0"; else bad "pass mock 返回 rc=$rc（期望 0）"; fi
if printf '%s' "$OUT1" | grep -q '单测通过'; then ok "pass mock 输出「单测通过」"; else bad "pass mock 未见「单测通过」（OUT=$OUT1）"; fi
if printf '%s' "$OUT1" | grep -q 'stderr-line'; then bad "pass mock 误打印 stderr 尾部"; else ok "pass mock 不打印 stderr 尾部"; fi
if [ "$fail" -eq 0 ]; then ok "pass mock 不置全局 fail（fail=0）"; else bad "pass mock 误置全局 fail（fail=$fail）"; fi

echo "▶ 单测失败：rc=1、输出失败信息 + stderr 尾部（tail -20 缩进）、置全局 fail=1"
fail=0
run_one_test_script "$D/fail.sh" >"$D/out2" 2>&1
rc=$?
OUT2="$(cat "$D/out2")"
if [ $rc -eq 1 ]; then ok "fail mock 返回 rc=1"; else bad "fail mock 返回 rc=$rc（期望 1）"; fi
if printf '%s' "$OUT2" | grep -q '单测失败'; then ok "fail mock 输出「单测失败」"; else bad "fail mock 未见「单测失败」（OUT=$OUT2）"; fi
# 失败 mock 写 30 行 stderr，tail -20 应只保留最后 20 行（11..30）
if printf '%s' "$OUT2" | grep -qE 'stderr-line-1$'; then bad "tail -20 未截断（旧行 stderr-line-1 仍出现）"; else ok "tail -20 截断旧行（stderr-line-1 不出现）"; fi
if printf '%s' "$OUT2" | grep -qE 'stderr-line-30$'; then ok "tail -20 含最新行 stderr-line-30"; else bad "tail -20 缺最新行 stderr-line-30"; fi
# stderr 尾部应带 6 空格缩进展示（与检查项输出区分）
if printf '%s' "$OUT2" | grep -qE '^ {6}stderr-line-30'; then ok "stderr 尾部以 6 空格缩进展示"; else bad "stderr 尾部未见 6 空格缩进（OUT=$OUT2）"; fi
if [ "$fail" -eq 1 ]; then ok "fail mock 置全局 fail=1"; else bad "fail mock 未置全局 fail（fail=$fail）"; fi

echo "▶ 退出码语义汇总（全过→check-config 退出 0 / 任一失败→退出 1）"
# run_one_test_script 通过 err() 置 fail，check-config 主逻辑以 [ $fail -eq 0 ] 决定最终退出码
fail=0
run_one_test_script "$D/pass.sh" >/dev/null 2>&1
if [ "$fail" -eq 0 ]; then ok "单测全过 → fail=0（check-config 最终退出 0）"; else bad "单测全过应 fail=0（实际 fail=$fail）"; fi

fail=0
run_one_test_script "$D/pass.sh" >/dev/null 2>&1
run_one_test_script "$D/fail.sh" >/dev/null 2>&1
if [ "$fail" -eq 1 ]; then ok "任一单测失败 → fail=1（check-config 最终退出 1）"; else bad "任一单测失败应 fail=1（实际 fail=$fail）"; fi

echo
if [ "$FAIL" -eq 0 ]; then echo "check-config suite 单测全部通过：$PASS 项"; exit 0
else echo "check-config suite 单测存在失败项：$FAIL 项"; exit 1; fi
