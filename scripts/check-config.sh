#!/bin/bash
# 配置自检 —— 保证「改了配置不会静默失效」
#
# 检查项：
#   1. .cnb/settings.yml 的角色名与 .cnb/npc.yml 的顶层 key 严格一致（官方：区分大小写、精确匹配）
#   2. .cnb/settings.yml 引用的 docs/spec/agent/*.md 规范文件真实存在
#   3. 所有 yml 可被解析（语法合法）
#   4. shell 脚本语法合法（bash -n）
#   5. .cnb.yml / .cnb/*.yml 内嵌 script 的 sh 兼容性静态校验（sh/dash 语法 + bash 专有 set 选项）
#
# 用法：bash scripts/check-config.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

fail=0
err() { printf '❌ %s\n' "$*"; fail=1; }
ok()  { printf '✅ %s\n' "$*"; }

# ── 4b. 内嵌 script（.cnb.yml / .cnb/*.yml）的 sh 兼容性静态校验 ──────
# 平台事实：CI 镜像用 sh/dash 执行流水线内嵌 script（.cnb.yml main.push 等），
#   bash 专有语法会让 CI 红，且 bash -n（仅对 scripts/*.sh）不覆盖此面。
# 历史事故：PR #4 热修前 .cnb.yml script 写 `set -euo pipefail`，dash 运行期报
#   "Illegal option -o pipefail" 致 main.push CI 永久红（后改 set -eu 追认）。
# 校验两层：
#   ① sh -n（dash 语法解析）：抓数组 / [[ / ${var,,} 等 bash 专有语法；
#   ② 文本级探测 dash 运行期拒绝的 bash 专有 set 选项（如 -o pipefail）——
#      sh -n 不执行脚本，故运行期选项错误必须靠静态扫描兜底。
# 本段函数供主逻辑与 scripts/tests/test_check_config.sh 复用（CHECK_CONFIG_LIB_ONLY）。

# dash 不支持的 bash 专有 set -o 选项（可按需扩充白名单）
# dash 支持：allexport errexit noglob nolog notify ignoreeof monitor nounset verbose xtrace vi
DASH_UNSUPPORTED_SET_OPTS="pipefail globstar nullglob histexpand braceexpand errtrace functrace hashall emacs"

# 剥离整行注释（行首或前导空白后 # 起始的行），避免把注释里的词误报
#   usage: strip_comments <file> → 输出无注释的非空行
strip_comments() {
  sed -E 's/^[[:space:]]*#.*$//' "$1" 2>/dev/null | grep -vE '^[[:space:]]*$' || true
}

# 校验单个内嵌 script 文本：dash 语法 + bash 专有 set 选项
#   usage: check_sh_script <label> <script_text>
#   通过返回 0；不通过 err 并返回 1
check_sh_script() {
  local label="$1" text="$2" tmp opt stripped
  tmp="$(mktemp)"
  printf '%s\n' "$text" > "$tmp"

  # ① POSIX/dash 语法解析（抓数组 / [[ 等 bash 专有语法）
  if ! sh -n "$tmp" >/dev/null 2>&1; then
    err "内嵌 script sh 语法错误：$label（POSIX sh/dash 解析失败）"
    rm -f "$tmp"; return 1
  fi

  # ② dash 运行期拒绝的 bash 专有 set 选项
  #   去掉整行注释后逐行扫；只匹配真正的 set 命令行，避免误伤字符串/参数
  #   匹配形如：set -o pipefail / set -euo pipefail / set -eo pipefail / set -e -o pipefail
  #   两个分支都必须以行首锚点 ^ 开头：否则字符串字面量（如 echo "set -o pipefail"）
  #   里的 set 子串也会被误报为不兼容。
  stripped="$(strip_comments "$tmp")"
  for opt in $DASH_UNSUPPORTED_SET_OPTS; do
    if printf '%s\n' "$stripped" \
        | grep -Eq '^[[:space:]]*set([[:space:]].*)?(^|[[:space:]])-o[[:space:]]+'"${opt}"'([[:space:]]|$)|^[[:space:]]*set[[:space:]]+-[[:alpha:]]*o[[:space:]]+'"${opt}"'([[:space:]]|$)'; then
      err "内嵌 script 含 bash 专有 set 选项：$label（dash 不支持 -o $opt，会致 CI 红）"
      rm -f "$tmp"; return 1
    fi
  done

  ok "内嵌 script sh 兼容：$label"
  rm -f "$tmp"
  return 0
}

# ─────────────────────────────────────────────────────────────
# 术语一致性守护函数（F1 · T-061 · Issue #338，防 #348 型回归）
#   权威术语 =「自动解冲」（T-044-A2 解冲引擎注释/函数名/CASEBOOK 唯一真源）。
#   防复发对象：汇总/日志行的**标签字段**（形如 `自动解冲=${resolved}`）在后续
#   追加新字段时被误写成同义异词「自动解冲突」（PR #348 实例：watchdog.sh
#   L1120 log 行加「合并停摆」字段时把 L1117 summary 行的 自动解冲= 误写为
#   自动解冲突=，与既有命名不一致）。
#   判定口径：只扫「标签字段」形态（权威词紧贴 `=`，形如 <auth>=）；不扫描
#   功能叙述句中语义正确的「自动解冲突」（watchdog.sh L1268/L1278 叙述句属
#   白名单外，勿回溯），因此 guard 不会误伤叙述句。
#   ① <auth>= 至少一处存在（防整段删除后守护空转成假绿）；
#   ② <forbid>= 零处（forbid = auth 的同义异词形态，如 自动解冲突）。
#   usage: assert_term_label <file> <authoritative> <forbidden>
#   通过返回 0；不通过 err 并返回 1。供主逻辑与 scripts/tests/ 复用。
assert_term_label() {
  local file="$1" auth="$2" forbid="$3" fname n
  fname="$(basename "$file")"
  if [ ! -f "$file" ]; then
    err "术语一致性守护目标缺失：$file"
    return 1
  fi
  if grep -qF "${auth}=" "$file"; then
    ok "术语一致性：$fname 含权威标签「${auth}=」"
  else
    err "术语一致性：$fname 缺权威标签「${auth}=」（守护空转，疑似整段被改写）"
    return 1
  fi
  n="$(grep -cF "${forbid}=" "$file" || true)"
  if [ "$n" -eq 0 ]; then
    ok "术语一致性：$fname 零「${forbid}=」回归标签"
    return 0
  fi
  err "术语一致性：$fname 含 $n 处「${forbid}=」，与权威「${auth}=」不一致（追加行误改术语，须改回）"
  return 1
}


# ─────────────────────────────────────────────────────────────
# 运行单个 scripts/tests/test_*.sh 单测并捕获 stderr：
#   通过返回 0；失败把 stderr 尾部（tail -20，缩进）打到 stdout 便于 CI 日志定位根因，
#   并返回 1（同时经 err() 置全局 fail，驱动主逻辑最终退出码）。
#   usage: run_one_test_script <test_script_path>
#   （CHECK_CONFIG_LIB_ONLY=1 下可独立单测，以 mock 通过/失败的单测脚本断言行为）
run_one_test_script() {
  local t="$1" tmp_err
  tmp_err="$(mktemp)"
  # stdout 丢弃，stderr 落临时文件：失败时打印其尾部，便于 CI 日志直接定位根因
  # （如极简镜像缺 git 时单测 127，可见 `git: not found`；若断言失败可见 diff）
  if bash "$t" >/dev/null 2>"$tmp_err"; then
    ok "单测通过：$t"
    rm -f "$tmp_err"
    return 0
  else
    err "单测失败：$t（stderr 尾部如下；完整明细运行 bash $t 查看）"
    # stderr 尾部若干行，缩进打印以与检查项输出区分
    tail -20 "$tmp_err" | sed 's/^/      /'
    rm -f "$tmp_err"
    return 1
  fi
}

# 测试可 source：CHECK_CONFIG_LIB_ONLY=1 时只加载函数，不执行自检
if [ "${CHECK_CONFIG_LIB_ONLY:-0}" = "1" ]; then
  return 0
fi


command -v yq >/dev/null 2>&1 || { echo "需要 yq（mikefarah/yq）"; exit 1; }

# ── 1. 角色名 ↔ .cnb/npc.yml 顶层 key 一致性 ──────────────────────
mapfile -t ROLES < <(yq -r '.npc.roles[].name' .cnb/settings.yml 2>/dev/null || true)
[ "${#ROLES[@]}" -eq 0 ] && err "settings.yml 未解析出任何角色"
printf '角色数：%s\n' "${#ROLES[@]}"

mapfile -t NPC_KEYS < <(yq -r 'keys | .[]' .cnb/npc.yml 2>/dev/null || true)
for r in "${ROLES[@]}"; do
  # 系统保留 key：$ 为默认，.npc 为本文件内锚点定义，不参与角色匹配
  if printf '%s\n' "${NPC_KEYS[@]}" | grep -qxF "$r"; then
    ok "角色「$r」已在 .cnb/npc.yml 配置流水线"
  else
    err "角色「$r」在 .cnb/npc.yml 缺少同名顶层 key（将走 \$ 默认，且大小写/字符须精确一致）"
  fi
done

# ── 2. 角色规范文件存在性 ────────────────────────────────────────
while IFS= read -r f; do
  [ -z "$f" ] && continue
  if [ -f "$f" ]; then ok "规范存在：$f"; else err "规范缺失：$f"; fi
done < <(yq -r '.npc.roles[].prompt' .cnb/settings.yml 2>/dev/null \
         | grep -oE 'docs/spec/agent/[a-z0-9._-]+\.md' | sort -u)

# ── 0. 公共配置数组（yml 清单单点维护）──────────────────────────
# 需纳入 YAML 解析与内嵌 script 校验的 yml 清单。供第 3 节（YAML 可解析）与
# 4b 节（内嵌 script sh 兼容）共用同一数组；新增 .cnb/*.yml 仅改此处，勿双处硬编码。
CONFIG_YMLS=(.cnb.yml .cnb/npc.yml .cnb/watchdog.yml .cnb/settings.yml .cnb/docker-image.yml)

# ── 3. YAML 可解析 ──────────────────────────────────────────────
for f in "${CONFIG_YMLS[@]}"; do
  if [ "$(yq -r 'type' "$f" 2>/dev/null)" = "object" ]; then ok "YAML 合法：$f"; else err "YAML 解析失败：$f"; fi
done

# ── 4. shell 脚本语法 ───────────────────────────────────────────
for f in scripts/*.sh; do
  if bash -n "$f"; then ok "shell 语法合法：$f"; else err "shell 语法错误：$f"; fi
done


# ── 4b. 汇总校验各 yml 内所有 script 块（check_sh_script / strip_comments 见文件顶部）──
#   kislyuk yq = jq 语法，CI/本机均为 Debian apt 版
for f in "${CONFIG_YMLS[@]}"; do
  [ -f "$f" ] || continue
  local_total="$(yq -r '[ .. | objects | select(has("script")) | .script? // empty ] | length' "$f" 2>/dev/null || echo 0)"
  [ "${local_total:-0}" -gt 0 ] 2>/dev/null || continue
  i=0
  while [ "$i" -lt "$local_total" ]; do
    scr="$(yq -r "[ .. | objects | select(has(\"script\")) | .script? // empty ][$i]" "$f" 2>/dev/null || true)"
    if [ -n "$scr" ]; then
      check_sh_script "$f#script[$i]" "$scr" || true
    fi
    i=$((i + 1))
  done
done

# ── 5. 巡检配置约束（官方：crontab 必须绑明确单一分支，最小间隔 5 分钟）──
CRON_KEYS="$(yq -r 'keys | .[]' .cnb/watchdog.yml 2>/dev/null || true)"
for b in $CRON_KEYS; do
  case "$b" in
    */*|*'*'*|'') err "crontab 分支 key「$b」非法：必须是明确的单一分支名，不支持 glob 与通配" ;;
    *) ok "crontab 分支合法：$b" ;;
  esac
done
yq -r '.[. | keys[0]] | keys | .[]' .cnb/watchdog.yml 2>/dev/null | while IFS= read -r k; do
  case "$k" in
    "crontab: "*) ok "crontab 表达式：$k" ;;
    *) ;;
  esac
done

# ── 7. 体系配置交叉一致性守护（system-sanity 移植 · i.o/x PR #33 · Issue #333）──
#   目标：防「同一事实多处不同答案」型漂移——能力包/参考文档 ↔ 角色 prompt 引用
#   ↔ 总纲章节锚点，三处任一改动不同步即在此报出（本仓已踩：拆册漏改旧落点、
#   体量自声明与实测不符，见 docs/casebook/docs-refactor.md）。
#   只做**存在性与引用可达性**校验，不改任何内容。

# 7.1 能力包/参考文档引用可达：settings.yml 各角色 prompt 中出现的
#     skills/**.md 相对路径必须真实存在（防 prompt 注入引导指向已删/未建文件）
while IFS= read -r f; do
  [ -z "$f" ] && continue
  if [ -f "$f" ]; then ok "能力包引用可达：$f"; else err "能力包引用失效：$f（settings.yml 有引导但文件不存在）"; fi
done < <(yq -r '.npc.roles[].prompt' .cnb/settings.yml 2>/dev/null \
         | grep -oE 'skills/[A-Za-z0-9._/-]+\.md' | sort -u)

# 7.2 总纲章节锚点可达：settings.yml / 角色规范里写的「AGENTS.md §X.X」须在总纲真实存在
#     （防拆册/重排章节后 prompt 仍指旧锚点，NPC 读不到该节）
while IFS= read -r sec; do
  [ -z "$sec" ] && continue
  if grep -qE "^#{2,3} (${sec}|九点[五六])[、. ]" AGENTS.md; then
    ok "总纲锚点可达：§$sec"
  else
    err "总纲锚点失效：AGENTS.md 中找不到 §$sec 小节（settings/规范仍在引用，疑似拆册或重排后未同步）"
  fi
done < <(grep -rhoE 'AGENTS\.md §[0-9]+(\.[0-9]+)?' .cnb/settings.yml docs/spec/agent/*.md 2>/dev/null \
         | grep -oE '[0-9]+(\.[0-9]+)?$' | sort -u)

# 7.3 技能目录与 frontmatter name 一致：CNB Skills 按 name 命中，不一致将静默不加载
for d in skills/*/; do
  [ -f "$d/SKILL.md" ] || continue
  nm="$(basename "$d")"
  fm="$(sed -n '1,20p' "$d/SKILL.md" | grep -m1 -E '^name:' | sed 's/^name:[[:space:]]*//' | tr -d '"' | tr -d "'" | tr -d '[:space:]')"
  if [ "$fm" = "$nm" ]; then
    ok "技能名一致：$nm"
  else
    err "技能名不一致：目录 $nm 的 SKILL.md frontmatter name=$fm（CNB 按 name 命中，不一致将静默不加载）"
  fi
done

# 7.4 角色评论双事件齐全：settings.yml 每个角色须在 .cnb/npc.yml 同时声明
#     issue.comment@npc 与 pull_request.comment@npc（角色名下同名事件覆盖 $ 默认段，
#     缺 pull_request 段则该角色在 PR 评论区被 @ 时只能走 $ 兜底，人设行为不可预期）。
#     来源：i.o/x PR #54「评论触发不分场景」同源缺陷；本仓实测太史令曾独缺。
#     实现坑（实测）：yq 走 jq 语法，`.<中文键>` 直接解析失败（"unusually named field"），
#     故改用 to_entries 拍平成「角色 事件」二元组再聚合比较，避免键名语法问题。
EV_PAIRS="$(yq -r 'to_entries[] | select(.key | test("^\\.$") | not) | .key as $k | (.value | keys[]) | "\($k) \(.)"' .cnb/npc.yml 2>/dev/null || true)"
for r in "${ROLES[@]}"; do
  # 该角色在 .cnb/npc.yml 无同名顶层 key（EV_PAIRS 无 "$r " 前缀行）时，双事件无从谈起，
  # 由第 1 节统一报「缺少同名顶层 key」；此处跳过，避免同一根因被 §7.4 再叠加一条。
  # （实现坑：勿用 `grep -qxF "$r"`，会把 `$`/`.npc 0` 等噪音行误当命中。）
  if ! printf '%s\n' "$EV_PAIRS" | grep -qE "^$r "; then
    continue
  fi
  has_issue=0; has_pr=0
  if printf '%s\n' "$EV_PAIRS" | grep -qxF "$r issue.comment@npc"; then has_issue=1; fi
  if printf '%s\n' "$EV_PAIRS" | grep -qxF "$r pull_request.comment@npc"; then has_pr=1; fi
  if [ "$has_issue" = "1" ] && [ "$has_pr" = "1" ]; then
    ok "评论双事件齐全：$r"
  else
    err "评论双事件缺失：角色「$r」在 .cnb/npc.yml 缺 issue.comment@npc 或 pull_request.comment@npc（PR 上 @ 该角色将走 \$ 兜底，与 Issue 上行为不一致）"
  fi
done


# ── 8. 术语一致性守护（F1 · T-061 · Issue #338，防 #348 型回归）──────
#   权威术语「自动解冲」须在关键脚本（scripts/watchdog.sh 等）的汇总/日志
#   标签字段中一致使用，禁止被后续追加行改写为同义异词「自动解冲突」。
#   watchdog.sh 是巡检汇总/日志行的落点，故作为首要 grep 目标纳入守护
#   （非仅本文件自检，防 watchdog 侧回归）。函数定义见文件顶部。
#   扩充守护范围时在此追加 assert_term_label <file> <auth> <forbid> 即可。
assert_term_label scripts/watchdog.sh "自动解冲" "自动解冲突" || true

# ── 6. 核心脚本单测（scripts/tests/，mock cnb，不触网）────────────
# 每个单测经 run_one_test_script 执行（捕获 stderr，失败打印其尾部，见文件顶部函数定义）
if [ -d scripts/tests ]; then
  for t in scripts/tests/test_*.sh; do
    [ -e "$t" ] || continue
    run_one_test_script "$t" || true
  done
fi

[ "$fail" -eq 0 ] && { echo; echo "配置自检全部通过"; } || { echo; echo "配置自检存在失败项"; }
exit "$fail"
