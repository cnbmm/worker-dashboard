#!/bin/bash
# T-044-A2 单测：watchdog⑨ PR 冲突自动解冲引擎
#   决策函数（dept_marker / resolve_owned_branch / post_pull_note）：mock cnb，不触网
#   git 语义核心（git_rebase_replay）：本地真实 git 裸库 fixture 实测 —— 证明
#     · 正向：源部门分支基于旧 main，main 推进后干净线性重放，head 落到 main 尖端、无 merge commit
#     · 拒绝1：源分支含 merge commit（cond1）→ 拒自动 push
#     · 拒绝2：merge-tree 三方自动合并冲突 → 拒自动 push（不硬解）
#     · 拒绝3：push 失败（只读远端，模拟 force-with-lease 失败）→ 返回失败回落人工（cond4）
# 用法：bash scripts/tests/test_watchdog_resolve.sh
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WATCHDOG_LIB_ONLY=1 source "$ROOT/scripts/watchdog.sh"
PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }

FIX="$(mktemp -d)"
trap 'rm -rf "$FIX"' EXIT
export GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

echo "▶ 决策函数：归属判定（cond1）"
[ "$(dept_marker 'xgzwlkj/npcteam(兵部)')" = "兵部" ] && ok "dept_marker 兵部 → 兵部" || bad "dept_marker 兵部"
[ "$(dept_marker 'xgzwlkj/npcteam(工部)')" = "工部" ] && ok "dept_marker 工部 → 工部" || bad "dept_marker 工部"
[ -z "$(dept_marker 'x.g.z')" ] && ok "dept_marker 人工 → 空（归属不清）" || bad "dept_marker 人工应为空"
[ "$(dept_marker 'CodeBuddy')" = "CodeBuddy" ] && ok "dept_marker CodeBuddy → CodeBuddy" || bad "dept_marker CodeBuddy"
resolve_owned_branch x/y 9 'feat/T-9-兵部' 'xgzwlkj/npcteam(兵部)' && ok "兵部自建 feat/…-兵部 → 归属清晰" || bad "兵部自建分支应归属清晰"
resolve_owned_branch x/y 9 'fix/T-9-工部' 'xgzwlkj/npcteam(工部)' && ok "工部自建 fix/…-工部 → 归属清晰" || bad "工部自建 fix 分支应归属清晰"
if resolve_owned_branch x/y 9 'main' 'xgzwlkj/npcteam(兵部)'; then bad "head_ref=main 不应归属清晰"; else ok "head_ref=main → 归属不清，拒自动 push"; fi
if resolve_owned_branch x/y 9 'feat/T-9-刑部' 'xgzwlkj/npcteam(兵部)'; then bad "作者兵部却 head 刑部 → 不应归属清晰"; else ok "分支与作者部门不符 → 归属不清，拒自动 push"; fi
if resolve_owned_branch x/y 9 'feat/T-9-兵部' 'x.g.z'; then bad "作者人工却带部门分支 → 不应自动动"; else ok "作者非六部/CodeBuddy → 归属不清，拒自动 push"; fi

echo "▶ post_pull_note（cond3 留痕出口，mock cnb 校验传参）"
export PULL_NOTE_BODY=""
cnb() {
  if [[ "$*" == *post-pull-comment* ]]; then
    local f=""; while [ $# -gt 0 ]; do case "$1" in --body-file) f="$2";; esac; shift; done
    export PULL_NOTE_BODY="$(cat "$f")"
  fi
}
post_pull_note x/y 33 '【监正自动解冲】测试留痕'
case "$PULL_NOTE_BODY" in *"监正自动解冲"*) ok "post_pull_note 正确调 post-pull-comment 留痕" ;; *) bad "留痕 body 未正确传递：$PULL_NOTE_BODY" ;; esac
unset -f cnb

# ================= git 裸库 fixture =================
# make_origin：返回裸库路径；seed 出 main（含 conflict.txt）
make_origin() {
  local origin="$FIX/origin_$1.git"; mkdir -p "$origin"
  git init --bare -b main "$origin" >/dev/null 2>&1
  local seed="$FIX/seed_$1"; rm -rf "$seed"; mkdir -p "$seed"
  git -C "$seed" init -q -b main 2>/dev/null
  git -C "$seed" config commit.gpgsign false >/dev/null 2>&1 || true
  git -C "$seed" remote add origin "$origin"
  printf 'base\n' > "$seed/conflict.txt"; printf 'a\n' > "$seed/a.txt"
  git -C "$seed" add -A >/dev/null 2>&1
  git -C "$seed" commit -m "seed main" >/dev/null 2>&1
  git -C "$seed" push -u origin main >/dev/null 2>&1
  printf '%s' "$origin"
}
workdir() { # <origin> <tag> → 克隆工作目录路径
  local origin="$1" tag="$2"
  local wd="$FIX/w_$tag"; rm -rf "$wd"
  git clone --quiet "$origin" "$wd" >/dev/null 2>&1
  git -C "$wd" config commit.gpgsign false >/dev/null 2>&1 || true
  printf '%s' "$wd"
}

echo "▶ git_rebase_replay（本地裸库 fixture，实测线性重放）"
# —— 正向：dept 分支基于旧 main，main 已推进；replay 干净落到新 main，无 merge commit
OR1="$(make_origin 1)"
S1="$FIX/seed_1"
git -C "$S1" checkout -b feat/T-100-兵部 origin/main >/dev/null 2>&1
printf 'dept\n' > "$S1/b.txt"; git -C "$S1" add -A >/dev/null 2>&1; git -C "$S1" commit -m "feat: 兵部改动" >/dev/null 2>&1
git -C "$S1" push -u origin feat/T-100-兵部 >/dev/null 2>&1
git -C "$S1" checkout main >/dev/null 2>&1; printf 'mainadv\n' > "$S1/c.txt"; git -C "$S1" add -A >/dev/null 2>&1; git -C "$S1" commit -m "chore: main 前进" >/dev/null 2>&1
git -C "$S1" push origin main >/dev/null 2>&1
W1="$(workdir "$OR1" 1)"
if git_rebase_replay 'feat/T-100-兵部' "$W1" >/dev/null 2>&1; then ok "正向：兵部分支干净线性重放到新 main"; else bad "正向 replay 应成功"; fi
git -C "$W1" fetch origin main >/dev/null 2>&1; git -C "$W1" fetch origin feat/T-100-兵部 >/dev/null 2>&1
if git -C "$W1" merge-base --is-ancestor origin/main origin/feat/T-100-兵部; then ok "解冲后 head 已含 origin/main 尖端（mergeable）"; else bad "head 未追平 main"; fi
MC="$(git -C "$W1" log --merges origin/main..origin/feat/T-100-兵部 --oneline 2>/dev/null | wc -l | tr -d ' ')"
[ "$MC" = "0" ] && ok "解冲后源分支无 merge commit（线性重放）" || bad "出现 merge commit=$MC"

# —— 拒绝1：源分支含 merge commit（cond1）
OR2="$(make_origin 2)"; S2="$FIX/seed_2"
git -C "$S2" checkout -b feat/T-200-工部 origin/main >/dev/null 2>&1
printf 'dept2\n' > "$S2/d.txt"; git -C "$S2" add -A >/dev/null 2>&1; git -C "$S2" commit -m "feat: 工部" >/dev/null 2>&1
git -C "$S2" checkout main >/dev/null 2>&1; printf 'm2\n' > "$S2/m.txt"; git -C "$S2" add -A >/dev/null 2>&1; git -C "$S2" commit -m "main2" >/dev/null 2>&1; git -C "$S2" push origin main >/dev/null 2>&1
git -C "$S2" checkout feat/T-200-工部 >/dev/null 2>&1; git -C "$S2" merge origin/main --no-edit >/dev/null 2>&1
git -C "$S2" push -u origin feat/T-200-工部 >/dev/null 2>&1
W2="$(workdir "$OR2" 2)"
if git_rebase_replay 'feat/T-200-工部' "$W2" >/dev/null 2>&1; then bad "含 merge commit 不应自动 push"; else ok "拒绝1：源分支含 merge commit → 拒自动 push（cond1）"; fi

# —— 拒绝2：三方自动合并冲突（merge-tree 预检命中同一区域）
OR3="$(make_origin 3)"; S3="$FIX/seed_3"
git -C "$S3" checkout -b feat/T-300-刑部 origin/main >/dev/null 2>&1
printf 'conflict-刑部改\n' > "$S3/conflict.txt"; git -C "$S3" add -A >/dev/null 2>&1; git -C "$S3" commit -m "feat: 刑部改同区" >/dev/null 2>&1
git -C "$S3" checkout main >/dev/null 2>&1; printf 'conflict-main改\n' > "$S3/conflict.txt"; git -C "$S3" add -A >/dev/null 2>&1; git -C "$S3" commit -m "main 改同区" >/dev/null 2>&1; git -C "$S3" push origin main >/dev/null 2>&1
git -C "$S3" checkout feat/T-300-刑部 >/dev/null 2>&1; git -C "$S3" push -u origin feat/T-300-刑部 >/dev/null 2>&1
W3="$(workdir "$OR3" 3)"
if git_rebase_replay 'feat/T-300-刑部' "$W3" >/dev/null 2>&1; then bad "自动合并冲突不应硬解"; else ok "拒绝2：merge-tree 三方自动合并冲突 → 不硬解（转人工）"; fi

# —— 拒绝3：push 失败（远端 pre-receive 拒绝 = force-with-lease 失败同等的回滚路径 → cond4）
#   环境以 root 运行，chmod 只读拦不住；改用远端 pre-receive 钩子恒拒 push，确定性触发回滚。
#   main 先推进制造真实非快进重放，使 replay 产生的 commit 与 origin/head 不同 → 必然触发远端拒绝。
OR5="$(make_origin 5)"; S5="$FIX/seed_5"
git -C "$S5" checkout -b feat/T-400-礼部 origin/main >/dev/null 2>&1
printf 'dept4
' > "$S5/e.txt"; git -C "$S5" add -A >/dev/null 2>&1; git -C "$S5" commit -m "feat: 礼部" >/dev/null 2>&1
git -C "$S5" push -u origin feat/T-400-礼部 >/dev/null 2>&1
git -C "$S5" checkout main >/dev/null 2>&1; printf 'mainadv4
' > "$S5/f.txt"; git -C "$S5" add -A >/dev/null 2>&1; git -C "$S5" commit -m "main advance4" >/dev/null 2>&1; git -C "$S5" push origin main >/dev/null 2>&1
mkdir -p "$OR5/hooks"
printf '#!/bin/sh\nexit 1\n' > "$OR5/hooks/pre-receive"; chmod +x "$OR5/hooks/pre-receive"
W5="$(workdir "$OR5" 5)"
if git_rebase_replay 'feat/T-400-礼部' "$W5" >/dev/null 2>&1; then bad "远端拒绝 push 应回落人工"; else ok "拒绝3：push 失败（远端拒绝）→ 返回失败，回落人工（cond4）"; fi

echo
echo "结果：PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
