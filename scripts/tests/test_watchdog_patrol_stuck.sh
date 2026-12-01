#!/bin/bash
# T-008 补充验收项单测：patrol「任务卡死」per-Issue 判定不得连锁误报
#   场景：多个 open Issue 中仅一个运行锁超时 → 只 wake 尚书省告警该超时者，
#         不得因全局卡死计数>0 而对后续每个未超时 Issue 重复告警（一报带一报）。
#
# 用法：bash scripts/tests/test_watchdog_patrol_stuck.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }

MOCK_BIN="$(mktemp -d)"
export MOCK_RECORD="$(mktemp)"
trap 'rm -rf "$MOCK_BIN" "${MOCK_RECORD}"' EXIT

# mock post_issue_comment.sh：wake() 的落点，记录参数用于断言"告警了谁"
cat > "$MOCK_BIN/post_issue_comment.sh" <<'MWAKE'
#!/bin/bash
printf '%s\n' "$*" >> "${MOCK_RECORD}"
exit 0
MWAKE
chmod +x "$MOCK_BIN/post_issue_comment.sh"

# mock cnb：提供 open Issue（#10 正常 / #11 正常）与空 open PR，及空评论
cat > "$MOCK_BIN/cnb" <<'MCNB'
#!/bin/bash
case "$*" in
  *"issues list-issues"*)
    printf '{"data":[{"number":10,"labels":[],"comment_count":2,"updated_at":"2026-09-04T12:00:00Z"},{"number":11,"labels":[],"comment_count":1,"updated_at":"2026-09-04T12:01:00Z"}]}\n' ;;
  *"pulls list-pulls"*)
    printf '{"data":[]}\n' ;;
  *"list-issue-comments"*|*"list-pull-comments"*)
    printf '{"data":[]}\n' ;;
  *"build get-build-status"*)
    printf '{"status":200,"data":{}}\n' ;;
  *) exit 0 ;;
esac
MCNB
chmod +x "$MOCK_BIN/cnb"
export PATH="$MOCK_BIN:$PATH"

WATCHDOG_LIB_ONLY=1 source "$ROOT/scripts/watchdog.sh"

# 打桩：不发真实评论/真实唤醒；lock 检测人为设为"仅 #10 超时"
post_note() { :; }
# 拦截 wake（原 wake 走 ${SCRIPT_DIR}/post_issue_comment.sh 会触真实平台），
# 改为把「被 @ 的角色与 body」记录进 MOCK_RECORD，供断言。
wake() { # repo issue role body
  printf '%s|%s|%s\n' "$2" "$3" "$4" >> "${MOCK_RECORD}"
}
# 关键桩：check_target_lock —— 模拟"只有 #10 有超时锁，其余无"
check_target_lock() { # repo tt tg
  [ "$3" = "10" ] && printf '%s' '工部执行锁超时（>3600s）'
}

echo "▶ patrol 卡死 per-Issue 判定：多 Issue 仅 #10 超时 → 只告警 #10，不波及 #11"
REPO="x/y" LEDGER_ISSUE="1" patrol >/dev/null 2>&1

# 统计 wake 尚书省的告警（body 含"执行锁超时"）
alerts="$(grep -F "尚书省" "${MOCK_RECORD}" | grep -F "执行锁超时" || true)"
n10="$(printf '%s\n' "$alerts" | grep -F "#10" | grep -c . || true)"
n11="$(printf '%s\n' "$alerts" | grep -F "#11" | grep -c . || true)"
total="$(printf '%s\n' "$alerts" | grep -c . || true)"
assert_eq(){ [ "$1" = "$2" ] && ok "$3" || bad "$3（期望=$1 实际=$2）"; }
assert_eq "1" "$n10" "超时 Issue #10 恰好告警一次"
assert_eq "0" "$n11" "未超时 Issue #11 不被连锁波及"
assert_eq "1" "$total" "总告警恰一次（一报不带动二报）"

# ─────────────────────────────────────────────────────────────
# [返工·Issue#161] patrol ⑦ 新增 Issue 无人认领 —— iauthor case 正反用例
#   mock list-issues 返回带 author 字段的 Issue（既有 mock 的 Issue 均不带 author，
#   iauthor 恒为空落入 *) 告警分支，1d630a0 新增的 CodeBuddy|npc/CodeBuddy(* 排除
#   前缀此前无法被任何用例验证生效/不误伤）
#   正向A：作者 npc/CodeBuddy(glm-5.3)  超时+无受理痕迹 → 跳过告警（不 wake 太子）
#   正向B：作者 human_test              超时+无受理痕迹 → 触发告警（wake 太子分拣）
#   反例  ：作者 human_CodeBuddy_fan    含 CodeBuddy 字样但非 npc/CodeBuddy( 前缀
#                                        → 不应被误排除，仍须告警
# ─────────────────────────────────────────────────────────────
NOW="$(date -u +%s)"
ISO_HOUR_AGO="$(date -u -d "@$((NOW-3600))" +%Y-%m-%dT%H:%M:%SZ)"

# 重写 mock cnb：三个带 author 字段的 open Issue（均 60min 前建、无 assignees/labels/介入评论）
cat > "$MOCK_BIN/cnb" <<MCNB
#!/bin/bash
case "\$*" in
  *"issues list-issues"*)
    printf '{"data":[{"number":21,"labels":[],"comment_count":0,"assignees":[],"author":{"username":"npc/CodeBuddy(glm-5.3)"},"created_at":"${ISO_HOUR_AGO}"},{"number":22,"labels":[],"comment_count":0,"assignees":[],"author":{"username":"human_test"},"created_at":"${ISO_HOUR_AGO}"},{"number":23,"labels":[],"comment_count":0,"assignees":[],"author":{"username":"human_CodeBuddy_fan"},"created_at":"${ISO_HOUR_AGO}"}]}\n' ;;
  *"pulls list-pulls"*)          printf '{"data":[]}\n' ;;
  *"list-issue-comments"*|*"list-pull-comments"*) printf '{"data":[]}\n' ;;
  *"build get-build-status"*)    printf '{"status":200,"data":{}}\n' ;;
  *) exit 0 ;;
esac
MCNB
chmod +x "$MOCK_BIN/cnb"

: > "${MOCK_RECORD}"          # 清空上一节告警记录，本节独立统计
check_target_lock() { :; }    # ② 卡死桩置空，避免干扰本节 ⑦ 判定

echo "▶ patrol ⑦ iauthor case：CodeBuddy 前缀排除 / 人工告警 / 含字样非前缀仍告警"
REPO="x/y" LEDGER_ISSUE="1" patrol >/dev/null 2>&1

# 统计 wake 太子的 ⑦「新增Issue无人认领」告警（wake 桩记录格式：issue|role|body）
ia_rows="$(awk -F'|' '$2=="太子" && $3 ~ /创建已超/ {print $1}' "${MOCK_RECORD}" || true)"
n21="$(printf '%s\n' "$ia_rows" | grep -cx '21' || true)"
n22="$(printf '%s\n' "$ia_rows" | grep -cx '22' || true)"
n23="$(printf '%s\n' "$ia_rows" | grep -cx '23' || true)"
assert_eq "0" "$n21" "正向A：作者 npc/CodeBuddy(glm-5.3) → 跳过告警（不 wake 太子）"
assert_eq "1" "$n22" "正向B：作者 human_test → 触发告警（wake 太子分拣）"
assert_eq "1" "$n23" "反例：human_CodeBuddy_fan 含字样非前缀 → 不被误排除仍告警"


echo
echo "结果：通过 $PASS / 失败 $FAIL"
[ "$FAIL" -eq 0 ]
