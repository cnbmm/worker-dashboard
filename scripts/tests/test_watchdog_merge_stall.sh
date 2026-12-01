#!/bin/bash
# watchdog.sh 巡检项 14「合并停摆」单测（Anti-Stall 只读告警 · i.o/x PR #55 折中形态 · Issue #333）
# 覆盖：
#   ① 质量门全过（判词过 + 批答准）且超阈值、出准后无收口动作 → 判应告警
#   ② 出准后在窗口内已有收口动作（@ 唤醒 / 运行锁 / NPC 已拉起）→ 判不告警（在流转）
#   ③ 未过阈值（刚出准）→ 不告警
#   ④ 只有判词过、无批答准 → 不告警（质量门未全过）
#   ⑤ 【判词】不过 → 不告警（防「不过」被「过」子串误命中，这是本条核心防呆）
#   ⑥ PR 刚更新（未过 MERGE_STALL_FLOOR_S 瞬态下限）→ 不告警
#   ⑦ 合并停摆判定不得含任何 merge 动作（红线 2 守门：监正绝不自行 merge）
#
# 用法：bash scripts/tests/test_watchdog_merge_stall.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  ❌ %s（%s）\n' "$1" "$2"; }

NOW=$(date -u +%s)
ISO_40M_AGO=$(date -u -d "@$((NOW-2400))" +%Y-%m-%dT%H:%M:%SZ)   # 40 分钟前（超 30min 阈值）
ISO_5M_AGO=$(date -u -d "@$((NOW-300))"   +%Y-%m-%dT%H:%M:%SZ)   # 5 分钟前（未过阈值）
ISO_1M_AGO=$(date -u -d "@$((NOW-60))"    +%Y-%m-%dT%H:%M:%SZ)   # 1 分钟前（PR 刚更新）
ISO_35M_AGO=$(date -u -d "@$((NOW-2100))" +%Y-%m-%dT%H:%M:%SZ)   # 35 分钟前

export MERGE_STALL_MIN=30
export MERGE_STALL_FLOOR_S=120
export LEDGER_ISSUE=340
export CONFLICT_GRACE_MIN=10
WATCHDOG_LIB_ONLY=1 source "$ROOT/scripts/watchdog.sh"

# 造一条评论 JSON：mk <body> <created_at> [extra_json]
mk() {
  local body="$1" at="$2" extra="${3:-}"
  if [ -n "$extra" ]; then
    jq -n --arg b "$body" --arg a "$at" --argjson e "$extra" '{data:[{body:$b,created_at:$a} + $e]}'
  else
    jq -n --arg b "$body" --arg a "$at" '{data:[{body:$b,created_at:$a}]}'
  fi
}
# 拼接两条评论
mk2() { jq -n --arg b1 "$1" --arg a1 "$2" --arg b2 "$3" --arg a2 "$4" \
  '{data:[{body:$b1,created_at:$a1},{body:$b2,created_at:$a2}]}'; }

echo "▶ pr_gate_passed_at 质量门全过判定"
GATE_J='【判词】过
- 对象：PR #1'
GATE_M='【批答】准
- 审核对象：PR #1'
GATE_NOPASS='【判词】不过 - 对象：PR #1'

r="$(pr_gate_passed_at "$(mk2 "$GATE_J" "$ISO_40M_AGO" "$GATE_M" "$ISO_35M_AGO")")"
[ "$r" = "$ISO_35M_AGO" ] && ok "判词过 + 批答准 → 返回较晚的批答时间" || bad "应返回批答时间" "实际=$r"

r="$(pr_gate_passed_at "$(mk "$GATE_J" "$ISO_40M_AGO")")"
[ -z "$r" ] && ok "只有判词过、无批答准 → 未全过" || bad "缺批答应判未全过" "实际=$r"

r="$(pr_gate_passed_at "$(mk2 "$GATE_NOPASS" "$ISO_40M_AGO" "$GATE_M" "$ISO_35M_AGO")")"
[ -z "$r" ] && ok "【判词】不过 → 未全过（防『过』子串误命中）" || bad "「不过」不应判为过" "实际=$r"

r="$(pr_gate_passed_at "$(mk "普通评论" "$ISO_40M_AGO")")"
[ -z "$r" ] && ok "无质量门评论 → 未全过" || bad "无门评论应判未全过" "实际=$r"

echo "▶ check_merge_stall 合并停摆判定"

# ① 全过 + 超阈值 + 无收口动作 → 应告警
if check_merge_stall xgzwlkj/npcteam 1 "$(mk2 "$GATE_J" "$ISO_40M_AGO" "$GATE_M" "$ISO_35M_AGO")" ""; then
  ok "① 全过且超阈值无收口 → 判应告警"
else
  bad "① 应告警" "实际未告警"
fi

# ② 出准后窗口内已有 @ 唤醒收口动作 → 在流转，不告警
ACT='{"author":{"username":"xgzwlkj/npcteam(门下省)"},"statuses":{"npc":[{"context":{"sn":"cnb-x"}}]}}'
if check_merge_stall xgzwlkj/npcteam 1 "$(mk2 "$GATE_M" "$ISO_35M_AGO" "@xgzwlkj/npcteam(尚书省) 请协调合并" "$ISO_5M_AGO" )" ""; then
  bad "② 已有收口动作不应告警" "实际告警"
else
  ok "② 出准后已有 @ 唤醒收口 → 不告警（在流转）"
fi

# ②b 运行锁形式的收口动作
if check_merge_stall xgzwlkj/npcteam 1 "$(mk2 "$GATE_M" "$ISO_35M_AGO" "尚书省状态: 运行中" "$ISO_5M_AGO")" ""; then
  bad "②b 已有运行锁不应告警" "实际告警"
else
  ok "②b 出准后已有运行锁 → 不告警"
fi

# ③ 未过阈值 → 不告警
if check_merge_stall xgzwlkj/npcteam 1 "$(mk2 "$GATE_J" "$ISO_5M_AGO" "$GATE_M" "$ISO_5M_AGO")" ""; then
  bad "③ 未过阈值不应告警" "实际告警"
else
  ok "③ 未过 ${MERGE_STALL_MIN} 分钟阈值 → 不告警"
fi

# ④ 只有判词过 → 不告警
if check_merge_stall xgzwlkj/npcteam 1 "$(mk "$GATE_J" "$ISO_40M_AGO")" ""; then
  bad "④ 缺批答不应告警" "实际告警"
else
  ok "④ 质量门未全过（缺批答准）→ 不告警"
fi

# ⑤ 判词不过 → 不告警（核心防呆）
if check_merge_stall xgzwlkj/npcteam 1 "$(mk2 "$GATE_NOPASS" "$ISO_40M_AGO" "$GATE_M" "$ISO_35M_AGO")" ""; then
  bad "⑤ 判词不过不应告警" "实际告警"
else
  ok "⑤ 【判词】不过 → 不告警（不被『过』子串误命中）"
fi

# ⑥ PR 刚更新（未过瞬态下限）→ 不告警
if check_merge_stall xgzwlkj/npcteam 1 "$(mk2 "$GATE_J" "$ISO_40M_AGO" "$GATE_M" "$ISO_35M_AGO")" "$ISO_1M_AGO"; then
  bad "⑥ PR 刚更新不应告警" "实际告警"
else
  ok "⑥ PR 刚更新未过瞬态下限 → 不告警"
fi

echo "▶ 红线 2 守门：合并停摆路径不得含任何 merge 动作"
# 监正只告警指名，绝不自行 merge——函数实现与告警分支均不得出现 merge-pull/merge 调用
FUNC_SRC="$(sed -n '/^pr_gate_passed_at() {/,/^check_merge_stall() {/p;/^check_merge_stall() {/,/^}/p' "$ROOT/scripts/watchdog.sh")"
if printf '%s' "$FUNC_SRC" | grep -qE 'merge-pull|merge_pull|cnb pulls merge'; then
  bad "合并停摆实现不得含 merge 动作" "检测到 merge 调用"
else
  ok "合并停摆实现无 merge 调用（监正只告警不合并）"
fi
# 告警文案必须显式声明「监正不执行 merge」
if grep -q '监正不执行 merge' "$ROOT/scripts/watchdog.sh"; then
  ok "告警文案显式声明「监正不执行 merge」"
else
  bad "告警文案缺「监正不执行 merge」声明" "未找到"
fi

echo "▶ handle_merge_stall 集成判定（mock cnb / wake / post_note，不触网）"
# mock：PR 评论流 = 判词过(40min前) + 批答准(35min前)，出准后无任何收口动作
CJSON="$(mk2 "$GATE_J" "$ISO_40M_AGO" "$GATE_M" "$ISO_35M_AGO")"
cnb() {
  case "$*" in
    *"list-pull-comments"*) printf '%s' "$CJSON" ;;
    *"list-issue-comments"*) printf '{"data":[]}' ;;   # 台账无「监正认领告警」→ 未去重
    *) exit 0 ;;
  esac
}
WAKE_CALLED=0; WAKE_ROLE=""; WAKE_BODY=""
wake() { WAKE_CALLED=$((WAKE_CALLED+1)); WAKE_ROLE="$3"; WAKE_BODY="$4"; }
NOTE_CALLED=0; NOTE_BODY=""
post_note() { NOTE_CALLED=$((NOTE_CALLED+1)); NOTE_BODY="$3"; }
PROW="$(jq -n --arg u "$ISO_40M_AGO" '{updated:$u}')"

if handle_merge_stall xgzwlkj/npcteam 7 "mergeable" "$PROW" 340; then
  ok "集成①：应告警场景 → 返回 0（已告警）"
else
  bad "集成①：应告警场景应返回 0" "实际返回非 0"
fi
[ "$WAKE_CALLED" -eq 1 ] && ok "集成②：告警经唯一 @ 出口 wake 发出（1 次）" || bad "集成② wake 未调用" "次数=$WAKE_CALLED"
[ "$WAKE_ROLE" = "尚书省" ] && ok "集成③：指名具收口合并权者（尚书省）" || bad "集成③ 指名错误" "实际=$WAKE_ROLE"
case "$WAKE_BODY" in *"监正不执行 merge"*) ok "集成④：告警文案显式声明「监正不执行 merge」" ;; *) bad "集成④ 文案缺声明" "$WAKE_BODY" ;; esac
[ "$NOTE_CALLED" -eq 1 ] && ok "集成⑤：落去重标记（台账 Issue 一条）" || bad "集成⑤ 去重标记未落" "次数=$NOTE_CALLED"
case "$NOTE_BODY" in *"监正认领告警: PR#7合并停摆"*) ok "集成⑥：去重标记内容正确" ;; *) bad "集成⑥ 标记内容错误" "$NOTE_BODY" ;; esac

# 非 mergeable（conflict）→ 归巡检项 11，本项不重复告警
WAKE_CALLED=0
if handle_merge_stall xgzwlkj/npcteam 7 "conflict" "$PROW" 340; then
  bad "集成⑦ conflict PR 不应由本项告警" "实际告警"
else
  ok "集成⑦ conflict PR → 本项不告警（归巡检项 11）"
fi

# 已告警过（台账有去重标记且在宽限期内）→ 不重复告警
cnb() {
  case "$*" in
    *"list-pull-comments"*) printf '%s' "$CJSON" ;;
    *"list-issue-comments"*) jq -n --arg r "$(date -u -d "@$((NOW-300))" +%Y-%m-%dT%H:%M:%SZ)" \
      '{data:[{author:{username:"OCI"},body:"监正认领告警: PR#7合并停摆",created_at:$r}]}' ;;
    *) exit 0 ;;
  esac
}
WAKE_CALLED=0
if handle_merge_stall xgzwlkj/npcteam 7 "mergeable" "$PROW" 340; then
  bad "集成⑧ 宽限期内不应重复告警" "实际重复告警"
else
  ok "集成⑧ 宽限期内已告警过 → 不重复告警（去重生效）"
fi
unset -f cnb wake post_note

printf '\n合并停摆单测：%s 通过 / %s 失败\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
