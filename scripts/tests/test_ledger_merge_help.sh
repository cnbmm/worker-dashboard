#!/bin/bash
# ledger-merge-help.sh 单测 —— 高共写文件 keep-both 处置纪律（T-044-A3 吏部）
# 覆盖：is_ledger_file 命中/未命中 / union_keep_both 保留双方不丢行 / 行级去重 / 稳定保序 /
#      CLI 三个子命令 / 缺参报错
#
# 用法：bash scripts/tests/test_ledger_merge_help.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

LEDGER_MERGE_LIB_ONLY=1 source "$ROOT/scripts/ledger-merge-help.sh"
set +e

PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }
chk()  { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1（期望 [$3] 实际 [$2]）"; fi; }

echo "▶ is_ledger_file 命中高共写（rc=0）"
if is_ledger_file "TRACK.md"; then ok "TRACK.md 命中"; else bad "TRACK.md 未命中"; fi
if is_ledger_file "CASEBOOK.md"; then ok "CASEBOOK.md 命中"; else bad "CASEBOOK.md 未命中"; fi
if is_ledger_file "CHANGELOG.md"; then ok "CHANGELOG.md 命中"; else bad "CHANGELOG.md 未命中"; fi
if is_ledger_file "path/to/TRACK.md"; then ok "含路径 TRACK.md 命中（按 basename）"; else bad "含路径 TRACK.md 未命中"; fi

echo "▶ is_ledger_file 非高共写（rc=1）"
if is_ledger_file "scripts/check-config.sh"; then bad "脚本文件误判高共写"; else ok "脚本文件判非高共写"; fi
if is_ledger_file "README.md"; then bad "README.md 误判高共写"; else ok "README.md 判非高共写"; fi
if is_ledger_file "docs/spec/shared/handover.md"; then bad "handover.md 误判高共写"; else ok "handover.md（规范文档非台账）判非高共写"; fi

echo "▶ union_keep_both 保留双方不丢行（两侧各自追加不同行）"
A="$(mktemp)"; B="$(mktemp)"
printf '# 台账\n| ID | 状态 |\n|---|------|\n| T-001 | 已完成 |\n| T-044-A3 | 执行中 |\n' > "$A"
printf '# 台账\n| ID | 状态 |\n|---|------|\n| T-001 | 已完成 |\n| T-045 | 执行中 |\n' > "$B"
RES="$(union_keep_both "$A" "$B")"
chk "union 保留 A 独有行 T-044-A3" "$(printf '%s' "$RES" | grep -c 'T-044-A3')" "1"
chk "union 保留 B 独有行 T-045"    "$(printf '%s' "$RES" | grep -c 'T-045')"    "1"
chk "union 不重复公共行 T-001"     "$(printf '%s' "$RES" | grep -c '| T-001 |')" "1"
chk "union 行级去重后总行数=6"     "$(printf '%s\n' "$RES" | wc -l | tr -d ' ')" "6"
# 保序：A 在前、B 独有行追加在后（用 awk 求两行号，A 行号应 < B 行号）
lineA="$(printf '%s\n' "$RES" | grep -n 'T-044-A3' | head -1 | cut -d: -f1)"
lineB="$(printf '%s\n' "$RES" | grep -n 'T-045' | head -1 | cut -d: -f1)"
if [ -n "$lineA" ] && [ -n "$lineB" ] && [ "$lineA" -lt "$lineB" ]; then
  ok "union 保序（T-044-A3 在 T-045 前）"
else
  bad "union 保序失败（lineA=$lineA lineB=$lineB）"
fi
rm -f "$A" "$B"

echo "▶ union_keep_both 缺参报错（rc=1）"
union_keep_both "$(mktemp)" "" >/dev/null 2>&1; rc=$?
if [ "$rc" -eq 1 ]; then ok "缺 fileB 报错 rc=1"; else bad "缺 fileB 未报错 rc=$rc"; fi

echo "▶ CLI：is-ledger / union / hint"
bash "$ROOT/scripts/ledger-merge-help.sh" is-ledger "CASEBOOK.md" >/dev/null 2>&1
if [ $? -eq 0 ]; then ok "CLI is-ledger 命中 rc=0"; else bad "CLI is-ledger 命中失败"; fi
bash "$ROOT/scripts/ledger-merge-help.sh" is-ledger "scripts/x.sh" >/dev/null 2>&1
if [ $? -eq 1 ]; then ok "CLI is-ledger 非命中 rc=1"; else bad "CLI is-ledger 非命中失败"; fi
OUT="$(bash "$ROOT/scripts/ledger-merge-help.sh" union <(printf 'a\nb\n') <(printf 'a\nc\n'))"
chk "CLI union 输出含并集三行" "$(printf '%s\n' "$OUT" | wc -l | tr -d ' ')" "3"
HINT="$(bash "$ROOT/scripts/ledger-merge-help.sh" hint)"
chk "CLI hint 含 keep-both" "$(printf '%s' "$HINT" | grep -c 'keep-both')" "1"

echo "──────────────────────────────"
echo "通过 $PASS 项 / 失败 $FAIL 项"
[ "$FAIL" -eq 0 ]
