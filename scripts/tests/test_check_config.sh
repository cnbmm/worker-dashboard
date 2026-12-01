#!/bin/bash
# check-config.sh 内嵌 script sh 兼容性校验单测
# 覆盖：set -o pipefail / set -euo pipefail 应判不兼容；set -eu 应通过；
#      注释剥离；字符串字面量含 set -o pipefail 不应误报（回归：正则第二分支须行首锚点）。
#
# 用法：bash scripts/tests/test_check_config.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

# lib 模式加载（只加载函数，不执行自检主逻辑）
CHECK_CONFIG_LIB_ONLY=1 source "$ROOT/scripts/check-config.sh"
# source 继承了 check-config 顶部的 set -e，放开以便捕获"期望失败"的用例
set +e
# check_sh_script 内部会调 ok/err，这里统一静音，计数由本脚本 assert 维护
ok() { :; }
err() { :; }

PASS=0; FAIL=0
# assert_sh <期望rc 0|1> <script文本> <用例名>
assert_sh() {
  local expect="$1" text="$2" name="$3" rc
  check_sh_script "$name" "$text" >/dev/null 2>&1
  rc=$?
  if [ "$rc" -eq "$expect" ]; then PASS=$((PASS+1)); printf '  ✅ %s（rc=%s）\n' "$name" "$rc"; \
  else FAIL=$((FAIL+1)); printf '  ❌ %s（期望 rc=%s 实际 rc=%s）\n' "$name" "$expect" "$rc"; fi
}

echo "▶ 不兼容的 bash 专有 set 选项（dash 拒绝，应判不兼容 rc=1）"
assert_sh 1 $'set -o pipefail\n'      "set -o pipefail"
assert_sh 1 $'set -euo pipefail\n'    "set -euo pipefail"
assert_sh 1 $'set -eo pipefail\n'     "set -eo pipefail"
assert_sh 1 $'set -e -o pipefail\n'   "set -e -o pipefail"
assert_sh 1 $'  set -o pipefail\n'    "前导空白 + set -o pipefail"

echo "▶ 兼容写法应通过（rc=0）"
assert_sh 0 $'set -eu\n'              "set -eu"
assert_sh 0 $'set -u\n'               "set -u"
assert_sh 0 $'set -e\n'               "set -e"
assert_sh 0 $'echo ok\n'              "普通命令"
assert_sh 0 $'#!/bin/sh\nset -eu\n'   "shebang + set -eu"

echo "▶ 注释剥离（strip_comments）"
assert_sh 0 $'# set -o pipefail\necho hi\n'   "整行注释含 pipefail 不误报"
c="$(printf '# set -o pipefail\n\nset -eu\n')"
tmpx="$(mktemp)"; printf '%s\n' "$c" > "$tmpx"
stripped="$(strip_comments "$tmpx")"; rm -f "$tmpx"
if [ "$stripped" = "set -eu" ]; then PASS=$((PASS+1)); printf '  ✅ %s\n' "strip_comments 剔除整行注释与空行"; \
else FAIL=$((FAIL+1)); printf '  ❌ %s（结果异常：%s）\n' "strip_comments 剔除整行注释与空行" "$stripped"; fi

echo "▶ 字符串字面量含 set -o pipefail 不误报（回归：第二分支行首锚点）"
assert_sh 0 $'echo "set -o pipefail"\n'   'echo "set -o pipefail"'
assert_sh 0 $'RUN set -o pipefail\n'      'RUN set -o pipefail 命令前缀'
assert_sh 0 $'cmd set -euo pipefail now\n' 'cmd set -euo pipefail 子串'
assert_sh 0 $'export X="set -o pipefail"\n' 'export 赋值字面量'

echo
if [ "$FAIL" -eq 0 ]; then echo "check-config 单测全部通过：$PASS 项"; exit 0
else echo "check-config 单测存在失败项：$FAIL 项"; exit 1; fi
