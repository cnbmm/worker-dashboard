#!/usr/bin/env bash
# 巡检项 15「收口断链复核（Close-Pending）」单测（纯 jq + 时间判定，mock 无触网）
# 配套：watchdog.sh close_pending_signal（收口信号）/ check_close_pending（挂载点排除+宽限决策）
# 覆盖矩阵（对齐尚书省 T-062/F2 eval criteria + 门下省附加条件）：
#   ① 收口结论（合并入 main）作最后评论且超宽限 → 判应告警（提示复核关单）
#   ② 收口结论后仍有新实质评论（在途/运行锁/锚点）→ 不告警
#   ③ 挂载点（标签 任务队列/台账）→ 永不告警
#   ④ 无收口结论（皇上保留投稿）→ 不告警
#   ⑤ 收口含否定「不合并」→ 不误命中
#   ⑥ 收口结论后仅 OCI 监正状态行（被排除）→ 不算新流转，仍判应告警
#   ⑦ 收口后未到宽限 → 不告警
# 用法：bash scripts/tests/test_watchdog_close_pending.sh
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "  ok: $1"; }
bad()  { FAIL=$((FAIL+1)); echo "  ✗ FAIL: $1${2:+  [$2]}"; }

NOW=$(date -u +%s)
ISO_70M_AGO=$(date -u -d "@$((NOW-4200))" +%Y-%m-%dT%H:%M:%SZ)   # 70 分钟前（>60 宽限）
ISO_10M_AGO=$(date -u -d "@$((NOW-600))"  +%Y-%m-%dT%H:%M:%SZ)   # 10 分钟前（<60 宽限）
ISO_35M_AGO=$(date -u -d "@$((NOW-2100))" +%Y-%m-%dT%H:%M:%SZ)   # 35 分钟前

export CLOSE_PENDING_GRACE_MIN=60
WATCHDOG_LIB_ONLY=1 source "$ROOT/scripts/watchdog.sh"

# 造一条含 author 的评论 JSON
# mk <body> <created_at> <username>
mk() {
  jq -n --arg b "$1" --arg a "$2" --arg u "$3" \
    '{data:[{body:$b,created_at:$a,author:{username:$u}}]}'
}
# 拼接两条
mk2() {
  jq -n --arg b1 "$1" --arg a1 "$2" --arg u1 "$3" --arg b2 "$4" --arg a2 "$5" --arg u2 "$6" \
    '{data:[{body:$b1,created_at:$a1,author:{username:$u1}},{body:$b2,created_at:$a2,author:{username:$u2}}]}'
}

CP_CLOSE='【尚书省 · 收口回奏】T-061/F1 — 已合并入 main'   # 真实收口回奏标题措辞
CP_REPLY='兵部状态: 运行中
#123 施工推进中'
MONITOR='监正状态: 运行中'   # OCI 监正每轮评论

echo "▶ close_pending_signal 收口信号判定（stdin 管道）"

# ① 收口结论作为最后一条评论 → 应输出 cp_at
r="$(printf '%s' "$(mk "$CP_CLOSE" "$ISO_70M_AGO" "xgzwlkj/npcteam(尚书省)")" | close_pending_signal)"
[ "$r" = "$ISO_70M_AGO" ] && ok "① 收口结论（合并入 main）作最后评论 → 输出 cp_at" || bad "应输出 cp_at" "实际=$r"

# ② 收口结论后仍有新实质评论（运行锁/回奏）→ in-flight/锚点守卫判空
r="$(printf '%s' "$(mk2 "$CP_CLOSE" "$ISO_70M_AGO" "xgzwlkj/npcteam(尚书省)" "$CP_REPLY" "$ISO_35M_AGO" "xgzwlkj/npcteam(兵部)")" | close_pending_signal)"
[ -z "$r" ] && ok "② 收口后仍有运行锁/回奏 → 判空（在途/锚点不报）" || bad "应判空" "实际=$r"

# ④ 无收口结论（普通评论，皇上保留投稿类）→ 判空
r="$(printf '%s' "$(mk "投稿：开源项目 npcteam 建站" "$ISO_70M_AGO" "x.g.z")" | close_pending_signal)"
[ -z "$r" ] && ok "④ 无收口结论 → 判空（皇上保留投稿不报）" || bad "应判空" "实际=$r"

# ⑤ 收口含否定「不合并」→ 不误命中
r="$(printf '%s' "$(mk "暂不合并入 main，待复核" "$ISO_70M_AGO" "xgzwlkj/npcteam(尚书省)")" | close_pending_signal)"
[ -z "$r" ] && ok "⑤ 含「不合并」否定 → 不误命中" || bad "不应命中" "实际=$r"

# ⑥ 收口结论后仅 OCI 监正状态行（被排除）→ 不算新流转，仍输出 cp_at
r="$(printf '%s' "$(mk2 "$CP_CLOSE" "$ISO_70M_AGO" "xgzwlkj/npcteam(尚书省)" "$MONITOR" "$ISO_35M_AGO" "OCI")" | close_pending_signal)"
[ "$r" = "$ISO_70M_AGO" ] && ok "⑥ 收口后仅 OCI 监正行 → 不算流转，仍判 cp_at" || bad "应输出 cp_at" "实际=$r"

echo "▶ check_close_pending 决策判定（挂载点排除 / 无信号 / 宽限）"

# ③ 挂载点（标签 任务队列/台账）→ 永不报
if check_close_pending 350 "任务队列" "$ISO_70M_AGO"; then bad "③ 任务队列挂载点不应报"; else ok "③ 任务队列挂载点 → 不报"; fi
if check_close_pending 356 "台账" "$ISO_70M_AGO"; then bad "③ 台账挂载点不应报"; else ok "③ 台账挂载点 → 不报"; fi

# ④ 无收口结论信号（cp_at 空）→ 不报
if check_close_pending 231 "" ""; then bad "④ 无 cp_at 不应报"; else ok "④ 无收口结论 → 不报"; fi

# ⑦ 收口后未到宽限（10 分钟前）→ 不报
if check_close_pending 200 "" "$ISO_10M_AGO"; then bad "⑦ 未超宽限不应报"; else ok "⑦ 收口后 10 分钟（未超 60 宽限）→ 不报"; fi

# ① 收口后已超宽限（70 分钟前）且非挂载点 → 应报
if check_close_pending 200 "" "$ISO_70M_AGO"; then ok "① 收口超 60 分钟宽限仍 open → 判应收口复核"; else bad "① 应判应收口复核"; fi

echo
echo "── 结果：通过 $PASS，失败 $FAIL ──"
[ "$FAIL" -eq 0 ] || exit 1
exit 0
