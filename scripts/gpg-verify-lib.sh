#!/bin/bash
# =============================================================================
#  GPG 个人签名验签 - 可复用纯函数库
#
#  供 entrypoint.sh 的 verify_personal_signature() 与 tests/ 单测共同引用，
#  保证指纹提取 / 匹配判定逻辑只有单一实现，避免测试与生产逻辑漂移。
#
#  设计要点：
#    - 全部为纯函数：仅依赖 stdin / 入参，无全局状态、无副作用（不写日志）。
#    - 支持三种典型验签结果：
#        ① 个人签名接管：指纹与期望密钥匹配（含短/长指纹差异，忽略大小写）
#        ② 平台章：指纹为 CNB Signing Key 等其他指纹 -> 判定为"未接管"
#        ③ 裸签 / 无指纹：未提取到指纹 -> 判定为"未接管"
#    - 与本库其它脚本一致，通过 source 引入后调用，可被 bash 单测直接驱动。
# =============================================================================

# 从 `git log --show-signature` 输出中提取实际签名指纹（十六进制）。
# 入参：无（从 stdin 读取验签文本）
# 输出：匹配到的第一个十六进制指纹；未匹配到则输出空字符串，并返回 1。
#
# 实现与 entrypoint.sh 原逻辑保持一致：
#   优先匹配 `using RSA key <指纹>` 行（gpg 的长指纹输出），
#   再退化为 `using <算法> key <指纹>` 通用形式，最后取 head -1。
#   注意：不能直接匹配任意十六进制串，否则会误命中密钥 ID 行或注释里的数字。
extract_gpg_fingerprint() {
  grep -oE "using [A-Z0-9]+ key [0-9A-F]{16,40}" \
    | grep -oE "[0-9A-F]{16,40}" \
    | head -1
}

# 判断提取到的实际指纹是否精确匹配期望的本人生成密钥（忽略大小写与短/长指纹差异）。
# 入参：$1=实际指纹，$2=期望密钥 ID（可为空格分隔的多把指纹，遍历任一匹配即判定接管）
# 返回：0=匹配（个人签名接管）；1=不匹配（未接管：平台章 / 其它密钥）
#
# 背景：同一把私钥可能包含主密钥与子密钥，git 签名实际常落在子密钥上，
#       而 user.signingkey 配置的是主指纹。为避免"主/子指纹不同"导致自检误报未接管，
#       这里支持期望指纹以空格分隔传入多把（主+子），任一命中即判定签名已接管。
check_gpg_fingerprint() {
  local actual="$1"
  local expected="$2"
  local cand=""
  # 无指纹即视为"裸签/未接管"
  [ -n "$actual" ] || return 1
  # 遍历所有期望候选指纹（主密钥 + 各子密钥），任一包含即判定接管
  for cand in $expected; do
    if echo "$actual" | grep -qiE "$cand"; then
      return 0
    fi
  done
  return 1
}

# ============================================================================
#  多密钥分发 API 处理：
#  分发 API 会从用户拥有的多把 GPG 密钥中随机返回一把（platform 字段标识），
#  故提取 platform 做可追溯记录；精确选键由 extract_private_key_fingerprint 完成。
#  由于这些密钥的持有人都是同一个用户（触发者本人），无需固定到某一特定平台。
# ============================================================================

# 从分发 API 返回的 JSON 中提取 platform 字段（标识本次返回的是哪把密钥）。
# 入参：$1=API 返回的 JSON
# 输出：platform 字符串；缺失或 JSON 非法则输出空字符串。
extract_platform() {
  local json="$1"
  [ -n "$json" ] || return 1
  echo "$json" | jq -r '.platform // empty' 2>/dev/null || true
}

# 从一把私钥中提取其所有指纹（16 位短指纹集合，空格分隔），供精确选键与验签匹配复用。
# 采用隔离 GNUPGHOME 导入，避免与既有密钥环混叠，确保提取到的指纹就是刚下载的这把。
# 入参：$1=私钥文件路径，$2=密钥 passphrase
# 输出：该密钥环主密钥 + 所有子密钥的 16 位短指纹，以空格分隔（第一个为主指纹）；
#       导入失败或无密钥则输出空字符串并返回 1。
extract_private_key_fingerprints() {
  local keyfile="$1"
  local passphrase="$2"
  [ -s "$keyfile" ] || return 1
  local iso_home
  iso_home=$(mktemp -d 2>/dev/null) || return 1
  chmod 700 "$iso_home" 2>/dev/null || true
  # 在隔离密钥环中导入，随后无条件清理
  GNUPGHOME="$iso_home" gpg --batch --yes --pinentry-mode loopback \
      --passphrase "$passphrase" --import "$keyfile" >/dev/null 2>&1
  # 提取主密钥 + 所有子密钥指纹（fpr 记录顺序：主密钥在前，各子密钥随后）
  # 主密钥的 sec 行与其 fpr 相邻，但直接取所有 fpr 即覆盖主+子，再统一截取后 16 位
  local fps=""
  fps=$(GNUPGHOME="$iso_home" gpg --batch --list-secret-keys \
      --with-colons 2>/dev/null | awk -F: '$1=="fpr"{print substr($10,25)}' | paste -sd' ' -)
  rm -rf "$iso_home"
  [ -n "$fps" ] || return 1
  echo "$fps"
}

# 从一把私钥中提取其主指纹（16 位短指纹），用于精确指定签名密钥（git user.signingkey）。
# 采用隔离 GNUPGHOME 导入，避免与既有密钥环混叠，确保提取到的指纹就是刚下载的这把。
# 入参：$1=私钥文件路径，$2=密钥 passphrase
# 输出：16 位主指纹；导入失败或无密钥则输出空字符串并返回 1。
extract_private_key_fingerprint() {
  # 主指纹即 extract_private_key_fingerprints 返回集合中的第一个
  local all
  all=$(extract_private_key_fingerprints "$1" "$2") || return 1
  echo "$all" | awk '{print $1}'
}
