#!/bin/bash
# =============================================================================
#  scripts/gpg-setup.sh - GPG 个人签名接管（启动 NPC SDK 之前配置签名环境）
#
#  来源：改编自 XMZZUZHI/SuperNPC scripts/gpg-setup.sh（Issue #30 调研落地）。
#
#  作用：
#    在 NPC 执行任务前，使用环境变量 GPG_API / GPG_KEY（或 PLUGIN_GPG_API /
#    PLUGIN_GPG_KEY）完成以下配置：
#      1. 通过分发 API 拉取并导入触发者本人的 GPG 私钥
#      2. 回填 git 提交身份（user.name / user.email，取自 CNB 环境变量）
#      3. 配置 git 全局签名（user.signingkey / commit.gpgsign / gpg.program）
#      4. 通过真实的 git commit 回验签名是否落在本人密钥指纹上
#
#  与 SuperNPC 原版的差异：
#    - 原版硬编码触发者白名单 `qixiaoxin`；本仓库由「触发者名单变量」裁决：
#        GPG_SIGN_USERS 未设置/空    → 默认跳过签名接管（平台章已满足合规）
#        GPG_SIGN_USERS=ALL          → 所有触发者均尝试接管
#        GPG_SIGN_USERS=a,b,c        → 仅名单内 CNB_BUILD_USER 接管
#      避免任何非预期触发者误入私钥分发链路。
#
#  用法：
#    独立调用：  source scripts/gpg-setup.sh && setup_gpg_env
#    （依赖 gpg-verify-lib.sh 提供的指纹提取/匹配纯函数）
#
#  环境变量（由流水线/密钥仓库注入）：
#    GPG_API  / PLUGIN_GPG_API   —— 私钥分发 API 地址（返回 JSON，含 private_key_url）
#    GPG_KEY  / PLUGIN_GPG_KEY   —— 私钥 passphrase
#    GPG_SIGN_USERS              —— 触发者名单（ALL 或逗号分隔用户名，缺省=不接管）
#    CNB_BUILD_USER / CNB_BUILD_USER_EMAIL / CNB_BUILD_USER_NICKNAME —— 平台内置
#
#  设计原则：
#    - 全部为"尽力而为"：失败仅返回非 0 并输出告警，不阻塞调用方启动。
#    - 不落盘私钥明文到永久文件系统（下载到临时文件，导入后即删）。
#    - 不输出任何密钥明文；名单裁决只做存在性判断。
# =============================================================================

# 仅在作为脚本直接执行时才 set -euo pipefail（被 source 时不强制，避免影响调用方）
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  set -euo pipefail
fi

# ========================= 日志工具 =========================
_gpg_log() { echo "[gpg-setup] $*"; }
_gpg_info() { _gpg_log "[INFO] $*"; }
_gpg_warn() { _gpg_log "[WARN] $*"; }

# ========================= 工具函数 =========================
# 带指数退避重试的 curl 封装：抗网络临时波动（分发 API / 私钥下载偶发超时或 TLS 抖动）。
# 环境变量 CURL_RETRY 可覆盖重试次数（默认 5 次）。
gpg_setup_curl_with_retry() {
  local retries="${CURL_RETRY:-5}"
  local attempt=0
  local rc=1
  while [ "$attempt" -lt "$retries" ]; do
    attempt=$((attempt + 1))
    # shellcheck disable=SC2086
    if curl "$@"; then
      rc=0
      break
    else
      rc=$?
      if [ "$attempt" -lt "$retries" ]; then
        local wait=$((2 ** attempt))
        _gpg_warn "curl 第 ${attempt} 次尝试失败（rc=$rc），等待 ${wait}s 后重试..."
        sleep "$wait"
      fi
    fi
  done
  return "$rc"
}

# 判断当前触发者是否在签名接管名单内。
# 入参：无（读 GPG_SIGN_USERS / CNB_BUILD_USER）
# 返回：0=接管；1=跳过
_gpg_user_in_sign_list() {
  local users="${GPG_SIGN_USERS:-}"
  local current="${CNB_BUILD_USER:-}"
  # 缺省不接管（与调研结论一致：平台章已满足当前合规，签名接管需显式开启）
  [ -n "$users" ] || return 1
  # ALL 全员接管
  [ "$users" = "ALL" ] && return 0
  # 逗号分隔名单精确匹配（容忍空格）
  local u=""
  local old_ifs="$IFS"
  IFS=','
  for u in $users; do
    u="${u// /}"
    [ -n "$u" ] && [ "$u" = "$current" ] && { IFS="$old_ifs"; return 0; }
  done
  IFS="$old_ifs"
  return 1
}

# ========================= 依赖的验签纯函数库 =========================
_gpg_setup_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=gpg-verify-lib.sh
. "${_gpg_setup_dir}/gpg-verify-lib.sh"

# ========================= 主逻辑：setup_gpg_env =========================
# 返回：
#   0  - 成功完成签名环境配置（或触发者不在名单 / 缺变量时优雅跳过）
#   1  - 配置过程中出现可重试/应告警的失败（调用方可决定是否重试或忽略）
#
# 导出（供调用方使用）：
#   GPG_SIGN_KEY_ID / GPG_SIGN_PLATFORM / GPG_WRAPPER
setup_gpg_env() {
  # 兼容旧架构的环境变量名（PLUGIN_GPG_* 由密钥仓库 npc.yml 注入）
  local gpg_api="${PLUGIN_GPG_API:-${GPG_API:-}}"
  local gpg_key="${PLUGIN_GPG_KEY:-${GPG_KEY:-}}"
  local gpg_key_id=""

  # 注入链路诊断：明确区分变量来源，输出脱敏的存在性判断
  _gpg_info "GPG 注入链路诊断：PLUGIN_GPG_API=$([ -n "${PLUGIN_GPG_API:-}" ] && echo 已注入 || echo 空) "\
        "/ GPG_API=$([ -n "${GPG_API:-}" ] && echo 已注入 || echo 空) "\
        "/ PLUGIN_GPG_KEY=$([ -n "${PLUGIN_GPG_KEY:-}" ] && echo 已注入 || echo 空) "\
        "/ GPG_KEY=$([ -n "${GPG_KEY:-}" ] && echo 已注入 || echo 空)"

  # 触发者名单裁决：缺省跳过，显式开启才进入签名接管链路
  if ! _gpg_user_in_sign_list; then
    _gpg_info "触发者 ${CNB_BUILD_USER:-<空>} 未列入 GPG_SIGN_USERS（当前: ${GPG_SIGN_USERS:-<未设置>}），跳过 GPG 签名接管"
    return 0
  fi

  _gpg_info "触发者 ${CNB_BUILD_USER} 命中 GPG_SIGN_USERS，启用 GPG 签名接管"

  # 回填 git 提交身份：cnb-gpgsign 签名时会用 CNB 身份校验 author，
  # git 缺少 user.name/user.email 或邮箱不匹配已验证邮箱会 403 "Author is invalid"。
  if [ -n "${CNB_BUILD_USER_EMAIL:-}" ]; then
    git config --global user.email "${CNB_BUILD_USER_EMAIL}"
  elif [ -n "${CNB_COMMITTER_EMAIL:-}" ]; then
    git config --global user.email "${CNB_COMMITTER_EMAIL}"
  fi
  if [ -n "${CNB_BUILD_USER_NICKNAME:-}" ]; then
    git config --global user.name "${CNB_BUILD_USER_NICKNAME}"
  elif [ -n "${CNB_BUILD_USER:-}" ]; then
    git config --global user.name "${CNB_BUILD_USER}"
  fi

  if [ -z "$gpg_api" ] || [ -z "$gpg_key" ]; then
    _gpg_warn "触发者已列入签名名单但 GPG_API/GPG_KEY 环境变量未设置，GPG 签名将不可用"
    return 0
  fi

  # 配置 GPG 不使用 TTY（容器环境）
  mkdir -p "$HOME/.gnupg"
  echo "allow-loopback-pinentry" > "$HOME/.gnupg/gpg-agent.conf"
  echo "pinentry-mode loopback" > "$HOME/.gnupg/gpg.conf"
  chmod 700 "$HOME/.gnupg"

  _gpg_info "正在从分发 API 获取 GPG 密钥配置（JSON）..."
  local gpg_config gpg_private_key_url gpg_platform gpg_api_rc=1
  gpg_config=$(gpg_setup_curl_with_retry -sf --max-time 15 "$gpg_api" 2>/tmp/gpg_api_err) && gpg_api_rc=0 || gpg_api_rc=$?
  if [ -z "$gpg_config" ]; then
    _gpg_warn "GPG 分发 API 不可达或返回空响应（curl rc=$gpg_api_rc，错误: $(head -c 200 /tmp/gpg_api_err 2>/dev/null || echo 无)），GPG 签名将不可用"
    rm -f /tmp/gpg_api_err
    return 1
  fi
  rm -f /tmp/gpg_api_err

  # 分发 API 会从用户多把 GPG 密钥中随机返回一把（platform 字段标识），
  # 持有人均为触发者本人，仅解析 platform 做可追溯记录，精确选键由
  # extract_private_key_fingerprints 保证（杜绝 head -1 误取历史遗留密钥）。
  gpg_platform=$(extract_platform "$gpg_config")
  gpg_private_key_url=$(echo "$gpg_config" | jq -r '.private_key_url // empty' 2>/dev/null || true)
  _gpg_info "解析 JSON 完成，平台=${gpg_platform:-(空)}，私钥 URL: ${gpg_private_key_url:-(空)}"
  if [ -z "$gpg_private_key_url" ]; then
    _gpg_warn "JSON 中缺少 private_key_url 字段，GPG 签名将不可用"
    return 1
  fi

  # 下载私钥到临时文件
  local gpg_priv_file
  gpg_priv_file=$(mktemp 2>/dev/null) || true
  if [ -z "$gpg_priv_file" ]; then
    _gpg_warn "无法创建临时私钥文件，GPG 签名将不可用"
    return 1
  fi
  if ! gpg_setup_curl_with_retry -sf --max-time 15 "$gpg_private_key_url" -o "$gpg_priv_file" 2>/tmp/gpg_dl_err; then
    _gpg_warn "私钥下载失败（curl 错误: $(head -c 200 /tmp/gpg_dl_err 2>/dev/null || echo 无)），GPG 签名将不可用"
    rm -f "$gpg_priv_file" /tmp/gpg_dl_err
    return 1
  fi
  rm -f /tmp/gpg_dl_err

  _gpg_info "正在导入 GPG 私钥（平台=${gpg_platform:-(空)}）..."
  # ① 先在隔离密钥环中提取刚下载密钥的精确指纹集合（主+子），
  #    主指纹供 user.signingkey，完整集合供验签自检比对
  local gpg_key_fingerprints=""
  gpg_key_fingerprints=$(extract_private_key_fingerprints "$gpg_priv_file" "$gpg_key") || true
  gpg_key_id=$(echo "$gpg_key_fingerprints" | awk '{print $1}') || true
  # ② 再导入主密钥环供后续 git 签名实际使用
  if ! gpg --batch --yes --pinentry-mode loopback --passphrase "$gpg_key" --import "$gpg_priv_file" 2>/tmp/gpg_import_err; then
    _gpg_warn "GPG 密钥导入失败（私钥无效或 passphrase 错误）；gpg 错误: $(head -c 300 /tmp/gpg_import_err 2>/dev/null || echo 无)"
    rm -f "$gpg_priv_file" /tmp/gpg_import_err
    return 1
  fi
  rm -f "$gpg_priv_file" /tmp/gpg_import_err

  if [ -n "$gpg_key_id" ]; then
    _gpg_info "GPG 密钥导入成功，平台=${gpg_platform:-(空)}，Key ID: $gpg_key_id"

    # GPG 包装脚本：解决非交互签名时的 TTY 和 passphrase 问题。
    # 安全加固（刑部不过项 2）：wrapper 内含 GPG passphrase 明文，会被
    # git config gpg.program 长期引用、每次签名复用。故：写前收紧 umask 077，
    # 落盘后收紧权限（仅 owner 可读写执行，防 /tmp 共享目录他人读取明文），
    # 并注册 EXIT trap 在进程退出时清理该临时 wrapper，杜绝明文常驻共享目录。
    local gpg_wrapper="/tmp/gpg-wrapper.sh"
    local gpg_old_umask
    gpg_old_umask=$(umask)
    umask 077
    cat > "$gpg_wrapper" <<GPGEOF
#!/bin/sh
# GPG 包装器：确保所有调用都使用 loopback + passphrase 模式
exec gpg --pinentry-mode loopback --passphrase "$gpg_key" --batch --no-tty "\$@"
GPGEOF
    chmod 700 "$gpg_wrapper"
    umask "$gpg_old_umask"
    # 进程退出时清理 wrapper，避免 passphrase 明文常驻共享目录；
    # 签名验签自检在本进程内先于退出完成，不影响当前签名链路。
    trap 'rm -f "$gpg_wrapper"' EXIT

    # 配置 git 全局 GPG 签名
    git config --global user.signingkey "$gpg_key_id"
    git config --global commit.gpgsign true
    git config --global tag.gpgsign true
    git config --global gpg.program "$gpg_wrapper"

    export GPG_SIGN_KEY_ID="$gpg_key_id"
    export GPG_SIGN_PLATFORM="${gpg_platform:-}"
    export GPG_WRAPPER="$gpg_wrapper"

    _gpg_info "Git 全局 GPG 签名已启用（commit.gpgsign=true, key=$gpg_key_id, 平台=${gpg_platform:-(空)}）"

    # 个人签名验签自检：真实 git commit 链路回验签名落在本人密钥指纹上，
    # 失败仅告警不阻断（符合"尽力而为"原则）。
    verify_personal_signature "$gpg_key_id" "$gpg_key_fingerprints" "$gpg_key" \
      && _gpg_info "个人签名验签自检完成" \
      || _gpg_warn "个人签名验签自检未通过，请检查 GPG 密钥与注入链路（不影响调用方启动）"
    return 0
  else
    _gpg_warn "GPG 密钥导入成功但无法提取 Key ID，GPG 签名将不可用"
    return 1
  fi
}

# ========================= 个人签名验签自检 =========================
# 临时构建独立 git 仓库并提交，用 git log --show-signature 回验签名指纹。
verify_personal_signature() {
  local expected_key_id="$1"
  local expected_fingerprints="$2"
  local gpg_key="$3"
  local check_dir=""
  local sig_fingerprint=""

  [ -n "$expected_fingerprints" ] || expected_fingerprints="$expected_key_id"
  _gpg_info "执行个人签名验签自检（期望指纹: $expected_fingerprints）..."

  check_dir=$(mktemp -d)
  if [ -z "$check_dir" ]; then
    _gpg_warn "GPG 验签自检失败：无法创建临时目录"
    return 1
  fi

  ( cd "$check_dir" && {
    git init -q
    git config user.email "${CNB_BUILD_USER_EMAIL:-${CNB_COMMITTER_EMAIL:-npc@cnb.cool}}"
    git config user.name "${CNB_BUILD_USER_NICKNAME:-${CNB_BUILD_USER:-npc}}"
    echo "gpg-selfcheck-$(date +%s)" > selfcheck.txt
    git add selfcheck.txt
    if ! git commit -S -q -m "selfcheck" >/dev/null 2>&1; then
      _gpg_warn "GPG 验签自检失败：git commit -S 签名提交执行失败"
      return 1
    fi

    sig_fingerprint=$(git log --show-signature -1 2>&1 | extract_gpg_fingerprint || true)
    if [ -z "$sig_fingerprint" ]; then
      _gpg_warn "GPG 验签自检失败：未检测到签名指纹，可能回退为平台章或裸签"
      return 1
    fi

    if check_gpg_fingerprint "$sig_fingerprint" "$expected_fingerprints"; then
      _gpg_info "GPG 验签自检通过：Good signature，指纹 ${sig_fingerprint} 匹配个人密钥 ${expected_fingerprints}"
    else
      _gpg_warn "GPG 验签自检失败：签名指纹 ${sig_fingerprint} 与个人密钥 ${expected_fingerprints} 不一致，个人签名未接管"
      return 1
    fi
  } )
  local rc=$?
  rm -rf "$check_dir"
  return $rc
}

# ========================= 直接执行入口 =========================
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  setup_gpg_env
fi
