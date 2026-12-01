#!/bin/bash
# 启用本地 git hooks —— 直推 main 防线（Issue #136 防复发）
#
# 用法：bash scripts/setup-hooks.sh（克隆本仓后必执行一次）
# 效果：git config core.hooksPath scripts/hooks
#   → pre-push 调 scripts/check-pre-push.sh 阻断直推 main/master/release*
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

git config core.hooksPath scripts/hooks
echo "✅ git hooks 已启用：core.hooksPath=scripts/hooks"
echo "   pre-push 直推 main 闸门生效（scripts/check-pre-push.sh）"
echo "   豁免：BYPASS_MAIN_PUSH=1（须留痕说明原因）/ CI 环境自动推送"
