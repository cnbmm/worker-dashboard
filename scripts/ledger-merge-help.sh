#!/bin/bash
# ledger-merge-help.sh —— 台账类高共写文件的「同文件串行写 + 撞行 keep-both」合流助手
#
# 背景（Issue #196 · T-044-A3 吏部 · 验收 A4 撞车防并发）：
#   TRACK.md / CASEBOOK.md / CHANGELOG.md 等是体系内「高共写文件」，多部门常并行各自追加
#   登记行 / 经验卡。两分支同改这些文件**不同行**时，若以「整文件取某一侧」解冲，会把另一侧
#   新增行整块丢掉（丢行）；同改**同一行**则撞车互相覆盖。T-037 / T-038 等均实测撞过 TRACK 行。
#   处置纪律（本次落地）：
#     ① **同文件串行写降并发**——凡高共写文件命中并发，先判串行（前一 PR 合入 main 再动），
#        不并行抢同一文件；
#     ② **撞行自动 keep-both 保留双方**——确需合流时，禁止「整文件单侧覆盖」解冲
#        （红线 6 / T-034「禁止 merge main 式解冲」），一律**线性重放 + 行级并集保留双方**
#        ：以当前 origin/main 为 base rebase / cherry-pick，把两版各自新增行全部保留（行级去重）。
#
# 职责：
#   1. is_ledger_file <file> —— 判定是否高共写文件（TRACK.md / CASEBOOK.md / CHANGELOG.md）。
#      凡命中一律**不得**以整文件单侧覆盖解冲；
#   2. union_keep_both <fileA> <fileB> —— keep-both 并集合并：先输出 A 全行，再追补 B 中 A 没有
#      的行（行级去重），保证双方各自新增行一条不丢、同内容不重复；
#   3. ledger_conflict_hint —— 线性重放遇高共写文件冲突时，提示按 keep-both 解冲、勿丢行。
#   CLI 与单测复用（LEDGER_MERGE_LIB_ONLY=1 source 本文件加载函数不执行主流程）。
#
# 退出码：is_ledger_file 命中=0 / 未命中=1；union_keep_both 成功=0 / 缺参=1。

# ── 高共写文件集（命中即受 keep-both 纪律约束）──────────────────────────────
ledger_files() {
  # 多个 basename，换行分隔；后续新增高共写文件在此登记
  printf 'TRACK.md\nCASEBOOK.md\nCHANGELOG.md\n'
}

# is_ledger_file <file> → 0=命中高共写；1=非
is_ledger_file() {
  local file="$1" base name
  [ -n "$file" ] || return 1
  base="${file##*/}"
  while IFS= read -r name; do
    [ "$name" = "$base" ] && return 0
  done < <(ledger_files)
  return 1
}

# union_keep_both <fileA> <fileB> → stdout 并集：A 全行 + B 独有行（行级去重），顺序稳定
#   用途：两分支各改动高共写文件不同行时，以「A 版全保留 + 补 B 独有新增」合成，两侧都不丢。
#   注意：仅适用「两侧均只在原表追加/无交错删改」的台账语义；内容级交错编辑仍须人工核验。
union_keep_both() {
  local fileA="$1" fileB="$2"
  [ -n "$fileA" ] && [ -n "$fileB" ] || { echo "usage: union_keep_both <fileA> <fileB>" >&2; return 1; }
  # 行级集合：用 awk 去重（首次出现保留），先 A 后 B，稳定保序
  awk 'NR==FNR { seen[$0]=1; print; next }
       { if (!seen[$0]) { seen[$0]=1; print } }' "$fileA" "$fileB"
}

# ledger_conflict_hint → 说明当前 rebase 冲突若涉及高共写文件如何处置
ledger_conflict_hint() {
  cat <<'HINT'
【keep-both 处置纪律】线性重放解冲 TRACK.md / CASEBOOK.md / CHANGELOG.md 冲突时：
1. 禁止整文件取某一侧（会丢另一侧新增行）；
2. 先 git diff 对照 <<<<<<< / ======= / >>>>>>> 两侧：若为「各自新增行」，用 union_keep_both
   把两侧新增行全部保留（行级去重），再手动把合并结果落回工作区；
3. 若两侧交错改动同一内容行（真撞行），逐块保留双方信息而非互删；
4. 冲突解决后 push --force-with-lease，回 TRACK 复核不丢任何已登记行。
HINT
}

# ── CLI 主入口（LEDGER_MERGE_LIB_ONLY=1 source 时跳过）──────────────────────
if [ "${LEDGER_MERGE_LIB_ONLY:-0}" != "1" ]; then
  case "${1:-}" in
    is-ledger)     is_ledger_file "${2:?usage: is-ledger <file>}"; rc=$?;
                   [ $rc -eq 0 ] && echo "hit: ${2##*/}（高共写，受 keep-both 约束）"
                   exit $rc ;;
    union)         union_keep_both "${2:?usage: union <fileA> <fileB>}" "${3:?usage: union <fileA> <fileB>}" ;;
    hint)          ledger_conflict_hint ;;
    *) echo "usage: ledger-merge-help.sh { is-ledger <file> | union <fileA> <fileB> | hint }" >&2; exit 2 ;;
  esac
fi
