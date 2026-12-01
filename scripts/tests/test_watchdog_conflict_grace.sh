#!/bin/bash
# T-038 单测：PR 冲突巡检（⑨）宽限期压缩 + 建立即冲突免宽限直告警
# 覆盖 patrol ⑨ 分支逻辑（bash 函数级，mock cnb CLI + wake/post_note 桩，不触网）：
#   A 建立即冲突（创建 5min、mergeable=false、无认领）→ 免宽限直告警（不等满 10min 宽限）
#   B 建立即冲突但 PR 刚创建 1min（<CONFLICT_BORN_FLOOR_S=120s）→ 瞬态保护，不告警
#   C 建立即冲突但已有人认领（评论含「冲突」响应）→ 不告警
#   D 老冲突（创建 20min > 宽限窗 10min，updated 12min 前 > 10min）→ 走常规宽限外路径告警
#   E 冲突 PR 但 PR 刚更新过（3min 前已 rebase）→ 不告警
#
# 用法：bash scripts/tests/test_watchdog_conflict_grace.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }

MOCK_BIN="$(mktemp -d)"
export MOCK_RECORD="$(mktemp)"
trap 'rm -rf "$MOCK_BIN" "${MOCK_RECORD}"' EXIT

# 由环境变量控制：MOCK_PR_CREATED_AGO / MOCK_PR_UPDATED_AGO（分钟）/ MOCK_PR_COMMENTS（jq 数据）
cat > "$MOCK_BIN/cnb" <<'MCNB'
#!/bin/bash
# 由环境变量控制：MOCK_PR_CREATED_AGO / MOCK_PR_UPDATED_AGO（分钟）/ MOCK_PR_COMMENTS（jq 数据）
case "$*" in
  *"issues list-issues"*)
    # 哑 Issue：1 分钟前创建/更新（未达任何检测阈值，各巡检项均跳过），仅保流程走到 PR 循环
    NOW=$(date -u +%s)
    T=$(date -u -d "@$((NOW-60))" +%Y-%m-%dT%H:%M:%SZ)
    printf '{"data":[{"number":77,"labels":[],"comment_count":0,"updated_at":"%s","created_at":"%s","assignees":[]}]}\n' "$T" "$T" ;;
  *"pulls list-pulls"*)
    # 列表 API 真实结构：无 mergeable 布尔（恒 null），冲突真源 mergeable_state（实测 "conflict"）
    NOW=$(date -u +%s)
    C=$(date -u -d "@$((NOW - MOCK_PR_CREATED_AGO*60))" +%Y-%m-%dT%H:%M:%SZ)
    U=$(date -u -d "@$((NOW - MOCK_PR_UPDATED_AGO*60))" +%Y-%m-%dT%H:%M:%SZ)
    printf '{"data":[{"number":33,"mergeable":null,"mergeable_state":"conflict","created_at":"%s","updated_at":"%s","assignees":[]}]}\n' "$C" "$U" ;;
  *"list-pull-comments"*)
    # bash 5.2 坑：${var:-{...\"...\"...}} 内 } 会提前终止参数展开、尾部多出字面 }，
    # 导致 A 已 set 时仍拼进多余 } 而 jq 解析失败——先落 DEF 再 ${A:-$DEF} 规避
    DEF="{\"data\":[]}"
    printf '%s\n' "${MOCK_PR_COMMENTS:-$DEF}" ;;
  *"list-issue-comments"*)
    printf '{"data":[]}\n' ;;
  *) exit 0 ;;
esac
MCNB
chmod +x "$MOCK_BIN/cnb"
export PATH="$MOCK_BIN:$PATH"

WATCHDOG_LIB_ONLY=1 source "$ROOT/scripts/watchdog.sh"

# 常量口径断言（Issue #144：检测延迟类全部 ≤10 分钟）
[ "$CONFLICT_GRACE_MIN" = 10 ] && ok "CONFLICT_GRACE_MIN 默认 10（原 30）" || bad "CONFLICT_GRACE_MIN 应为 10，实得 $CONFLICT_GRACE_MIN"
[ "$UNCLAIMED_MIN" = 10 ] && ok "UNCLAIMED_MIN 默认 10（原 15）" || bad "UNCLAIMED_MIN 应为 10，实得 $UNCLAIMED_MIN"
[ "$SLACKER_PATROL_ROUNDS" = 2 ] && ok "SLACKER_PATROL_ROUNDS 默认 2 轮=10min（原 4）" || bad "SLACKER_PATROL_ROUNDS 应为 2，实得 $SLACKER_PATROL_ROUNDS"
[ "$SLACKER_PATROL_ROUNDS_DEV" = 3 ] && ok "SLACKER_PATROL_ROUNDS_DEV 默认 3 轮=15min（原 8）" || bad "SLACKER_PATROL_ROUNDS_DEV 应为 3，实得 $SLACKER_PATROL_ROUNDS_DEV"
[ "$LOCK_TIMEOUT" = 1800 ] && [ "$LOCK_TIMEOUT_DEV" = 3600 ] && ok "运行锁超时维持 1800/3600（任务时长上限，不随检测延迟压缩）" || bad "运行锁超时被误改"

post_note() { :; }
wake() { # repo issue role body
  printf '%s|%s|%s\n' "$2" "$3" "$4" >> "${MOCK_RECORD}"
}

run_patrol() { : > "${MOCK_RECORD}"; REPO="x/y" LEDGER_ISSUE="1" patrol >>/tmp/patrol_out.log 2>&1; echo "-----RECORD-----" >> /tmp/patrol_out.log; cat "${MOCK_RECORD}" >> /tmp/patrol_out.log; echo "=====END=====" >> /tmp/patrol_out.log; }
# wake 桩输出格式 issue|role|body（竖线分隔）；匹配告警 body 中的冲突文案
conflict_alerts() { grep -F "冲突" "${MOCK_RECORD}" | cut -d'|' -f3 || true; }

echo "▶ 建立即冲突免宽限直告警（Issue #144 核心）"

# A：创建 5 分钟即 mergeable=false、零评论 → 免宽限直告警
export MOCK_PR_CREATED_AGO=5 MOCK_PR_UPDATED_AGO=5 MOCK_PR_COMMENTS='{"data":[]}'
run_patrol
alerts="$(conflict_alerts)"
case "$alerts" in *"建立即冲突"*"免宽限直告警"*) ok "A 创建5min即冲突无人认领 → 直告警" ;; *) bad "A 应免宽限直告警（实得：$alerts）" ;; esac

# B：PR 刚创建 1 分钟（<120s 下限）→ 瞬态保护不告警（平台可能未算完 mergeable）
export MOCK_PR_CREATED_AGO=1 MOCK_PR_UPDATED_AGO=1 MOCK_PR_COMMENTS='{"data":[]}'
run_patrol
alerts="$(conflict_alerts)"
[ -z "$alerts" ] && ok "B 创建1min(<CONFLICT_BORN_FLOOR_S) → 瞬态保护不告警" || bad "B 不应告警（实得：$alerts）"

# C：建立即冲突但 3 分钟前有人评论认领 → 不告警
NOW=$(date -u +%s)
AT=$(date -u -d "@$((NOW-180))" +%Y-%m-%dT%H:%M:%SZ)
export MOCK_PR_CREATED_AGO=5 MOCK_PR_UPDATED_AGO=5
export MOCK_PR_COMMENTS="$(jq -n --arg a "$AT" '{data:[{author:{username:"x.g.z"},body:"冲突我来处理",created_at:$a}]}')"
run_patrol
alerts="$(conflict_alerts)"
[ -z "$alerts" ] && ok "C 近期人工认领冲突 → 不告警" || bad "C 有人认领不应告警（实得：$alerts）"

# D：老冲突（创建 20min，updated 12min 前）→ 宽限外常规路径告警（非「建立即冲突」文案）
export MOCK_PR_CREATED_AGO=20 MOCK_PR_UPDATED_AGO=12 MOCK_PR_COMMENTS='{"data":[]}'
run_patrol
alerts="$(conflict_alerts)"
case "$alerts" in *"超 10 分钟无人认领"*)
  case "$alerts" in *"建立即冲突"*) bad "D 老冲突不应误标「建立即冲突」（实得：$alerts）" ;; *) ok "D 老冲突走常规宽限外告警" ;; esac ;;
*) bad "D 应常规告警（实得：$alerts）" ;; esac

# E：冲突 PR 但 3 分钟前刚更新（可能已 rebase）→ 不告警
export MOCK_PR_CREATED_AGO=20 MOCK_PR_UPDATED_AGO=3 MOCK_PR_COMMENTS='{"data":[]}'
run_patrol
alerts="$(conflict_alerts)"
[ -z "$alerts" ] && ok "E PR 刚更新（疑似已 rebase）→ 不告警" || bad "E 不应告警（实得：$alerts）"

unset -f cnb wake post_note

echo
printf '结果：PASS=%d FAIL=%d\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
