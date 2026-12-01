#!/bin/bash
# check_target_buildfail failStages 明细解析单测（mock cnb CLI，不触网）
# T-068 阶段 B1：patrol ⑤ 从「二值 error」升级为「解析 data.pipelinesStatus 失败流水线+stage 名入告警」。
# 场景：
#   A error + pipelinesStatus 含失败 pipeline+stage → 告警正文含失败 stage 名（验收 1）
#   B error 但 pipelinesStatus 无失败 stage（数据缺失）→ 回退通用文案，仍判失败不吞告警
#   C error 多流水线多失败 stage → 明细并列全出
#   D gone（残留失效引用）→ 不报构建失败（Issue #62 回归）
#   E running / success → 不命中
#   F 无唤醒评论 → 不命中
#
# 用法：bash scripts/tests/test_watchdog_buildfail.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }

MOCK_BIN="$(mktemp -d)"
trap 'rm -rf "$MOCK_BIN"' EXIT

cat > "$MOCK_BIN/cnb" <<'MOCK'
#!/bin/bash
# MOCK_CASE 控制构建整体状态与 pipelinesStatus 明细形态
case "$*" in
  *"list-issue-comments"*verbose*|*"list-pull-comments"*verbose*)
    if [ -n "${MOCK_COMMENTS:-}" ]; then
      printf '{"data":[{"id":"1","body":"wake","statuses":{"npc":[{"context":{"sn":"cnb-mock-sn"}}]}}]}\n'
    else
      printf '{"data":[]}\n'
    fi ;;
  *"build get-build-status"*verbose*)
    case "${MOCK_CASE:-}" in
      # A/C：error + 失败 pipeline 带失败 stage（仿户部实证 cnb-lsg-1k1tpt5vt 结构）
      error_detail)
        printf '{"status":200,"data":{"status":"error","pipelinesStatus":{
          "cnb-x-001":{"id":"cnb-x-001","name":"流水线一","status":"success","stages":[{"status":"success","id":"prepare","name":"Prepare"},{"status":"error","id":"stage-1","name":"失败甲"},{"status":"success","id":"end","name":"End"}]},
          "cnb-x-002":{"id":"cnb-x-002","name":"流水线二","status":"error","stages":[{"status":"success","id":"prepare","name":"Prepare"},{"status":"error","id":"stage-0","name":"失败乙"},{"status":"error","id":"stage-1","name":"失败丙"},{"status":"success","id":"end","name":"End"}]}
        }}}\n' ;;
      # B：error 但 pipelinesStatus 里没有任何失败 stage（数据缺失/异常）
      error_no_detail)
        printf '{"status":200,"data":{"status":"error","pipelinesStatus":{
          "cnb-x-001":{"id":"cnb-x-001","name":"流水线一","status":"error","stages":[{"status":"success","id":"prepare","name":"Prepare"}]}
        }}}\n' ;;
      # B2：error 但 pipelinesStatus 完全缺失
      error_no_ps)   printf '{"status":200,"data":{"status":"error"}}\n' ;;
      # D：gone（记录不可检索）
      gone)          printf '{"status":200,"data":{"status":"error","errMsg":"Failed to retrieve pipeline."}}\n' ;;
      # E
      running)       printf '{"status":200,"data":{"status":"running"}}\n' ;;
      success)       printf '{"status":200,"data":{"status":"success"}}\n' ;;
      *)             printf '{"status":200,"data":{}}\n' ;;
    esac ;;
  *) exit 0 ;;
esac
MOCK
chmod +x "$MOCK_BIN/cnb"
export PATH="$MOCK_BIN:$PATH"

WATCHDOG_LIB_ONLY=1 source "$ROOT/scripts/watchdog.sh"

echo "▶ 验收1：error + pipelinesStatus → 告警正文含失败 stage 名"
export MOCK_COMMENTS=with_sn
out="$(MOCK_CASE=error_detail check_target_buildfail x/y issue 1 || true)"
case "$out" in
  *"流水线二"*"失败乙"*"失败丙"*) ok "A 多失败 stage 明细并列（含流水线名 + stage 名）" ;;
  *) bad "A 应含失败 stage 名（实际：$out）" ;;
esac
case "$out" in
  *"流水线一"*) bad "A 不应把 success 流水线误报为失败源";;
  *) ok "A 仅报 error 流水线，不误报 success 流水线" ;;
esac
case "$out" in
  *"cnb-mock-sn"*) ok "A 含构建 sn 便于定位" ;;
  *) bad "A 应含 sn（实际：$out）" ;;
esac

echo "▶ error 但无失败 stage → 回退通用文案仍判失败"
out="$(MOCK_CASE=error_no_detail check_target_buildfail x/y issue 1 || true)"
[ -n "$out" ] && case "$out" in
  *"最近构建 cnb-mock-sn 失败"*) ok "B error 无失败 stage 回退通用告警不吞" ;;
  *) bad "B 回退通用文案异常（实际：$out）" ;;
esac || bad "B error 不应静默"
out="$(MOCK_CASE=error_no_ps check_target_buildfail x/y issue 1 || true)"
[ -n "$out" ] && case "$out" in
  *"最近构建 cnb-mock-sn 失败"*) ok "B2 pipelinesStatus 缺失回退通用告警不吞" ;;
  *) bad "B2 回退通用文案异常（实际：$out）" ;;
esac || bad "B2 error 不应静默"

echo "▶ Issue #62 回归：gone 不误报"
out="$(MOCK_CASE=gone check_target_buildfail x/y issue 1)" && bad "D gone 不应命中" || ok "D gone → 不报构建失败"

echo "▶ 非 error 不命中"
out="$(MOCK_CASE=running check_target_buildfail x/y issue 1)" && bad "E running 不应命中" || ok "E running → 不命中"
out="$(MOCK_CASE=success check_target_buildfail x/y issue 1)" && bad "E success 不应命中" || ok "E success → 不命中"

echo "▶ 无唤醒评论不命中"
export MOCK_COMMENTS=
out="$(MOCK_CASE=error_detail check_target_buildfail x/y issue 1)" && bad "F 无评论不应命中" || ok "F 无评论 → 不命中"

echo
if [ "$FAIL" -eq 0 ]; then
  echo "全部通过：$PASS 用例 ✅"
  exit 0
else
  echo "失败 $FAIL / 通过 $PASS ❌"
  exit 1
fi
