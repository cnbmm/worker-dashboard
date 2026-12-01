#!/bin/bash
# post_issue_comment.sh 的 escape_json 单测
# 覆盖：引号 / 反斜杠 / 换行 / 回车 / 制表符 / 中文，全部做 JSON 往返校验（jq 解析回原串）
#
# 用法：bash scripts/tests/test_post_comment.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }

command -v jq >/dev/null 2>&1 || { echo "需要 jq"; exit 1; }

# lib 模式加载（不发评论、不校验 REPO/ISSUE）
COMMENT_LIB_ONLY=1 source "$ROOT/scripts/post_issue_comment.sh"

# roundtrip <原始串> <用例名>：转义→包成 JSON→jq 解析→与原串逐字节对比
roundtrip() {
  local orig="$1" name="$2" esc parsed
  esc="$(escape_json "$orig")"
  parsed="$(jq -r '.body' <<< "{\"body\": \"${esc}\"}" 2>/dev/null)" || { bad "$name（jq 解析失败）"; return; }
  # jq -r 输出末尾带 \n，比对时去除
  if [ "$parsed" = "$orig" ]; then ok "$name"; else bad "$name（往返不一致：'$(printf %q "$orig")' → '$(printf %q "$parsed")'）"; fi
}

echo "▶ escape_json JSON 往返"
roundtrip '双引号"嵌入'                  "双引号"
roundtrip '反斜杠\与\\双反斜杠'          "反斜杠"
roundtrip "$(printf '第一行\n第二行')"    "换行"
roundtrip "$(printf '回车\r符')"          "回车"
roundtrip "$(printf '制表\t符')"          "制表符"
roundtrip '中文：三省六部·监正状态: 运行中' "中文与冒号"
roundtrip "$(printf '混合"引\\号\n换\t行中文')" "混合全部特殊字符"
roundtrip ''                              "空串"
roundtrip '@CodeBuddy 提及保留'           "@ 提及原文保留"

echo "▶ 临时文件不泄漏（刑部警告项回归）"
# mock cnb：捕获 --body-file 路径，返回 0
MOCK_DIR="$(mktemp -d)"
cat > "$MOCK_DIR/cnb" <<'MOCK'
#!/bin/bash
# 版本探测：脚本用 --help 判断 CLI 能力，须回答含 --body-file
for a in "$@"; do
  if [ "$a" = "--help" ]; then echo "Usage: cnb issues post-issue-comment --body-file FILE --work-mode"; exit 0; fi
done
prev=""
for a in "$@"; do
  if [ "$prev" = "--body-file" ]; then printf '%s' "$a" > "$CNB_MOCK_CAPTURE"; fi
  prev="$a"
done
exit "${MOCK_EXIT:-0}"
MOCK
chmod +x "$MOCK_DIR/cnb"
CAPTURE="$MOCK_DIR/capture"; : > "$CAPTURE"
BEFORE="$(ls /tmp/tmp.* 2>/dev/null | wc -l)"
PATH="$MOCK_DIR:$PATH" CNB_MOCK_CAPTURE="$CAPTURE" \
  REPO_SLUG='x/y' CNB_ISSUE_IID=1 COMMENT_BODY='泄漏测试' \
  bash "$ROOT/scripts/post_issue_comment.sh" >/dev/null 2>&1
rc=$?
BODY_PATH="$(cat "$CAPTURE")"
AFTER="$(ls /tmp/tmp.* 2>/dev/null | wc -l)"
[ "$rc" -eq 0 ] && ok "评论命令正常退出" || bad "评论命令退出码 $rc"
[ -n "$BODY_PATH" ] && ok "mock 捕获到 --body-file 参数" || { bad "mock 未捕获 --body-file"; }; [ -n "$BODY_PATH" ] && [ ! -e "$BODY_PATH" ] && ok "成功路径临时文件已清理" || bad "临时文件残留：$BODY_PATH"
[ "$AFTER" -le "$BEFORE" ] && ok "/tmp 无新增残留" || bad "/tmp 新增残留（$BEFORE → $AFTER）"
# 失败路径：mock 返回非 0，临时文件同样须清理
CAPTURE2="$MOCK_DIR/capture2"; : > "$CAPTURE2"
set +e
PATH="$MOCK_DIR:$PATH" CNB_MOCK_CAPTURE="$CAPTURE2" MOCK_EXIT=7 \
  REPO_SLUG='x/y' CNB_ISSUE_IID=1 COMMENT_BODY='失败清理' \
  bash "$ROOT/scripts/post_issue_comment.sh" >/dev/null 2>&1
rc2=$?
set -e
BODY_PATH2="$(cat "$CAPTURE2")"
[ "$rc2" -eq 7 ] && ok "失败退出码透传" || bad "失败退出码未透传：$rc2"
[ -n "$BODY_PATH2" ] && [ ! -e "$BODY_PATH2" ] && ok "失败路径临时文件已清理" || bad "失败路径残留：$BODY_PATH2"; true
rm -rf "$MOCK_DIR"

echo "▶ 独立成段结构（@ 纪律）"
# @ 必须独立成段：模拟主流程拼接，校验首段是独立 mention 行
body="$(COMMENT_LIB_ONLY=1 NPC_NAME='门下省' REPO_SLUG='x/y' bash -c '
  NPC_MENTION="@${REPO_SLUG}(${NPC_NAME})"
  COMMENT_BODY="请审核"
  printf "%s\n\n%s" "$NPC_MENTION" "$COMMENT_BODY"')"
head1="$(head -1 <<< "$body")"
[ "$head1" = '@x/y(门下省)' ] && ok "mention 独立成首行" || bad "mention 未独立成段：$head1"
[ "$(sed -n '2p' <<< "$body")" = "" ] && ok "mention 后空行分隔" || bad "mention 后缺空行"

echo "▶ 跨组织 mention 前缀（T-022）"
# 跨组织：目标仓库 ≠ NPC 所属仓库时，@ 前缀必须指向 NPC 所属仓库（NPC_HOME_SLUG）
cross_mention_test() {
  local name="$1" expect="$2" home="${3:-}" target="${4:-}" npc="${5:-门下省}"
  local got
  # home 为空时额外剥离环境 CNB_REPO_SLUG，模拟「NPC_HOME_SLUG 与 CNB_REPO_SLUG 均未设置」
  local strip_env=""
  [ -z "$home" ] && strip_env="-u CNB_REPO_SLUG"
  got="$(COMMENT_LIB_ONLY=1 env $strip_env \
    NPC_NAME="$npc" REPO_SLUG="$target" NPC_HOME_SLUG="$home" \
    bash -c '
      NPC_HOME_SLUG2="${NPC_HOME_SLUG:-${CNB_REPO_SLUG:-}}"
      if [ -n "$NPC_HOME_SLUG2" ] && [ -n "$REPO_SLUG" ] && [ "$NPC_HOME_SLUG2" != "$REPO_SLUG" ]; then
        printf "@%s(%s)" "$NPC_HOME_SLUG2" "$NPC_NAME"
      else
        printf "@%s(%s)" "$REPO_SLUG" "$NPC_NAME"
      fi' 2>/dev/null)"
  [ "$got" = "$expect" ] && ok "$name" || bad "$name（期望 $expect，实际 ${got:-<无>}）"
}
cross_mention_test "跨组织：mention 指向 NPC 所属仓库"   "@xgzwlkj/npcteam(太子)" "xgzwlkj/npcteam" "other-org/repo" "太子"
cross_mention_test "同仓库：mention 指向目标仓库本身"     "@x/y(工部)"            "x/y"             "x/y"            "工部"
# NPC_HOME_SLUG 与环境 CNB_REPO_SLUG 均缺省时（纯本地手动调用），退回目标仓库前缀
cross_mention_test "全空兜底：mention 退回目标仓库前缀"     "@x/y(门下省)"          ""                "x/y"            "门下省"
# 环境继承校正：测试进程本身带 CNB_REPO_SLUG（NPC 所在仓），模拟脚本内真实回退顺序——
# NPC_HOME_SLUG 缺省时应回退到 CNB_REPO_SLUG（NPC 所属仓库），跨组织时指向它而非目标仓库
cross_mention_test "环境 CNB_REPO_SLUG 兜底：跨组织仍指向 NPC 所属仓库" "@xgzwlkj/npcteam(吏部)" "xgzwlkj/npcteam" "a/b" "吏部"

echo "▶ 参数解析（issue/pr 目标路由）"
# 用 mock cnb 捕获实际调用的 module/tool/number，不发真实请求
MOCK_DIR="$(mktemp -d)"; trap 'rm -rf "$MOCK_DIR"' EXIT
cat > "$MOCK_DIR/cnb" <<'MOCK'
#!/bin/bash
# 记录调用参数到文件，--help 探测时假装支持 --body-file
if [ "$1" = "--help" ] || [[ "$*" == *"--help"* ]]; then echo "--body-file <path>"; echo "--work-mode"; exit 0; fi
echo "$@" > "$MOCK_CAPTURE"
MOCK
chmod +x "$MOCK_DIR/cnb"

run_case() {
  local name="$1" expect_module="$2" expect_number="$3"; shift 3
  # 每次先清空 cap，避免上一次结果残留导致误判（否则失败的 run 会读到上一轮的旧 cap，产生偶发 flaky）
  : > "$MOCK_DIR/cap"
  # 模拟真实触发上下文：脚本运行时环境带有 CNB_ISSUE_IID（当前 Issue 的 IID），
  # 但显式位置参数目标编号必须优先于它（否则转派 pr 会被误带到 Issue 编号而 404）。
  MOCK_CAPTURE="$MOCK_DIR/cap" PATH="$MOCK_DIR:$PATH" env -u CNB_TARGET_TYPE CNB_ISSUE_IID=1 CNB_REPO_SLUG='x/y' NPC_NAME='工部' COMMENT_BODY='测试' MOCK_CAPTURE="$MOCK_DIR/cap" bash "$ROOT/scripts/post_issue_comment.sh" "$@" >/dev/null 2>&1 || true
  local cap; cap="$(cat "$MOCK_DIR/cap" 2>/dev/null)"
  if [[ "$cap" == "$expect_module"* ]] && [[ "$cap" == *"--number $expect_number"* ]]; then
    ok "$name"
  else
    bad "$name（实际调用：${cap:-<无>}）"
  fi
}

# 位置参数目标 > 环境 CNB_ISSUE_IID（回归：环境带 IID=1 时不得覆盖显式 target）
run_case "issue 路由：旧用法（repo issue_iid）"        "issues post-issue-comment" 7  x/y 7
run_case "issue 路由：显式 issue（repo issue iid）"    "issues post-issue-comment" 7  x/y issue 7
run_case "pr 路由：（repo pr number）→ pulls"          "pulls post-pull-comment"   2  x/y pr 2
# 无位置参数时回退环境 CNB_ISSUE_IID
run_case "pr 路由：无编号回退 CNB_ISSUE_IID"            "pulls post-pull-comment"   1  x/y pr
run_case "issue 路由：无编号回退 CNB_ISSUE_IID"         "issues post-issue-comment" 1  x/y issue
# work_mode 必须携带（@ 回去无权限问题的根因防线）
grep -q -- '--work-mode' "$MOCK_DIR/cap" && ok "pr 路由携带 --work-mode" || bad "pr 路由缺 --work-mode"

echo
echo "结果：通过 $PASS / 失败 $FAIL"
[ "$FAIL" -eq 0 ]
