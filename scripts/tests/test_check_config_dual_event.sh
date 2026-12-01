#!/bin/bash
# check-config.sh 第 7.4 节「角色评论双事件齐全」守护 独立单测
# 背景（Issue #333 第 5 轮 / i.o/x PR #54 同源缺陷）：
#   角色在 .cnb/npc.yml 只声明 issue.comment@npc 而缺 pull_request.comment@npc 时，
#   PR 评论区 @ 该角色只能走 $ 兜底段，人设行为与 Issue 上不一致（本仓太史令曾独缺）。
# 覆盖：
#   ① 双事件齐全 → 报 ✅「评论双事件齐全」（含中文角色名，验证 yq 键名解析不炸）；
#   ② 缺 pull_request.comment@npc → 报 ❌；
#   ③ 角色名在 npc.yml 无同名顶层 key → 跳过不误报（该情形由第 1 节负责报错）；
#   ③b 负向样例：断言正则（无全角问号）能命中真实叠加报错格式，证 ③ 具备拦截回归能力、防假绿。
#
# 用法：bash scripts/tests/test_check_config_dual_event.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  ❌ %s（%s）\n' "$1" "$2"; }

# ── 构造最小仓库沙箱（不动真实仓库文件）──
D="$(mktemp -d)"
trap 'rm -rf "$D"' EXIT
mkdir -p "$D/.cnb" "$D/docs/spec/agent" "$D/skills" "$D/scripts/tests"

# settings.yml：三个角色（双事件齐全 / 缺 pull_request / 无同名 key）
cat > "$D/.cnb/settings.yml" <<'EOF'
npc:
  roles:
    - name: 甲部
      prompt: "见 docs/spec/agent/works.md"
    - name: 乙部
      prompt: "见 docs/spec/agent/works.md"
    - name: 丙部
      prompt: "见 docs/spec/agent/works.md"
EOF
# npc.yml：甲部双事件齐全；乙部只有 issue；丙部不出现
cat > "$D/.cnb/npc.yml" <<'EOF'
.npc: &npc
  - docker:
      image: node:20
    stages:
      - name: npc go
        type: npc:go
甲部:
  issue.comment@npc: *npc
  pull_request.comment@npc: *npc
乙部:
  issue.comment@npc: *npc
$:
  issue.comment@npc: *npc
  pull_request.comment@npc: *npc
EOF
printf '# 总纲\n' > "$D/AGENTS.md"
printf '# works\n' > "$D/docs/spec/agent/works.md"
# watchdog.yml：合法单分支 crontab（第 5 节需要）
cat > "$D/.cnb/watchdog.yml" <<'EOF'
main:
  "crontab: */5 * * * *":
    - name: x
      script: echo hi
EOF
printf 'name: main\npush:\n  - stages:\n      - name: a\n        script: echo a\n' > "$D/.cnb.yml"
printf 'name: img\npush:\n  - stages:\n      - name: a\n        script: echo a\n' > "$D/.cnb/docker-image.yml"
# 其余自检项需要的最小文件；scripts/*.sh 为空目录时通配不展开，故放一个占位
printf '#!/bin/bash\ntrue\n' > "$D/scripts/noop.sh"

# MUST run the sandbox COPY, not $ROOT original: check-config.sh derives ROOT from
# BASH_SOURCE and cd's there; its section 6 then globs $ROOT/scripts/tests/test_*.sh.
# Calling the original would make ROOT point back at the real repo -> this very test
# gets executed again -> infinite recursion (observed: 10min no output, killed).
cp "$ROOT/scripts/check-config.sh" "$D/scripts/check-config.sh"
out="$(cd "$D" && bash "$D/scripts/check-config.sh" 2>&1)"
if printf '%s' "$out" | grep -q "双事件守护单测"; then
  bad "沙箱自检未隔离第 6 节单测递归" "输出含子单测痕迹"
fi

case "$out" in
  *"✅ 评论双事件齐全：甲部"*) ok "双事件齐全判 ✅（中文角色名）" ;;
  *) bad "双事件齐全判 ✅（中文角色名）" "未见该行" ;;
esac

case "$out" in
  *"❌ 评论双事件缺失：角色「乙部」"*) ok "缺 pull_request.comment@npc 判 ❌" ;;
  *) bad "缺 pull_request.comment@npc 判 ❌" "未见该行" ;;
esac

# 「丙部」在 npc.yml 无同名顶层 key：第 1 节本就该报缺 key 的错，但 7.4 节**不应**
#   再叠加一条「双事件缺失」（否则同一根因两份报错）。故只断言 7.4 那一行不出现丙部。
#   断言正则须匹配真实报错文本：`…角色「丙部…`（「角色」后是 `「`，**无全角问号**）。
#   实现坑（实测，Issue #333 第 5 轮封驳）：曾写成 `角色？「?丙部`——`？`（U+FF1F）
#   是**全角字面字符**而非 ERE 元字符，真实报错中不存在 → 正则永不命中 → 恒走 else 判 ok，
#   造成假绿。故将断言抽为变量 DUAL_EVENT_C 供 ③ 与 ③b 负向样例共用，防回归再假绿。
DUAL_EVENT_C='双事件(齐全|缺失)：角色「?丙部'
if printf '%s' "$out" | grep -qE "$DUAL_EVENT_C"; then
  bad "无同名顶层 key 的角色应跳过" "7.4 节对丙部重复报错"
else
  ok "无同名顶层 key 的角色跳过（不重复报错）"
fi

# ③b 负向样例：若 §7.4 对无同名 key 角色（丙部）回归叠加报错，其真实报错格式为
#   `❌ 评论双事件缺失：角色「丙部」…`（无全角问号）。断言正则必须能命中该真实格式，
#   否则修正后的断言仍会假绿漏报——本负向样例即证「③ 具备拦截回归的能力」。
real_dup_msg="❌ 评论双事件缺失：角色「丙部」在 .cnb/npc.yml 缺 issue.comment@npc 或 pull_request.comment@npc（PR 上 @ 该角色将走 \$ 兜底，与 Issue 上行为不一致）"
if printf '%s\n' "$real_dup_msg" | grep -qE "$DUAL_EVENT_C"; then
  ok "断言正则能命中真实叠加报错格式（负向有效，防假绿）"
else
  bad "断言正则能命中真实叠加报错格式（负向有效，防假绿）" "正则未命中真实格式 → ③ 仍会假绿漏报"
fi

printf '\n双事件守护单测：%s 通过 / %s 失败\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
