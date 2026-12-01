#!/bin/bash
# test_gpg_setup.sh —— gpg-setup.sh / gpg-verify-lib.sh 单元测试
# 覆盖：
#   ① 触发者名单裁决（缺省跳过 / ALL / 逗号名单 / 不在名单）
#   ② 缺 GPG_API/GPG_KEY 时优雅跳过
#   ③ 验签纯函数（指纹提取 / 指纹匹配 / 主+子多指纹）
# 全离线，不访问分发 API。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

pass=0 fail_t=0
t_ok()   { printf '  ✅ %s\n' "$*"; pass=$((pass+1)); }
t_fail() { printf '  ❌ %s\n' "$*"; fail_t=$((fail_t+1)); }

# 加载纯函数库
. scripts/gpg-verify-lib.sh

# ── 组 1：指纹提取/匹配纯函数 ──────────────────────────────
echo "组1：gpg-verify-lib 纯函数"

fp=$(printf 'gpg: Signature made Mon\n  using RSA key ABCDEF0123456789ABCDEF0123456789ABCDEF01\n' | extract_gpg_fingerprint || true)
[ "$fp" = "ABCDEF0123456789ABCDEF0123456789ABCDEF01" ] && t_ok "extract_gpg_fingerprint 长指纹" || t_fail "extract_gpg_fingerprint 长指纹（got: $fp）"

fp=$(printf 'gpg: using EDDSA key 0123456789ABCDEF\n' | extract_gpg_fingerprint || true)
[ "$fp" = "0123456789ABCDEF" ] && t_ok "extract_gpg_fingerprint 短指纹" || t_fail "extract_gpg_fingerprint 短指纹（got: $fp）"

fp=$(printf 'gpg: no signature found\n' | extract_gpg_fingerprint || true)
[ -z "$fp" ] && t_ok "无指纹输出空" || t_fail "无指纹输出空（got: $fp）"

check_gpg_fingerprint "ABCDEF0123456789ABCDEF01" "ABCDEF0123456789ABCDEF01" \
  && t_ok "指纹精确匹配" || t_fail "指纹精确匹配"

check_gpg_fingerprint "0123456789ABCDEF" "AAAABBBBCCCCDDDD 0123456789ABCDEF" \
  && t_ok "主+子多指纹任一命中" || t_fail "主+子多指纹任一命中"

if check_gpg_fingerprint "0123456789ABCDEF" "AAAABBBBCCCCDDDD"; then
  t_fail "不匹配应返回非0（误判通过）"
else
  t_ok "不匹配返回非0"
fi

check_gpg_fingerprint "abcdef0123456789" "ABCDEF0123456789" \
  && t_ok "大小写不敏感" || t_fail "大小写不敏感"

if check_gpg_fingerprint "" "ABCDEF0123456789"; then
  t_fail "空指纹应未接管（误判通过）"
else
  t_ok "空指纹=未接管"
fi

plat=$(extract_platform '{"platform":"github","private_key_url":"https://x"}')
[ "$plat" = "github" ] && t_ok "extract_platform" || t_fail "extract_platform（got: $plat）"

# ── 组 2：触发者名单裁决（独立子 shell 调整个脚本函数）──────
echo "组2：触发者名单裁决"

run_case() {
  # $1=GPG_SIGN_USERS $2=CNB_BUILD_USER $3=期望返回码
  local users="$1" user="$2" want="$3" rc
  if GPG_SIGN_USERS="$users" CNB_BUILD_USER="$user" bash -c '. scripts/gpg-setup.sh; _gpg_user_in_sign_list' >/dev/null 2>&1; then
    rc=0
  else
    rc=$?
  fi
  [ "$rc" -eq "$want" ] && t_ok "名单($users) user($user) → rc=$rc" || t_fail "名单($users) user($user) → rc=$rc（want $want）"
}

run_case ""               "xiaoguizi" 1   # 缺省跳过
run_case "ALL"            "xiaoguizi" 0   # ALL 接管
run_case "a,b,xiaoguizi"  "xiaoguizi" 0   # 名单命中
run_case "a, xiaoguizi"   "xiaoguizi" 0   # 名单容忍空格
run_case "a,b"            "xiaoguizi" 1   # 不在名单
run_case "xiaoguizi2"     "xiaoguizi" 1   # 前缀不误命中

# ── 组 3：setup_gpg_env 优雅跳过（不进入分发链路）──────────
echo "组3：setup_gpg_env 优雅跳过"

out=$(bash -c ". scripts/gpg-setup.sh; GPG_SIGN_USERS='' CNB_BUILD_USER='xiaoguizi'; setup_gpg_env" 2>&1) && rc=0 || rc=$?
if [ "$rc" -eq 0 ] && echo "$out" | grep -q "跳过 GPG 签名接管"; then
  t_ok "缺省跳过并返回0"
else
  t_fail "缺省跳过并返回0（rc=$rc, out: $(echo "$out" | head -3)）"
fi

out=$(bash -c ". scripts/gpg-setup.sh; GPG_SIGN_USERS='xiaoguizi' CNB_BUILD_USER='xiaoguizi' GPG_API='' GPG_KEY=''; setup_gpg_env" 2>&1) && rc=0 || rc=$?
if [ "$rc" -eq 0 ] && echo "$out" | grep -q "环境变量未设置"; then
  t_ok "名单内但缺密钥变量→告警跳过返回0"
else
  t_fail "名单内但缺密钥变量（rc=$rc, out: $(echo "$out" | head -3)）"
fi

# ── 汇总 ──────────────────────────────────────────────────
echo
echo "通过 $pass / 失败 $fail_t"
[ "$fail_t" -eq 0 ]
