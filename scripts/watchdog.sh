#!/bin/bash
# 小监工 —— 启动确认 + 接力巡检（crontab 每 5 分钟点火，上一轮在跑则本轮跳过）
#
# 对应需求：
#   C1 「评论完成后读取页面确认调用的 npc 已经启动，没启动就过三分钟再圈一下」
#       → await_started：唤醒后回查评论 statuses 取 sn，再查构建状态；3 分钟未启动自动重圈
#   C2 小监工接力巡检：crontab 每 5 分钟点火；上一轮锁未释放则本轮直接跳过（等上一轮完成后接力）
#       → patrol：扫描完工未汇报、NPC 未启动、任务卡死、构建失败、评论数逼近上限、
#         任务队列推进（队首崩溃强制放行 + 队首释放后 FIFO 放行下一棒，scripts/task-queue.sh）
#
# 依赖：cnb CLI（镜像 cnbcool/default-npc:latest 已内置）、jq
#
# 用法：
#   bash scripts/watchdog.sh await_started <repo> <issue_iid> <comment_id> [max_retry]
#   bash scripts/watchdog.sh await_started <repo> pr <pr_number> <comment_id> [max_retry]
#   bash scripts/watchdog.sh patrol
#
# 构建状态（官方）：pending / running / success / error / cancel
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

REPO="${CNB_REPO_SLUG:-${REPO:-}}"
POLL_INTERVAL="${POLL_INTERVAL:-20}"     # 状态轮询间隔（秒）
START_TIMEOUT="${START_TIMEOUT:-180}"    # 启动确认窗口（秒）= 3 分钟
LOCK_TIMEOUT="${LOCK_TIMEOUT:-1800}"     # 运行锁超时（秒）= 30 分钟（兵部/工部见 LOCK_TIMEOUT_DEV）
                                        # ⚠️ 此为任务时长上限而非检测延迟（Issue #144 口径）：实测 NPC 构建可达 45m+，
                                        # 压至 10min 会把正常长任务全误判「卡死」，故不随检测延迟类阈值一并压缩
LOCK_TIMEOUT_DEV="${LOCK_TIMEOUT_DEV:-3600}"  # 开发类角色 60 分钟
LOCK_TIMEOUT_PATROL="${LOCK_TIMEOUT_PATROL:-600}"  # 监正巡逻锁 10 分钟（接力制实测巡逻 <1 分钟）
COMMENT_WARN="${COMMENT_WARN:-80}"       # 评论数告警阈值（官方：超 100 条后 NPC 事件不再触发）
STALL_HOURS="${STALL_HOURS:-24}"         # 长期无流转阈值（小时）
SILENT_STAGE_MIN="${SILENT_STAGE_MIN:-30}" # 僵尸 stage 阈值（分钟）：running 超此时长且日志静默 → 疑似平台调度层卡死
# ── 检测延迟类阈值（Issue #144：全部压缩至 ≤10 分钟）────────────────
# 注意区分两类阈值：宽限/检测延迟类（本组，宜短）vs 运行锁超时类（任务时长上限，不宜短，
# 见上方 LOCK_TIMEOUT 注释与 docs/spec/agent/censor.md「阈值口径」节）。
UNCLAIMED_MIN="${UNCLAIMED_MIN:-10}"       # 无人认领阈值（分钟）：新增 Issue/PR 及新增评论超此时长仍无 NPC 受理
CONFLICT_GRACE_MIN="${CONFLICT_GRACE_MIN:-10}" # 冲突受理宽限（分钟）：告警后宽限一轮，有人认领即不再重复告警（亦作认领告警去重宽限）
SLACKER_PATROL_ROUNDS="${SLACKER_PATROL_ROUNDS:-2}"     # 磨洋工阈值（轮）：锁未超时但连续 N 轮（×5min）评论区零产出（2 轮=10 分钟）
SLACKER_PATROL_ROUNDS_DEV="${SLACKER_PATROL_ROUNDS_DEV:-3}" # 兵/工单独放宽（轮）：闷头写码不误伤（3 轮=15 分钟，仍远小于 60min 锁超时）
CONFLICT_BORN_FLOOR_S="${CONFLICT_BORN_FLOOR_S:-120}" # 建立即冲突直告警下限（秒）：PR 创建后至少等平台算完 mergeable 再判
MERGE_STALL_MIN="${MERGE_STALL_MIN:-30}"         # 合并停摆阈值（分钟）：open PR 已「质量门全过」超此时长仍未合并 → 只读告警
MERGE_STALL_FLOOR_S="${MERGE_STALL_FLOOR_S:-120}"   # 合并停摆瞬态下限（秒）：PR 创建/更新后至少等平台算完状态再判，防刚获批即误报
LEDGER_ISSUE="${LEDGER_ISSUE:-422}"       # 台账 Issue 号（#402 续接 → 切 #422；续接闭环，旧 #402 关闭）
CLOSE_PENDING_GRACE_MIN="${CLOSE_PENDING_GRACE_MIN:-60}"  # 收口断链复核宽限（分钟）：Issue 评论区已现收口结论（合并入 main）但仍 open、且此后无新活动，超此时长仍未关 → 只读告警提示复核关单。表注：本值是「给复核方/关单动作留的窗口」，非紧急性检测延迟——收口合并后需尚书省回填台账+手动关单，压到 ≤10 分钟会把正常收口流程全误报
MAX_RETRY="${MAX_RETRY:-2}"              # 重圈次数

log() { printf '[watchdog %s] %s\n' "$(TZ='Asia/Shanghai' date +%H:%M:%S)" "$*"; }

# ─────────────────────────────────────────────────────────────
# 列出目标（issue/pr）的评论 JSON —— 双渠道统一出口
#   list_target_comments <repo> <target_type> <target>
#   target_type ∈ {issue, pr}；issue → cnb issues，pr → cnb pulls
#   两者 verbose 返回结构一致（.data[].statuses.npc[].context.sn 实测均有）
# ─────────────────────────────────────────────────────────────
list_target_comments() {
  local repo="$1" target_type="$2" target="$3"
  if [ "$target_type" = "pr" ]; then
    cnb pulls list-pull-comments --repo "$repo" --number "$target" --verbose --page-size 100 2>/dev/null
  else
    cnb issues list-issue-comments --repo "$repo" --number "$target" --verbose --page-size 100 2>/dev/null
  fi
}

# ─────────────────────────────────────────────────────────────
# 从唤醒评论的 statuses 中提取 sn（双渠道）
# 实测：statuses.npc[].context.sn 即为构建号（本仓库 Issue #1 / PR #8 评论均已验证）
#   get_sn_from_comment <repo> <target_type> <target> <comment_id>
# ─────────────────────────────────────────────────────────────
get_sn_from_comment() {
  local repo="$1" target_type="$2" target="$3" comment_id="$4"
  list_target_comments "$repo" "$target_type" "$target" \
    | jq -r --arg cid "$comment_id" '
        .data[]?
        | select((.id // "" | tostring) == $cid)
        | .statuses.npc[]?.context.sn // empty
      ' 2>/dev/null | head -1
}

# ─────────────────────────────────────────────────────────────
# 从唤醒评论的 statuses 提取 NPC 构建状态（双渠道，降级路径）
#   背景：不可信事件（pull_request / 未开 work_mode 的评论）CNB_TOKEN 缺
#   repo-cnb-trigger:r 权限，cnb build get-build-status 无法调用。
#   评论 statuses.npc[].statuses[].state 由平台随 NPC 构建状态同步，
#   可作为 await_started 的降级状态源（success / error / cancel / running / pending）。
#   get_npc_state_from_comment <repo> <target_type> <target> <comment_id>
# ─────────────────────────────────────────────────────────────
get_npc_state_from_comment() {
  local repo="$1" target_type="$2" target="$3" comment_id="$4"
  list_target_comments "$repo" "$target_type" "$target" \
    | jq -r --arg cid "$comment_id" '
        .data[]?
        | select((.id // "" | tostring) == $cid)
        | .statuses.npc[]?.statuses[]?.state // empty
      ' 2>/dev/null | tail -1
}

# ─────────────────────────────────────────────────────────────
# 查询构建状态：pending / running / success / error / cancel / gone
#   gone = 残留失效引用：sn 引用的流水线记录已不可检索（errMsg "Failed to retrieve pipeline"），
#          平台侧数据已丢失，非真实构建失败；调用方不得据此报「构建失败」。
# ─────────────────────────────────────────────────────────────
get_build_status() {
  local repo="$1" sn="$2" resp st em gone=
  # 结构性解析：--verbose 输出完整 JSON，取 .data.status
  # 历史教训：文本模式 sed 匹配易受 CLI 输出格式影响，曾把首行 "status: 200"（HTTP 状态码）误判为构建状态
  resp="$(cnb build get-build-status --repo "$repo" --sn "$sn" --verbose 2>/dev/null || true)"
  st="$(printf '%s' "$resp" | jq -r '.data.status // empty' 2>/dev/null || true)"
  em="$(printf '%s' "$resp" | jq -r '.data.errMsg // empty' 2>/dev/null || true)"
  # 残留失效引用（Issue #62 / 监正误报根因）：sn 引用的流水线记录在平台侧已丢失/不可检索，
  # errMsg = "Failed to retrieve pipeline"，非真实构建失败——单独映射为专用状态 gone，
  # 供 check_target_buildfail 等调用方区分，避免把「记录已失效」误报为构建失败反复刷屏。
  # 注意：平台返回带句点 "Failed to retrieve pipeline."，此处用子串匹配更稳。
  # gone 判定：errMsg 命中残留失效引用即视为记录不可检索（含真实 error 场景）
  if [ "$st" = "error" ]; then
    case "$em" in
      *"Failed to retrieve pipeline"*) gone=1 ;;
    esac
  fi
  if [ -n "$gone" ]; then printf '%s' "gone"; return 0; fi
  # 白名单校验：只接受官方构建状态，其余一律视为未知（防空串/脏数据进入状态机）
  case "$st" in
    pending|running|success|error|cancel) printf '%s' "$st" ;;
    *) return 1 ;;
  esac
}

# ─────────────────────────────────────────────────────────────
# 发普通评论（不含 @，不触发 NPC）—— 写运行锁、留痕用
# 依据 @ 纪律：API 发的普通评论中禁止出现任何 @ 提及
# ─────────────────────────────────────────────────────────────
post_note() {
  local repo="$1" issue="$2" body="$3"
  # 优先 --body-file（CLI ≥1.15，免 JSON 转义）；老版本回退 --module/--tool
  if cnb issues post-issue-comment --help 2>/dev/null | grep -q -- '--body-file'; then
    local f; f="$(mktemp)"
    printf '%s' "$body" > "$f"
    cnb issues post-issue-comment --repo "$repo" --number "$issue"       --body-file "$f" >/dev/null 2>&1 || true
    rm -f "$f"
  else
    local esc="${body//\\/\\\\}"
    esc="${esc//\"/\\\"}"
    esc="${esc//$'\n'/\\n}"
    cnb --module issues --tool post-issue-comment \
      --path "{\"repo\": \"${repo}\", \"number\": ${issue}}" \
      --data "{\"body\": \"${esc}\"}" >/dev/null 2>&1 || true
  fi
}

# ─────────────────────────────────────────────────────────────
# 发唤醒评论（唯一 @ 出口，内置 work_mode: true）
# ─────────────────────────────────────────────────────────────
wake() {
  local repo="$1" issue="$2" role="$3" body="$4"
  NPC_NAME="$role" COMMENT_BODY="$body" \
    bash "${SCRIPT_DIR}/post_issue_comment.sh" "$repo" "$issue" >/dev/null 2>&1 || true
}

# ─────────────────────────────────────────────────────────────
# 时间戳转 epoch（兼容 ISO8601 Z 后缀）
# ─────────────────────────────────────────────────────────────
to_epoch() { date -u -d "$1" +%s 2>/dev/null || echo 0; }

# ─────────────────────────────────────────────────────────────
# 最后一条「XX状态: 运行中」/「XX状态: 完成」的 created_at
# ─────────────────────────────────────────────────────────────
# 角色单字前缀 → 完整锁前缀（运行锁前缀 bug 修复，T-044-A2）
#   lock_prefix <prefix>
#   背景（Issue #194 watchdog⑨ fold）：运行锁匹配串按 `${prefix}状态: ${kind}` 拼接，
#   但六部实发锁文本带「部」（「兵部状态: 运行中」），prefix 循环却用单字（吏/户/礼/兵/刑/工）
#   → 拼出「兵状态: 运行中」永远匹配不上真实「兵部状态: 运行中」→ 巡检⑧b 误判断链/磨洋工。
#   这里把六部单字前缀规范化为完整部门前缀（补「部」）；太子/中书/门下/尚书/监正/CodeBuddy
#   等全名前缀本就无「部」，原样返回。统一 lock 匹配与 tests/test_watchdog_*.sh 锁文本口径。
lock_prefix() {
  case "$1" in
    吏|户|礼|兵|刑|工) printf '%s部' "$1" ;;
    *) printf '%s' "$1" ;;
  esac
}

# 最后一条「XX状态: 运行中」/「XX状态: 完成」的 created_at（双渠道）
#   last_lock_at <repo> <target_type> <target> <prefix> <kind>
last_lock_at() {
  local repo="$1" target_type="$2" target="$3" prefix="$4" kind="$5"
  local lp
  lp="$(lock_prefix "$prefix")"
  list_target_comments "$repo" "$target_type" "$target" \
    | jq -r --arg p "${lp}状态: ${kind}" '
        [ .data[]? | select((.body // "") | contains($p)) | .created_at ] | last // empty' 2>/dev/null || true
}

# ─────────────────────────────────────────────────────────────
# 运行锁：判定某前缀是否处于「运行中且未超时」
#   规则：最后一条「运行中」晚于最后一条「完成」，且未超阈值 → 持锁
# ─────────────────────────────────────────────────────────────
lock_active() {
  local repo="$1" target_type="$2" target="$3" prefix="$4" timeout="${5:-$LOCK_TIMEOUT}"
  local run done now
  run="$(last_lock_at "$repo" "$target_type" "$target" "$prefix" "运行中")"
  [ -z "$run" ] && return 1
  done="$(last_lock_at "$repo" "$target_type" "$target" "$prefix" "完成")"
  if [ -n "$done" ] && [ "$(to_epoch "$done")" -ge "$(to_epoch "$run")" ]; then
    return 1
  fi
  now="$(date -u +%s)"
  [ $(( now - "$(to_epoch "$run")" )) -lt "$timeout" ]
}

# ─────────────────────────────────────────────────────────────
# 运行锁过期：判定某前缀的「运行中」锁已超阈值仍未「完成」（任务卡死）
#   与 lock_active 互补：lock_active 返回 0=持锁未超时；lock_expired 返回 0=持锁且已超时。
#   仅当存在运行中记录、无更新的完成记录、且距今超 timeout → 返回 0(过期)，
#   从而避免把「从未上锁/已完成释放」的空锁误判为卡死。
# ─────────────────────────────────────────────────────────────
lock_expired() {
  local repo="$1" target_type="$2" target="$3" prefix="$4" timeout="${5:-$LOCK_TIMEOUT}"
  local run done now
  run="$(last_lock_at "$repo" "$target_type" "$target" "$prefix" "运行中")"
  [ -z "$run" ] && return 1          # 从未上「运行中」锁 → 不判卡死
  done="$(last_lock_at "$repo" "$target_type" "$target" "$prefix" "完成")"
  if [ -n "$done" ] && [ "$(to_epoch "$done")" -ge "$(to_epoch "$run")" ]; then
    return 1                          # 已完成释放（完成晚于最近运行中）→ 不判卡死
  fi
  now="$(date -u +%s)"
  [ $(( now - "$(to_epoch "$run")" )) -ge "$timeout" ]   # 运行中距今 ≥ 阈值 → 卡死
}

# ─────────────────────────────────────────────────────────────
# C1：启动确认 + 3 分钟重圈（禁止「发了就走」）—— PR/Issue 双渠道
#   用法：
#     await_started <repo> <issue_iid> <comment_id> [max_retry]   # legacy，视为 issue
#     await_started <repo> issue <iid> <comment_id> [max_retry]    # 显式 issue
#     await_started <repo> pr <pr_number> <comment_id> [max_retry] # PR 渠道
#   双渠道共用 get_sn_from_comment 回查评论 statuses 取 sn，
#   修复 PR 场景（post-pull-comment 转派）误报「未启动」并空转重圈的问题。
#   渠道自动纠正（PR #58 事故）：legacy 形式未显式指定渠道时，若本流水线运行于
#   PR 环境（CNB_PULL_REQUEST_IID 已设）且 target 与其一致，自动改走 pr 渠道，
#   避免把 PR 号当 issue IID 查不到 sn 而误报「未启动」。
#   渠道解析抽出为 resolve_target_type（可独立单测）。
# ─────────────────────────────────────────────────────────────
# 渠道解析（单测入口）：resolve_target_type <arg2> <target>
#   1. arg2 为 issue/pr 字面量 → 显式渠道，原样返回
#   2. legacy（无字面量）：运行于 PR 流水线（CNB_PULL_REQUEST_IID 已设）且 target
#      与其一致 → 返回 pr（自动纠正，PR #58 事故：评论挂 pull_request 上，
#      走 issue 渠道永远查不到 sn，误报「未启动」空转重圈）
#   3. 其余 → issue
resolve_target_type() {
  local arg2="$1" target="$2"
  if [ "$arg2" = "issue" ] || [ "$arg2" = "pr" ]; then
    printf '%s' "$arg2"; return
  fi
  if [ -n "${CNB_PULL_REQUEST_IID:-}" ] && [ "$target" = "$CNB_PULL_REQUEST_IID" ]; then
    printf 'pr'; return
  fi
  printf 'issue'
}

await_started() {
  local repo="$1" target_type target comment_id max_retry auto_type
  # 显式目标类型：第二个位置参数为 issue/pr 字面量；否则兼容 legacy（第二个即 issue IID）
  if [ "$2" = "issue" ] || [ "$2" = "pr" ]; then
    target_type="$2"; target="$3"; comment_id="$4"; max_retry="${5:-$MAX_RETRY}"
  else
    target_type="issue"; target="$2"; comment_id="$3"; max_retry="${4:-$MAX_RETRY}"
    # legacy 自动纠正：PR 流水线内把 PR 号当 issue IID 传入 → 改走 pr 渠道
    auto_type="$(resolve_target_type "$2" "$target")"
    if [ "$auto_type" = "pr" ]; then
      log "⚠️ legacy 调用未显式指定渠道，检测到运行于 PR #$CNB_PULL_REQUEST_IID 流水线，自动改走 pr 渠道"
      target_type="pr"
    fi
  fi
  : "${repo:?repo is required}" "${target:?target is required}" "${comment_id:?comment_id is required}"
  local attempt=0 sn="" status="" waited=0

  while [ "$attempt" -le "$max_retry" ]; do
    waited=0
    log "第 $((attempt + 1)) 轮：等待 NPC 启动（窗口 ${START_TIMEOUT}s，repo=$repo $target_type=#$target）"

    while [ "$waited" -lt "$START_TIMEOUT" ]; do
      sn="$(get_sn_from_comment "$repo" "$target_type" "$target" "$comment_id" || true)"
      if [ -n "$sn" ]; then
        status="$(get_build_status "$repo" "$sn" || true)"
        # 降级：build API 在不可信环境（缺 repo-cnb-trigger:r）不可用时，
        # 用评论 statuses 中 NPC 构建的 state 作为状态源，避免 await_started 空转超时
        if [ -z "$status" ]; then
          status="$(get_npc_state_from_comment "$repo" "$target_type" "$target" "$comment_id" || true)"
        fi
        log "sn=$sn status=${status:-unknown}"
        case "$status" in
          pending|running|start|success)
            log "✅ NPC 已启动"
            echo "$sn" > "${CNB_WORKSPACE:-/tmp}/.watchdog_sn" 2>/dev/null || true
            echo "$sn"
            return 0 ;;
          error)
            log "❌ 构建失败 sn=$sn，需拉日志定位"
            echo "$sn"
            return 2 ;;
          cancel)
            log "⚠️ 构建被取消，重新唤醒"
            break ;;
        esac
      fi
      sleep "$POLL_INTERVAL"
      waited=$((waited + POLL_INTERVAL))
    done

    if [ "$attempt" -eq "$max_retry" ]; then
      log "❌ 重圈 ${max_retry} 次仍未启动，需人工介入"
      return 1
    fi

    attempt=$((attempt + 1))
    log "⚠️ ${START_TIMEOUT}s 内未启动，执行第 ${attempt} 次重圈"
    # 重圈按目标渠道路由（issue → 裸 IID；pr → 显式 pr 关键字），保持唤醒落在原渠道
    if [ "$target_type" = "pr" ]; then
      NPC_NAME="${NPC_NAME:-}" \
        COMMENT_BODY="（监工重圈 ${attempt}）请继续执行本轮任务。" \
        bash "${SCRIPT_DIR}/post_issue_comment.sh" "$repo" pr "$target" >/dev/null 2>&1 || true
    else
      NPC_NAME="${NPC_NAME:-}" \
        COMMENT_BODY="（监工重圈 ${attempt}）请继续执行本轮任务。" \
        bash "${SCRIPT_DIR}/post_issue_comment.sh" "$repo" "$target" >/dev/null 2>&1 || true
    fi
  done
}

# ─────────────────────────────────────────────────────────────
# ⑥ helper：筛出「work_mode=false 的 @ 唤醒」评论（根因见 patrol ⑥ 注释）
#   输入 stdin：cnb pulls list-pull-comments --repo R --number N --verbose 的原始 JSON
#   输出 stdout：命中的首条 {id, author}；无命中输出空
#   独立成函数以便单测覆盖筛选逻辑（正则转义集中于此，勿拆散）
# ─────────────────────────────────────────────────────────────
filter_bad_wake() {
  jq -c '[ .data[]?
      | select((.body // "") | test("^@\\S+\\("))
      | select([ (.statuses.npc[]? | select((.context["npc.work_mode"] // "false") != "true")) ] | length > 0)
      | {id, author: .author.username} ] | first // empty' 2>/dev/null || true
}

# ─────────────────────────────────────────────────────────────
# 检查单目标运行锁卡死（双渠道，issue/pr 通用）
#   check_target_lock <repo> <target_type> <target>
#   规则同 lock_active：吏/户/礼/刑用常规阈值；兵/工与 CodeBuddy 用开发宽阈值。
#   命中任一角色锁超时 → stdout 输出该角色的单行告警；无命中输出空。
# ─────────────────────────────────────────────────────────────
check_target_lock() {
  local repo="$1" tt="$2" tg="$3" out="" prefix label
  for prefix in 吏 户 礼 刑; do
    if lock_expired "$repo" "$tt" "$tg" "$prefix" "$LOCK_TIMEOUT"; then
      out="${out}${prefix}部执行锁超时（>${LOCK_TIMEOUT}s）\n"
    fi
  done
  # 兵/工 + CodeBuddy 用开发宽阈值：兜底角色常处理复杂任务（如跨组织多 NPC 编排）
  for prefix in 兵 工 CodeBuddy; do
    if lock_expired "$repo" "$tt" "$tg" "$prefix" "$LOCK_TIMEOUT_DEV"; then
      [ "$prefix" = "CodeBuddy" ] && label="CodeBuddy" || label="${prefix}部"
      out="${out}${label}执行锁超时（>${LOCK_TIMEOUT_DEV}s）\n"
    fi
  done
  printf '%s' "$out"
}

# ─────────────────────────────────────────────────────────────
# 解析失败构建的 failStages 明细（哪个流水线 / 哪个 stage 失败）
#   buildfail_failstages_detail <info_json>
#   输入：cnb build get-build-status --verbose 的完整响应 JSON（data.status=error）
#   输出：stdout 一段「流水线「X」stage 「Y」出错」明细；无失败 stage / 数据不可解析时输出空。
#   （对接 T-068 验收 1：告警正文须含失败 stage 名，供人工/CodeBuddy 直拉对应 job 日志定位根因。）
# ─────────────────────────────────────────────────────────────
buildfail_failstages_detail() {
  local info="$1"
  [ -n "$info" ] || return 1
  printf '%s' "$info" | jq -r '
    [ .data.pipelinesStatus // {}
      | to_entries[]
      | .value as $p
      | select($p.status == "error")
      | .key as $pid
      | ($p.name // $pid) as $pname
      | [ $p.stages[]? | select(.status == "error") | (.name // .id // "?") ] as $fs
      | if ($fs | length) > 0
        then ($fs | map("「\(.)」") | join("、")) as $fsl
             | "流水线「\($pname)」stage \($fsl) 出错"
        else empty end
    ] | join("；")' 2>/dev/null || true
}

# ─────────────────────────────────────────────────────────────
# 检查单目标最近唤醒构建是否失败（双渠道，issue/pr 通用）
#   check_target_buildfail <repo> <target_type> <target>
#   命中最近 sn 构建 error → stdout 输出该目标单行告警并返回 0；否则输出空并返回 1。
#   T-068 增强：error 时追加解析 data.pipelinesStatus 失败流水线 / 失败 stage 名入告警正文，
#     使巡检项⑤从「二值 error」升级为「failStages 明细」，告警可直接定位失败 job。
# ─────────────────────────────────────────────────────────────
check_target_buildfail() {
  local repo="$1" tt="$2" tg="$3" sn st info detail
  sn="$(list_target_comments "$repo" "$tt" "$tg" \
        | jq -r '[ .data[]? | .statuses.npc[]?.context.sn // empty ] | last // empty' 2>/dev/null || true)"
  if [ -n "$sn" ]; then
    st="$(get_build_status "$repo" "$sn" || true)"
    # 仅真实 error 判为失败；gone（残留失效引用，记录已不可检索）由 get_build_status 单独映射，
    # 不等于 error，故此处不会误报——规避 Issue #62 监正反复告警的假阳性。
    if [ "$st" = "error" ]; then
      # T-068：error 时再取一次完整 verbose 响应，解析 failStages 明细（失败 pipeline + stage 名）。
      #   get_build_status 已单独映射 gone，此处必为真实 error；取不到明细则回退通用文案（不阻断告警）。
      info="$(cnb build get-build-status --repo "$repo" --sn "$sn" --verbose 2>/dev/null || true)"
      detail="$(buildfail_failstages_detail "$info" || true)"
      if [ -n "$detail" ]; then
        printf '%s 最近构建 %s 失败：%s' "$tg" "$sn" "$detail"
      else
        printf '%s 最近构建 %s 失败' "$tg" "$sn"
      fi
      return 0
    fi
  fi
  return 1
}

# ─────────────────────────────────────────────────────────────
# 僵尸 stage 检测 helper：计算日志最后一条时间戳的静默秒数
#   silent_seconds <log_file>
#   输出：静默秒数；无日志/无时间戳输出空并返回 1
# ─────────────────────────────────────────────────────────────
silent_seconds() {
  local f="$1" last_ts last_ep
  [ -s "$f" ] || return 1
  # 日志行内嵌时间戳（形如 2026-09-04 19:45:54），取最后一条
  last_ts="$(grep -oE '[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}' "$f" | tail -1)"
  [ -z "$last_ts" ] && return 1
  last_ep="$(to_epoch "$last_ts")"
  [ "$last_ep" -le 0 ] && return 1
  echo $(( $(date -u +%s) - last_ep ))
}

# ─────────────────────────────────────────────────────────────
# 僵尸 stage 检测：stage 已 running 超阈值但日志静默 → 平台调度层疑似卡死
#   check_target_silent_stage <repo> <target_type> <target>
#   背景：平台 bug —— stage 标记 start 后 Job 未实际拉起，timeout 与无输出超时
#         均从 Job 执行起算，覆盖不到该区间（事故：sn cnb-f2o-1k1m3qerr 静默 70+ 分钟）。
#   证据链：stage duration（running 时长）+ get-build-stage 日志最后时间戳。
#   命中 → stdout 输出单行告警并返回 0；否则输出空返回 1；日志不可得时不误报。
# ─────────────────────────────────────────────────────────────
check_target_silent_stage() {
  local repo="$1" tt="$2" tg="$3" sn info tmp stage_rows line out=""
  sn="$(list_target_comments "$repo" "$tt" "$tg" \
        | jq -r '[ .data[]? | .statuses.npc[]?.context.sn // empty ] | last // empty' 2>/dev/null || true)"
  [ -z "$sn" ] && return 1
  # 仅当构建整体仍在 running 时才可能存在僵尸 stage
  [ "$(get_build_status "$repo" "$sn" || true)" = "running" ] || return 1
  info="$(cnb build get-build-status --repo "$repo" --sn "$sn" --verbose 2>/dev/null || true)"
  # 仅探测业务 stage（跳过 prepare/beforeEnd/end/debugDetection 等系统 stage）
  stage_rows="$(printf '%s' "$info" \
    | jq -c '.data.pipelinesStatus // {}
             | to_entries[]
             | .key as $pid | (.value.stages // [])[]
             | select(.status == "running")
             | select(.id != "prepare" and .id != "beforeEnd" and .id != "end" and .id != "debugDetection")
             | {pid: $pid, id, name, duration: (.duration // 0)}' 2>/dev/null || true)"
  [ -z "$stage_rows" ] && return 1
  tmp="$(mktemp)"
  local pid sid sname dur_s silent
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    pid="$(printf '%s' "$line" | jq -r '.pid')"
    sid="$(printf '%s' "$line" | jq -r '.id')"
    sname="$(printf '%s' "$line" | jq -r '.name')"
    dur_s=$(( $(printf '%s' "$line" | jq -r '.duration') / 1000 ))
    # running 时长未超阈值 → 不拉日志（省调用）
    [ "$dur_s" -ge $(( SILENT_STAGE_MIN * 60 )) ] || continue
    : > "$tmp"
    cnb build get-build-stage --repo "$repo" --sn "$sn" \
      --pipelineId "$pid" --stageId "$sid" --verbose 2>/dev/null \
      | jq -r '.data.content[]? // empty' > "$tmp" 2>/dev/null || true
    silent="$(silent_seconds "$tmp" || true)"
    if [ -n "$silent" ] && [ "$silent" -ge $(( SILENT_STAGE_MIN * 60 )) ]; then
      out="${out}构建 ${sn} stage「${sname}」已 running $((dur_s / 60)) 分钟但日志静默 $((silent / 60)) 分钟，疑似平台调度层卡死（timeout 机制覆盖不到该区间）。处置建议：stop 后重触发，并向平台提工单（附 sn）。"
    fi
    # 日志不可得（silent 为空）→ 无证据不误报，静默跳过
  done <<< "$stage_rows"
  rm -f "$tmp"
  if [ -n "$out" ]; then printf '%s' "$out"; return 0; fi
  return 1
}

# ─────────────────────────────────────────────────────────────
# 开发类角色产出扩展（Issue #188）：兵/工真实产出常落 git 分支/PR/commit，
#   不在 Issue 评论区留痕——评论区零产出 ≠ 磨洋工。产出维度补上 git/PR/commit：
#   仓库 open PR 中标题或正文引用本 Issue（含 AGENTS.md §11.1 `Ref: #<issue>` 约定），
#   且该 PR 源分支 head commit（commit.committer.date）或 PR updated_at 晚于锁开始
#   → 锁期间有代码/commit/PR 推进，不算磨洋工（返回 0）。
#   与巡检项 3 不撞车：本函数只在「锁未超时 + 评论区零产出 + 达到放宽轮数」后调用，
#   只扩展「产出」定义，不改锁超时/轮数阈值口径。
#   布尔函数，仅返回码有意义（0=有产出，不打印）；<repo> <issue> <run_at(锁开始)>
# ─────────────────────────────────────────────────────────────
dev_git_output_since_lock() {
  local repo="$1" issue="$2" run="$3"
  local rows head_ref head_ts pr_upd bn
  # 命中引用本 Issue 的 open PR：输出 "head.ref\tupdated_at" 逐行
  rows="$(cnb pulls list-pulls --repo "$repo" --state open --verbose --page-size 100 2>/dev/null \
    | jq -r --arg ref "#${issue}" '.data[]?
        | select(((.body // "") | contains($ref)) or ((.title // "") | contains($ref)))
        | [.head.ref // "", (.updated_at // "")] | @tsv' 2>/dev/null || true)"
  [ -z "$rows" ] && return 1
  # 用 here-string 而非管道，避免 while 跑在子 shell 导致 return 不生效
  while IFS=$'\t' read -r head_ref pr_upd; do
    [ -z "$head_ref" ] && continue
    # PR 更新晚于锁 → PR 推进（建立/更新也算活动）
    if [ -n "$pr_upd" ] && [ "$(to_epoch "$pr_upd")" -ge "$(to_epoch "$run")" ]; then
      return 0
    fi
    # head 分支最近 commit 晚于锁 → 有 commit 产出
    bn="${head_ref##refs/heads/}"
    [ -z "$bn" ] && continue
    head_ts="$(cnb git get-commit --repo "$repo" --ref "$bn" --verbose 2>/dev/null \
      | jq -r '.data.commit.committer.date // .data.commit.author.date // empty' 2>/dev/null || true)"
    if [ -n "$head_ts" ] && [ "$(to_epoch "$head_ts")" -ge "$(to_epoch "$run")" ]; then
      return 0
    fi
  done <<< "$rows"
  return 1
}
# ─────────────────────────────────────────────────────────────
# 磨洋工检测：锁未超时但持锁起 N 轮巡检周期内评论区零产出
#   check_target_slack <repo> <target_type> <target> [rounds]
#   产出 = 该 Issue/PR 上「运行中」锁之后的任意一条新评论（含回奏/封驳/交接，
#   仅排除锁文本自身：「状态: 运行中」「状态: 完成」）。
#   去重：复用 already_alerted（现场留「监正认领告警: 磨洋工#角色」标记），
#         同一 Issue 同一角色 CONFLICT_GRACE_MIN 宽限内只告警一次（默认 10 分钟）。
#   阈值（Issue #144 检测延迟压缩）：常规角色默认 2 轮（10 分钟），兵/工单独放宽至 3 轮（15 分钟），
#         防「闷头写码不吱声」误伤；rounds*5min 均小于对应锁超时，
#         不会与巡检项 3「任务卡死」撞车（告警文本标注 N 轮=巡检次数，非静默分钟数）。
# ─────────────────────────────────────────────────────────────
check_target_slack() {
  local repo="$1" tt="$2" tg="$3" rounds="${4:-}"
  local prefix run_at quiet_s need_s last_active
  for prefix in 太子 中书 门下 尚书 吏 户 礼 兵 刑 工 CodeBuddy; do
    run_at="$(last_lock_at "$repo" "$tt" "$tg" "$prefix" "运行中")"
    [ -z "$run_at" ] && continue
    # 已有「完成」锁在其后 → 该轮已收尾，不判
    local done_at
    done_at="$(last_lock_at "$repo" "$tt" "$tg" "$prefix" "完成")"
    if [ -n "$done_at" ] && [ "$(to_epoch "$done_at")" -ge "$(to_epoch "$run_at")" ]; then
      continue
    fi
    # 双证据之「锁未超时」：超时即巡检项 3（任务卡死）管辖，磨洋工不重复告警
    # 兵/工单独放宽：阈值与锁超时同取 _DEV 档
    local lto="$LOCK_TIMEOUT" rounds_eff="${rounds:-$SLACKER_PATROL_ROUNDS}"
    case "$prefix" in
      兵|工) lto="$LOCK_TIMEOUT_DEV"; rounds_eff="${rounds:-$SLACKER_PATROL_ROUNDS_DEV}" ;;
    esac
    quiet_s=$(( $(date -u +%s) - $(to_epoch "$run_at") ))
    need_s=$(( rounds_eff * 300 ))
    [ "$quiet_s" -lt "$need_s" ] && continue
    [ "$quiet_s" -ge "$lto" ] && continue
    # 有产出（锁之后的非锁评论）→ 不算磨洋工
    last_active="$(list_target_comments "$repo" "$tt" "$tg" \
      | jq -r --arg run "$run_at" '[ .data[]?
          | select((.created_at // "") > $run)
          | select((.body // "") | (contains("状态: 运行中") or contains("状态: 完成")) | not)
          | .created_at ] | last // empty' 2>/dev/null || true)"
    [ -n "$last_active" ] && continue
    # 开发类角色（兵/工）产出扩展（Issue #188）：评论区零产出但 git 分支/commit/PR
    # 有推进（引用本 Issue 的 open PR 更新/head commit 晚于锁）→ 不算磨洋工
    # （仅 issue 渠道，PR 渠道自身即产出载体；常规角色逻辑保持不变）
    if [ "$tt" = "issue" ]; then
      case "$prefix" in
        兵|工)
          if dev_git_output_since_lock "$repo" "$tg" "$run_at"; then continue; fi ;;
      esac
    fi
    # 30 分钟去重宽限
    if already_alerted "$repo" "$tg" "磨洋工#${prefix}" 1800; then continue; fi
    printf '%s持锁未超时但连续 %s 轮巡检（%s 分钟）评论区零产出，疑似磨洋工' "$prefix" "$rounds_eff" "$(( need_s / 60 ))"
    return 0
  done
  return 1
}

# ─────────────────────────────────────────────────────────────
# 无人认领告警去重：同一 Issue 同一事由在 grace 秒内只告警一次
#   判据：该 Issue 最近一条「监正认领告警」评论（author=OCI，body 含事由标记）的
#         created_at 距今 < grace → 视为已告警且在宽限期内，跳过
#   already_alerted <repo> <issue> <marker> [grace_seconds]
# ─────────────────────────────────────────────────────────────
already_alerted() {
  local repo="$1" issue="$2" marker="$3" grace="${4:-$((CONFLICT_GRACE_MIN * 60))}"
  local at
  at="$(cnb issues list-issue-comments --repo "$repo" --number "$issue" --verbose --page-size 100 2>/dev/null \
    | jq -r --arg m "$marker" '[ .data[]? | select(.author.username == "OCI")
        | select((.body // "") | contains("监正认领告警"))
        | select((.body // "") | contains($m)) | .created_at ] | last // empty' 2>/dev/null || true)"
  [ -z "$at" ] && return 1
  [ $(( $(date -u +%s) - $(to_epoch "$at") )) -lt "$grace" ]
}

# ─────────────────────────────────────────────────────────────
# 巡检项 14：合并停摆（Anti-Stall 只读告警 · 移植 i.o/x PR #55 折中形态 · Issue #333）
#   背景：质量门全过（刑部【判词】过 + 门下省【批答】准）≠ 会被合并。本仓实证 PR #335
#     两关齐备后仍由皇上手动合并——缺「谁去补最后一跳 merge」的兜底。i.o/x 原形态是
#     「合并权持有者自轮询自 merge」，与本仓三权分立 + 红线 2 冲突，故只取「轮询发现」：
#     **监正只读告警并指名合并权持有者，自身绝不执行 merge**（本函数只判不告警，不合并）。
#   判据（三条件全中才告警）：
#     a) 该 PR 评论流中同时存在「【判词】过」（排除「不过」）与「【批答】准」；
#     b) 最近一条质量门通过评论距今 ≥ MERGE_STALL_MIN（默认 30 分钟）；
#     c) 出准之后 MERGE_STALL_MIN 窗口内**无收口动作**（@ 唤醒 / 运行锁 / NPC 已拉起）
#        ——有动作即在流转，本轮不报。
#   瞬态下限：PR 刚更新完（< MERGE_STALL_FLOOR_S）等平台算完状态再判，防刚获批即误报。
#   单测：scripts/tests/test_watchdog_merge_stall.sh（纯 jq + 时间判定，mock 无触网）
# ─────────────────────────────────────────────────────────────

# 质量门是否已全过 → stdout 输出最近一条（判词过/批答准）评论的 created_at；未全过输出空
#   pr_gate_passed_at <pr_comments_json>
pr_gate_passed_at() {
  printf '%s' "$1" | jq -r '
    [ .data[]? | select((.body // "") | test("【判词】[[:space:]]*过"))
                | select((.body // "") | test("【判词】[[:space:]]*不过") | not) ] as $j
    | [ .data[]? | select((.body // "") | test("【批答】[[:space:]]*准")) ] as $m
    | if (($j | length) > 0) and (($m | length) > 0)
      then ((($j + $m) | map(.created_at) | max) // "")
      else "" end' 2>/dev/null || true
}

# 出准之后窗口内是否已有收口动作（@ 唤醒 / 运行锁 / NPC 已拉起）→ 0=有（在流转）
#   pr_has_merge_action <pr_comments_json> <gate_at_iso> <window_seconds>
pr_has_merge_action() {
  printf '%s' "$1" | jq -e --arg gate "$2" --argjson win "$3" --argjson now "$(date -u +%s)" \
    '[ .data[]?
       | select((.created_at // "") > $gate)
       | select(
           ((.body // "") | test("^@\\S+\\("))
           or ((.body // "") | contains("状态: 运行中"))
           or (.statuses.npc != null and (.statuses.npc | length) > 0)
         )
       | select((($now - (.created_at | sub("\\.\\d+Z$";"Z") | fromdateiso8601? // 0))) < $win)
     ] | length > 0' >/dev/null 2>&1
}

# 是否应发「合并停摆」只读告警 → 0=应告警；1=不告警
#   check_merge_stall <repo> <pr_number> <pr_comments_json> <pr_updated_at>
check_merge_stall() {
  local repo="$1" pr="$2" cjson="$3" pupdated="$4"
  local gate_at need_s age_s upd_age_s
  need_s=$(( MERGE_STALL_MIN * 60 ))
  gate_at="$(pr_gate_passed_at "$cjson")"
  [ -z "$gate_at" ] && return 1                       # 质量门未全过 → 不属停摆
  age_s=$(( $(date -u +%s) - $(to_epoch "$gate_at") ))
  [ "$age_s" -lt "$need_s" ] && return 1              # 未过阈值 → 正常等待窗口
  if [ -n "$pupdated" ]; then
    upd_age_s=$(( $(date -u +%s) - $(to_epoch "$pupdated") ))
    [ "$upd_age_s" -lt "$MERGE_STALL_FLOOR_S" ] && return 1   # PR 刚动过，等平台算完状态
  fi
  # c) 出准后窗口内已有收口动作 → 正在流转，本轮不报
  if pr_has_merge_action "$cjson" "$gate_at" "$need_s"; then return 1; fi
  return 0
}

# ⑭ 合并停摆处置（patrol 调用入口，可单测：wake/post_note 均可 mock）
#   handle_merge_stall <repo> <pr> <mergeable_state> <pr_row_json> <ledger>
#   返回 0=本轮已发出告警（调用方据此累加计数）；1=未告警
#   ⚠️ 监正**绝不自行 merge**（红线 2：合并权不在监正）；本函数只告警与指名，不代庖。
#   仅对 mergeable 的 open PR 生效（conflict 归巡检项 ⑨/11，不重复告警）。
handle_merge_stall() {
  local repo="$1" pr="$2" pmerge="$3" prow="$4" ledger="$5"
  [ "$pmerge" = "mergeable" ] || return 1
  local pcjson
  pcjson="$(cnb pulls list-pull-comments --repo "$repo" --number "$pr" --verbose --page-size 100 2>/dev/null || true)"
  [ -n "$pcjson" ] || return 1
  if ! check_merge_stall "$repo" "$pr" "$pcjson" "$(printf '%s' "$prow" | jq -r '.updated // ""')"; then
    return 1
  fi
  if already_alerted "$repo" "$ledger" "PR#${pr}合并停摆"; then
    return 1
  fi
  log "⚠️ PR #$pr 质量门已全过（判词过 + 批答准）超 ${MERGE_STALL_MIN} 分钟仍未合并"
  post_note "$repo" "$ledger" "监正认领告警: PR#${pr}合并停摆"
  wake "$repo" "$ledger" "尚书省" \
    "PR #$pr 质量门已全过（刑部【判词】过 + 门下省【批答】准）超 ${MERGE_STALL_MIN} 分钟仍未合并，疑似合并停摆（Anti-Stall）。请具合并权者（尚书省收口 / CodeBuddy 依 Issue #127 授权自主合并）核对后执行合并。（本条为只读告警，监正不执行 merge）"
  return 0
}

# ─────────────────────────────────────────────────────────────
# 巡检项 15：收口断链复核（Close-Pending 只读告警 · 尚书省 B 方案 · Issue #338）
#   背景：已收口（产出合并入 main）但 Issue 仍 open 且无后续流转 → 疑似「收口断链」
#     （产出落地、漏关单 + 漏同步登记）。平台无「反查某 Issue 关联 PR 全部 merged」的
#     body 级聚合能力（list-pulls 全量 body 为空、仅 get-pull 逐条可得），故不自造启发式
#     body 反查；改为从本仓**自维护收口信号**（评论区已出现「合并入 main / 已合入 main /
#     合并至 main」类完成式收口结论登记，收口合并是尚书省收口回奏的权威固定表述）聚合
#     少量候选，再以「收口结论后是否仍有无后续新活动」过滤在途/锚点，避免误报。
#   判据（全中才落只读告警）：
#     a) 该 open Issue 评论区出现收口结论登记（含「合并入 main/已合入 main/合并至 main」，
#        排除「不合并/暂不合并」否定式），取其最近一条时间 cp_at；
#     b) cp_at 之后评论流**无任何更新实质活动**（非 OCI、非「监正状态:」行）——若收口后仍
#        有新回奏/运行锁/新评论，说明在途或锚点（如工作流母 Issue 持续被新子任务占用），
#        非遗忘关单 → 不报（天然与巡检项 ③卡死/⑬队列/⑨⑬ 判重隔离、亦排除皇上在途锚点）；
#     c) cp_at 距今 ≥ CLOSE_PENDING_GRACE_MIN（默认 60 分钟）仍未关闭——给复核方关单留窗；
#     d) 挂载点（标签含 任务队列/台账）由调用方排除，永不报。
#   单测：scripts/tests/test_watchdog_close_pending.sh（纯 jq 时间判定 + 去重 mock，无触网）
# ⚠️ 只读告警，监正绝不自行关单（红线 2：关单权在派发方/尚书省收口）——只告警与指名。

# stdout：输出该 Issue 最近收口结论登记时间（cp_at）；若收口结论之后仍有更新的实质
#   评论（在途/锚点/继续推进）或无收口结论，则输出空。纯函数，从 **stdin** 读评论 JSON
#   （Issue 评论流可能很大，避免走命令行参数导致 "Argument list too long"），
#   WATCHDOG_LIB_ONLY=1 下 echo "<json>" | close_pending_signal 即可单测。
close_pending_signal() {
  jq -r '
    [ .data[]? | select(.author.username != "OCI")
        | select((.body // "") | test("^监正状态:") | not) ] as $all
    | [ $all[]? | select((.body // "") | test("合并入 main|已合入 main|合并至 main"))
        | select((.body // "") | test("不合并|暂不合并") | not) ] as $cp
    | if (($cp | length) == 0) then ""
      else ((($cp | map(.created_at) | max)) as $cp_at
        | if ([ $all[]? | select((.created_at // "") > $cp_at) ] | length) > 0
          then "" else $cp_at end)
      end' 2>/dev/null || true
}

# 巡检 15 决策判定：应收口复核告警则返回 0，否则返回 1（挂载点/无信号/未到宽限均不报）
#   入参：issue 号 / labels / close_pending_signal 输出 cp_at（可为空）
#   纯决策，无触网——单测直测（test_watchdog_close_pending.sh）
check_close_pending() {
  local num="$1" labels="$2" cp_at="$3" cp_age
  case "$labels" in *任务队列*|*台账*) return 1 ;; esac   # 挂载点永不关
  [ -n "$cp_at" ] || return 1                             # 无收口结论（皇上保留投稿等）不报
  cp_age=$(( $(date -u +%s) - $(to_epoch "$cp_at") ))
  [ "$cp_age" -ge $(( CLOSE_PENDING_GRACE_MIN * 60 )) ] || return 1   # 未超宽限，给复核方留窗
  return 0
}

# ─────────────────────────────────────────────────────────────
# ⑧b NPC 最新回奏是否「缺 @ 下一棒」（疑似接力断链）
#   判定核心（WATCHDOG_LIB_ONLY=1 下可独立单测，依赖 cnb / lock_active 均可 mock）：
#     ① 取最新非 OCI、非「监正状态:」、非「任务队列:」协议行评论（T-066：队列协议行系机械占位/释放操作，非回奏，不参与 ⑧b 接力断链判定）；
#     ② 判别作者是否 CodeBuddy / xgzwlkj/npcteam(*)（NPC 身份，走 ⑧b）；人工走 patrol ⑧a 原分支；
#     ③ 该评论超 UNCLAIMED_MIN 无任何后续活动；
#     ④ 任一角色运行锁不活跃（有锁即视为流转中，不算断链）；
#     ⑤ 评论正文不含 @ 唤醒（缺转发接力）；但命中以下任一合法出口则不算断链：
#        a) 已 @ NPC 转发下一棒；b) 已 @ 真人（非团队 NPC）呈报/交棒皇上；
#        c) 太子终态交棒皇上（正文命中「请皇上定夺/呈皇上」类收尾语且非需下游执行的转派指令）。
#   全部命中且无合法出口 → 疑似「回奏忘 @ 下一棒」接力断链 → 返回 0（应告警太子复核）；否则返回 1。
#   误报校准背景（Issue #69）：太子向真人皇上 @x.g.z 的【呈报】不是回奏给 NPC 的接力，
#     正文仅 @ 真人、不含 @NPC。此前被 ⑧b 误判为「回奏缺 @ 下一棒」断链。
#     故 ⑤ 同时识别 a(@NPC 转发接力) 与 b(@真人呈报交棒) 两种合法出口，均不算断链；
#     c 出口（T-052）为 #162/T-040「太子结论性回奏非断链」文档口径的脚本级机械子集实现（见函数内注释）。
#     check_npc_reply_no_at <repo> <issue_number>
# ─────────────────────────────────────────────────────────────
check_npc_reply_no_at() {
  local repo="$1" num="$2"
  local last_c author at lp
  last_c="$(cnb issues list-issue-comments --repo "$repo" --number "$num" --verbose --page-size 100 2>/dev/null \
    | jq -c '.data[]? | select(.author.username != "OCI") | select((.body // "") | test("^监正状态:") | not) | select((.body // "") | test("^任务队列:") | not)
        | {author: .author.username, at: (.created_at // ""), body: (.body // "")}' 2>/dev/null | tail -1 || true)"
  [ -n "$last_c" ] || return 1          # 无真实评论 → 不命中 ⑧b
  author="$(echo "$last_c" | jq -r '.author // ""')"
  case "$author" in
    CodeBuddy|npc/CodeBuddy\(*|xgzwlkj/npcteam\(* ) ;;   # NPC 身份（含裸 CodeBuddy / npc/CodeBuddy(*) / xgzwlkj/npcteam(*)）
    *) return 1 ;;                       # 人工 → 走 patrol ⑧a 原分支，不命中 ⑧b
  esac
  # 超时判定：超过 UNCLAIMED_MIN 无后续活动才告警
  at="$(echo "$last_c" | jq -r '.at // ""')"
  [ -n "$at" ] || return 1
  [ $(( $(date -u +%s) - $(to_epoch "$at") )) -ge $(( UNCLAIMED_MIN * 60 )) ] || return 1
  # 运行锁判定：任一角色持锁即视为流转中，不算断链
  for lp in 太子 中书 门下 尚书 吏 户 礼 兵 刑 工 CodeBuddy 监正; do
    if lock_active "$repo" issue "$num" "$lp" "$LOCK_TIMEOUT_DEV"; then return 1; fi
  done
  # 正文 @ 判定（两种合法出口，命中任一种都不算断链）：
  #   a) NPC 最新评论已 @ 转发下一棒（@xgzwlkj/npcteam(...) / @CodeBuddy）→ 正常接力；
  #   b) 已 @ 真人用户（非团队 NPC 身份，如 @x.g.z(小桂子)）→ 呈报/交棒给皇上或人工决策，
  #      无须 NPC 接力（Issue #69 校准：回奏皇上 ≠ 回奏 NPC，不可误报断链）。
  local body mentions npc
  body="$(echo "$last_c" | jq -r '.body // ""')"
  if printf '%s' "$body" | grep -qE '@xgzwlkj/npcteam|@CodeBuddy'; then
    return 1                            # a) @NPC 转发接力 → 不算断链
  fi
  # b) 提取 @<username>( 形式的提及；命中非团队 NPC 的真人 @ → 已交棒给人类 → 不算断链
  mentions="$(printf '%s' "$body" | grep -oE '@[^(@[:space:]]+\(' || true)"
  npc="$(printf '%s\n' "$mentions" | grep -vE '^@xgzwlkj/npcteam\($|^@CodeBuddy\($' || true)"
  if [ -n "$npc" ]; then
    return 1
  fi
  # c) 新增【终态交棒皇上】出口（T-052-A · 脚本级实现）——判定口径（供门下省复审）：
  #    本出口是 CASEBOOK #162 / censor.md「太子结论性回奏非断链」（T-040 仅文档口径）
  #    的**可机械判定子集实现**，二者互补不互斥：文档口径保留为总口径（复核方据语义消解），
  #    本 c 出口只兜住其中**可被收尾语正则精确命中**的太子终态交棒皇上场景。
  #    - **作者角色范围：仅限太子**（体系唯一面向皇上的决策出口，终态交棒天然无在途下游）。
  #      六部/CodeBuddy 为执行层、有既定上报链（活干完应 @ 尚书省收口），其「活干完等下游」
  #      属中游流转而非终态，**不得**以 c 出口豁免——默认保守、宁少勿多，防把中游误豁免成断链放行。
  #    - **收尾语正则（命中即视为终态交棒候选）**：`请皇上定夺|呈皇上|奏请皇上|请皇上(裁决|示下|御览|过目)|皇上(圣裁|定夺|明断)`
  #    - **防假性豁免守卫**：即便命中收尾语，若正文同时含「需下游执行/转派」指令
  #      （建单转派、交 XX 部办、请 XX 部执行 等），说明有在途下游任务却漏 @ → **仍断链告警**
  #      （对照用例⑦不回归 + 转派漏@反例：含定夺字样不自动豁免）。
  #      守卫正则 `交` 分支补 `交(由|给|办){0,2}(部门名单)` 变体，覆盖 交由/交给/交办(给) 等
  #      常见转派表述（T-052-A 补强，门下省裁量：仅覆盖「交+部门名」曾漏检「交由X部/交办给X部」）
  #      [T2 根治·否定式误命中] 守卫不得以裸子串 `转派` 触发：太子终态回奏若用「正文无任何
  #      需下游执行的转派指令/未转派/无转派」等**解释性否定提及**转派，裸 `转派` 会误命中守卫 →
  #      把本应豁免的终态交棒又判回断链 → 每轮巡检重复误告警（CASEBOOK 中文公文判定子串陷阱
  #      同构：`无转派`⊃`转派`）。故守卫仅认**结构化实际转派**：`转[派给至交由]?...(部门名单)`
  #      （转派X部/转X部）、`交(由|给|办){0,2}(部门名单)`、`请(部门)...(办|执行|跟进|处理)`，
  #      均须带明确下游承办方；孤立转派而无承办方不触发守卫。
  if [ "$author" = "xgzwlkj/npcteam(太子)" ]; then
    if printf '%s' "$body" | grep -qE '请皇上(定夺|裁决|示下|御览|过目)|呈皇上|奏请皇上|皇上(圣裁|定夺|明断)'; then
      if ! printf '%s' "$body" | grep -qE '转[派给至交由]?[^ @]{0,4}(中书省|门下省|尚书省|吏部|户部|礼部|兵部|刑部|工部|监正|CodeBuddy)|交(由|给|办){0,2}(中书省|门下省|尚书省|吏部|户部|礼部|兵部|刑部|工部|监正)|请(中书省|门下省|尚书省|工部|兵部|礼部|刑部|户部|吏部|监正|CodeBuddy)[^ ]{0,4}(办|执行|跟进|处理)'; then
        return 1                        # 太子终态交棒皇上（无在途下游）→ 不算断链
      fi
    fi
  fi
  return 0                              # 疑似断链 → 告警
}

# ─────────────────────────────────────────────────────────────
# 外部 NPC 身份判定（#158 自激误报环根治 · 借鉴 i.o/x §6.4 结论性出口机制）
#   平台通用 NPC 评论作者形态为 <org>/<repo>(<角色>)——与本团队同构但组织/仓库不同，
#   如 xgz/Anye/kill-cnb-npc(都闭嘴)。监正无白名单无从得知哪些外仓 NPC 可信，
#   但「<org>/<repo>(...) 形态」本身即平台 NPC 身份指纹（真人用户名不含仓库路径）。
#   外部 NPC 在他人 Issue 中完成响应属「对话级闭环」，天然无本团队下游接力义务，
#   与太子结论性回奏豁免（#162/T-040）同源：合法无 @ ≠ 断链。
#   判定口径：形如 <org>/<repo>(<role>) 且非本团队（xgzwlkj/npcteam）即视为外部 NPC。
# is_external_npc <author>
is_external_npc() {
  case "$1" in
    xgzwlkj/npcteam\(*|npc/*\(*) return 1 ;;   # 本团队与平台内置 CodeBuddy 通道 → 非外部
    */*\(*)                 return 0 ;;        # <org>/<repo>(...) 形态 → 外部 NPC
    *)                       return 1 ;;        # 其余（人工/裸名）→ 非外部
  esac
}

# ─────────────────────────────────────────────────────────────
# C2：接力巡检（crontab 每 5 分钟点火，上一轮在跑则本轮跳过；监正锁用短阈值）
# ─────────────────────────────────────────────────────────────
patrol() {
  : "${REPO:?REPO is required}"
  local ledger="$LEDGER_ISSUE"
  log "开始巡检 repo=$REPO 台账=#$ledger"

  # 接力幂等：上一轮仍在进行则本轮跳过（等上一轮完成后接力）
  # 监正锁用专用短阈值（默认 10 分钟）：接力制下正常巡逻 <1 分钟完成，
  # 若沿用 30 分钟通用锁，上一轮卡死会掩盖 30 分钟才被后续轮次发现
  if lock_active "$REPO" issue "$ledger" "监正" "$LOCK_TIMEOUT_PATROL"; then
    log "上一轮巡检仍在进行，跳过"
    return 0
  fi

  post_note "$REPO" "$ledger" "监正状态: 运行中"

  local issues
  issues="$(cnb issues list-issues --repo "$REPO" --state open --page-size 100 --verbose 2>/dev/null \
    | jq -c '.data[]? | {number: (.number|tostring), labels: [(.labels[]?.name // .labels[]? // empty)], comments: (.comment_count // 0), updated: (.updated_at // ""), created: (.created_at // ""), assignees: [.assignees[]?.username // empty], author: (.author.username // "")}' 2>/dev/null || true)"

  if [ -z "$issues" ]; then
    log "未获取到 Issue 列表，跳过"
    post_note "$REPO" "$ledger" "监正状态: 完成"
    return 0
  fi

  local missed=0 stuck=0 warned=0 failed=0 stalled=0 zombie=0 unclaimed=0 slacker=0 resolved=0 queue_forced=0 merge_stalled=0 close_pending=0

  while IFS= read -r row; do
    [ -z "$row" ] && continue
    local num labels cnt updated created assignees iauthor age_h
    num="$(echo "$row" | jq -r '.number')"
    labels="$(echo "$row" | jq -r '.labels | join(",")')"
    cnt="$(echo "$row" | jq -r '.comments // 0')"
    updated="$(echo "$row" | jq -r '.updated // ""')"
    created="$(echo "$row" | jq -r '.created // ""')"
    assignees="$(echo "$row" | jq -r '.assignees | join(",")')"
    iauthor="$(echo "$row" | jq -r '.author // ""')"

    # ① 完工未汇报：标签为终态，但本 Issue 未见回奏 → 报尚书省
    case "$labels" in
      *测试通过*|*已完成*)
        if ! cnb issues list-issue-comments --repo "$REPO" --number "$num" --verbose --page-size 100 2>/dev/null \
             | jq -e '.data[]? | select((.body // "") | test("回奏"))' >/dev/null 2>&1; then
          log "⚠️ #$num 已完工但未见回奏"
          missed=$((missed + 1))
          wake "$REPO" "$ledger" "尚书省" \
            "#$num 已标记完成但未见【回奏】，请核实并汇总呈报太子。"
        fi ;;
    esac

    # ② 任务卡死：运行锁超时（双渠道；兵/工部用更宽的阈值，见 check_target_lock）
    local lock_lines
    lock_lines="$(check_target_lock "$REPO" issue "$num" || true)"
    if [ -n "$lock_lines" ]; then
      stuck=$(( stuck + $(printf '%s' "$lock_lines" | grep -c '超时' || true) ))
      log "⚠️ #$num 执行锁超时：$(printf '%s' "$lock_lines" | tr '\n' ' ') "
      wake "$REPO" "$ledger" "尚书省" \
        "#$num 执行锁超时未回写完成，请判定是否重新派发或换人。"
    fi

    # ③ 长期无流转
    if [ -n "$updated" ]; then
      age_h=$(( ( $(date -u +%s) - "$(to_epoch "$updated")" ) / 3600 ))
      if [ "$age_h" -ge "$STALL_HOURS" ]; then
        log "⚠️ #$num 已 ${age_h}h 无流转"
        stalled=$((stalled + 1))
      fi
    fi

    # ⑦ 新增 Issue 无人认领（防「全人工」：人工建的 Issue 没人接，巡检兜底分拣）
    #    判据：创建超 UNCLAIMED_MIN；作者非平台 NPC 身份（xgzwlkj/npcteam(*) 系内部派发，太子直办）；
    #          无处理人、无标签；无任何 NPC 介入痕迹（@ 唤醒 / 运行锁 / 监工评论）
    if [ -n "$created" ] && [ $(( $(date -u +%s) - $(to_epoch "$created") )) -ge $(( UNCLAIMED_MIN * 60 )) ]; then
      case "$iauthor" in CodeBuddy|npc/CodeBuddy\(*|xgzwlkj/npcteam\(* ) ;; *)
        # 外部 NPC（<org>/<repo>(...) 形态）所开 Issue 由其自身角色受理，非本团队任务 → 免告警（#158 根治）
        if is_external_npc "$iauthor"; then :; else
        if [ -z "$assignees" ] && [ -z "$labels" ]; then
          local engaged
          engaged="$(cnb issues list-issue-comments --repo "$REPO" --number "$num" --verbose --page-size 100 2>/dev/null \
            | jq -e '[ .data[]? | select(
                ((.body // "") | test("^@\\S+\\("))
                or ((.body // "") | contains("状态: 运行中"))
                or ((.body // "") | contains("监工重圈"))
              ) ] | length > 0' 2>/dev/null || echo false)"
          if [ "$engaged" != "true" ]; then
            if ! already_alerted "$REPO" "$num" "新增Issue无人认领"; then
              log "⚠️ #$num 新增 Issue 超 ${UNCLAIMED_MIN} 分钟无人认领（作者 $iauthor）"
              unclaimed=$((unclaimed + 1))
              post_note "$REPO" "$num" "监正认领告警: 新增Issue无人认领"
              wake "$REPO" "$num" "太子" \
                "本 Issue 由 $iauthor 创建已超 ${UNCLAIMED_MIN} 分钟，尚无 NPC 受理。请按职责分拣：闲聊直回，任务型建任务书转中书省。"
            fi
          fi
        fi
        fi ;;
      esac
    fi

    # ⑧ 新增评论无人认领 / 回奏缺 @ 下一棒：
    #    a) 最新评论来自人工 → 超 UNCLAIMED_MIN 无人响应 → 告警（分拣）
    #    b) 最新评论来自 NPC（xgzwlkj/npcteam(*) 或 CodeBuddy）→ 无 @ 转发且无任何后续
    #       活动超 UNCLAIMED_MIN → 疑似「回奏忘 @ 下一棒」，接力断链风险 → 告警（太子复核）
    #    运行中不算无人认领：任一角色锁有效即跳过本项
    #    判定核心抽为可单测的独立函数 check_npc_reply_no_at（⑧b），人工分支⑧a 保留内联
    local last_c
    last_c="$(cnb issues list-issue-comments --repo "$REPO" --number "$num" --verbose --page-size 100 2>/dev/null \
      | jq -c '.data[]? | select(.author.username != "OCI") | select((.body // "") | test("^监正状态:") | not) | select((.body // "") | test("^任务队列:") | not)
          | {author: .author.username, at: (.created_at // "")}' 2>/dev/null | tail -1 || true)"
    if [ -n "$last_c" ]; then
      local c_author c_at
      c_author="$(echo "$last_c" | jq -r '.author // ""')"
      c_at="$(echo "$last_c" | jq -r '.at // ""')"
      case "$c_author" in
        CodeBuddy|npc/CodeBuddy\(*|xgzwlkj/npcteam\(* )
          # ⑧b NPC 最新回奏：交给独立函数判定「缺 @ 下一棒」接力断链（超时 + 无锁 + 无 @）
          if check_npc_reply_no_at "$REPO" "$num"; then
            if ! already_alerted "$REPO" "$num" "回奏缺@下一棒"; then
              log "⚠️ #$num $c_author 最新评论超 ${UNCLAIMED_MIN} 分钟且未 @ 转发，疑似接力断链"
              unclaimed=$((unclaimed + 1))
              post_note "$REPO" "$num" "监正认领告警: 回奏缺@下一棒"
              wake "$REPO" "$num" "太子" \
                "$c_author 的最新评论已超 ${UNCLAIMED_MIN} 分钟，且正文未 @ 任何角色转发。疑似「回奏忘 @ 下一棒」接力断链，请判断需手动 @ 接力或关闭该 Issue。"
            fi
          fi
          ;;
        */*\(* )
          # 外部 NPC（<org>/<repo>(...) 形态，本团队已被上一分支先行捕获）最新评论：
          # 他人 Issue 的对话级闭环，无本团队接力义务 → 既不判 ⑧b 断链也不判 ⑧a
          # 无人响应（#158 自激误报环根治）
          : ;;
        *)
          # ⑧a 人工最新评论 → 超时无人响应 → 告警（原有逻辑保留）
          if [ -n "$c_at" ] && [ $(( $(date -u +%s) - $(to_epoch "$c_at") )) -ge $(( UNCLAIMED_MIN * 60 )) ]; then
            # 运行中不算无人认领：任一角色锁有效即跳过
            local any_lock=0 lp
            for lp in 太子 中书 门下 尚书 吏 户 礼 兵 刑 工 CodeBuddy 监正; do
              if lock_active "$REPO" issue "$num" "$lp" "$LOCK_TIMEOUT_DEV"; then any_lock=1; break; fi
            done
            if [ "$any_lock" -eq 0 ]; then
              if ! already_alerted "$REPO" "$num" "新增评论无人认领"; then
                log "⚠️ #$num 人工（$c_author）最新评论超 ${UNCLAIMED_MIN} 分钟无人响应"
                unclaimed=$((unclaimed + 1))
                post_note "$REPO" "$num" "监正认领告警: 新增评论无人认领"
                wake "$REPO" "$num" "太子" \
                  "$c_author 的最新评论已超 ${UNCLAIMED_MIN} 分钟无人响应，请分拣处理或转派中书省。"
              fi
            fi
          fi ;;
      esac
    fi

    # ⑤b 磨洋工：锁未超时但连续 SLACKER_PATROL_ROUNDS 轮评论区零产出（东厂诉求并入监正巡检）
    local slack_line
    slack_line="$(check_target_slack "$REPO" issue "$num" || true)"
    if [ -n "$slack_line" ]; then
      log "⚠️ #$num $slack_line"
      slacker=$((slacker + 1))
      post_note "$REPO" "$num" "监正认领告警: 磨洋工#${slack_line%%持锁*}"
      wake "$REPO" "$ledger" "尚书省" \
        "#$num ${slack_line}。请核查该角色是否原地空转，按红线 3 换人或换方案。"
    fi

    # ④ 评论数逼近上限：≥80 条须开新 Issue 续接（官方：超 100 条后停触发）
    #    排除规则（T2·根治误告警）：
    #      a) closed Issue——本巡检 list-issues 已按 --state open 过滤，closed 根本不会入列（天然排除）；
    #      b) 已打「已续接」标签的 Issue——续接新 Issue 已建、旧 Issue 正待关闭，重复催开续接纯属噪音
    #         （续接在途不应反复告警；personnel.md：旧 Issue 打已续接并置顶指向新 Issue 后立即关闭）。
    #         续接标签可从当前行 labels 判断，无需额外 API。
    if [ "${cnt:-0}" -ge "$COMMENT_WARN" ] 2>/dev/null && case "$labels" in *已续接*) false;; *) true;; esac; then
      log "⚠️ #$num 评论数 $cnt 逼近上限 100"
      warned=$((warned + 1))
      wake "$REPO" "$num" "吏部" \
        "本 Issue 评论数已达 ${cnt}（超 100 条后 NPC 事件不再触发），请按 docs/spec/shared/handover.md（漏网规范）开新 Issue 续接：标题 [续] <任务名> (from #${num})，正文含交接摘要三要素（任务主线/当前阻塞点/已验证结论），并继承未合并 PR。"
    fi

    # ⑤ 构建失败：取本 Issue 最近唤醒评论的 sn 查状态（双渠道 issue 通道）
    local bf_line
    bf_line="$(check_target_buildfail "$REPO" issue "$num" || true)"
    if [ -n "$bf_line" ]; then
      log "⚠️ #$num $bf_line"
      failed=$((failed + 1))
      wake "$REPO" "$num" "CodeBuddy" \
        "$bf_line，请拉日志定位根因并修复或回报阻塞。"
    fi

    # ⑦ 僵尸 stage：stage running 超阈值但日志静默（平台 bug 自保，事故 sn cnb-f2o-1k1m3qerr）
    local zs_line
    zs_line="$(check_target_silent_stage "$REPO" issue "$num" || true)"
    if [ -n "$zs_line" ]; then
      log "⚠️ #$num $(printf '%s' "$zs_line" | tr '\n' ' ')"
      zombie=$((zombie + 1))
      wake "$REPO" "$ledger" "尚书省" \
        "#$num ${zs_line}"
    fi

    # ⑮ 收口断链复核（Close-Pending 只读告警 · 尚书省 B 方案 · Issue #338）：
    #    检测「已收口（合并入 main）登记但仍 open、且此后无新流转」的 Issue → 只读告警提示复核关单
    #    决策抽 check_close_pending（挂载点排除/宽限），信号抽 close_pending_signal（收口后无新活动守卫）
    local cp_at
    cp_at="$(cnb issues list-issue-comments --repo "$REPO" --number "$num" --verbose --page-size 100 2>/dev/null \
      | close_pending_signal || true)"
    if check_close_pending "$num" "$labels" "$cp_at"; then
      if ! already_alerted "$REPO" "$ledger" "#${num}收口待复核"; then
        log "⚠️ #$num 收口结论（合并入 main）登记已超 ${CLOSE_PENDING_GRACE_MIN} 分钟仍未关闭，疑似收口断链"
        close_pending=$((close_pending + 1))
        post_note "$REPO" "$ledger" "监正认领告警: #${num}收口待复核"
        wake "$REPO" "$ledger" "尚书省" \
          "#$num 评论区已现收口结论登记（合并入 main/已合入 main）超 ${CLOSE_PENDING_GRACE_MIN} 分钟，但本 Issue 仍 open 且收口后无任何新流转，疑似收口断链（产出已合入、漏关单/漏登记）。请具关单权者（尚书省收口）复核后关闭本 Issue 并依收口清单同步台账。（本条为只读告警，监正不自动关单）"
      fi
    fi
  done <<< "$issues"

  # ⑥ PR 渠道巡检（open PR）：无权限唤醒 + 运行锁卡死 + 构建失败（双渠道）
  #    根因：派发方手工评论 @ 而非走 scripts/post_issue_comment.sh（内置 work_mode: true）
  #    后果：被唤醒 NPC 无写权限（403: token 无 repo-code:rw），任务必然卡死
  #    历史事故：PR #2 刑部两次手工 @ 工部，工部两次修复均被 403 拒绝
  #    说明：PR 上的任务同样可能写运行锁/挂构建，故锁与启动判定对 PR 渠道一并生效
  local prs bad_wake=0
  # ⚠️ 布尔字段坑（Issue #144 实测）：列表 API 无 mergeable 布尔（恒 null），冲突真源是
  # mergeable_state 字符串（open PR 实测 "conflict"；jq 的 `false // ""` 还会把假值丢成空串，
  # 旧写法读 mergeable 布尔 → 永远空 → 巡检项 ⑨ 从未真正触发过）。改读 mergeable_state：
  # "conflict" = 有代码冲突；其余值（mergeable/merged/unknown 等）不触发。
  pr_rows="$(cnb pulls list-pulls --repo "$REPO" --state open --verbose 2>/dev/null \
    | jq -c '.data[]? | {number: (.number|tostring), mergeable: (.mergeable_state // ""), created: (.created_at // ""), updated: (.updated_at // ""), assignees: [.assignees[]?.username // empty], author: (.author.username // ""), head: (.head.ref // "")}' 2>/dev/null || true)"
  while IFS= read -r prow; do
    [ -z "$prow" ] && continue
    local pr pmerge pcreated passignees pauthor phead
    pr="$(echo "$prow" | jq -r '.number')"
    pmerge="$(echo "$prow" | jq -r '.mergeable // ""')"
    pcreated="$(echo "$prow" | jq -r '.created // ""')"
    passignees="$(echo "$prow" | jq -r '.assignees | join(",")')"
    pauthor="$(echo "$prow" | jq -r '.author // ""')"
    phead="$(echo "$prow" | jq -r '.head // ""' | sed 's#^refs/heads/##')"
    # ⑥a 无权限 @ 唤醒
    local bad
    bad="$(cnb pulls list-pull-comments --repo "$REPO" --number "$pr" --verbose --page-size 100 2>/dev/null \
      | filter_bad_wake)"
    if [ -n "$bad" ]; then
      local cid cauthor
      cid="$(echo "$bad" | jq -r '.id')"
      cauthor="$(echo "$bad" | jq -r '.author')"
      log "⚠️ PR #$pr 存在 work_mode=false 的 @ 唤醒（评论 $cid by $cauthor），被唤醒者将无写权限（403）"
      bad_wake=$((bad_wake + 1))
      wake "$REPO" "$ledger" "尚书省" \
        "PR #$pr 上的转派评论 $cid（by $cauthor）未走 scripts/post_issue_comment.sh，被唤醒角色无写权限，任务会卡死在 push 403。请用「bash scripts/post_issue_comment.sh $REPO pr $pr」重新派发（该脚本内置 work_mode: true）。"
    fi
    # ⑥b PR 渠道运行锁卡死（双渠道）
    local plock
    plock="$(check_target_lock "$REPO" pr "$pr" || true)"
    if [ -n "$plock" ]; then
      stuck=$(( stuck + $(printf '%s' "$plock" | grep -c '超时' || true) ))
      log "⚠️ PR #$pr 执行锁超时：$(printf '%s' "$plock" | tr '\n' ' ')"
      wake "$REPO" "$ledger" "尚书省" \
        "PR #$pr 执行锁超时未回写完成，请判定是否重新派发或换人。"
    fi
    # ⑥c PR 渠道最近构建失败（双渠道）
    local pbf
    pbf="$(check_target_buildfail "$REPO" pr "$pr" || true)"
    if [ -n "$pbf" ]; then
      log "⚠️ PR #$pr $pbf"
      failed=$((failed + 1))
      wake "$REPO" "$ledger" "尚书省" \
        "PR #$pr 最近构建失败，请拉日志定位根因并修复或回报阻塞。"
    fi
    # ⑥d PR 渠道僵尸 stage（双渠道）
    local pzs
    pzs="$(check_target_silent_stage "$REPO" pr "$pr" || true)"
    if [ -n "$pzs" ]; then
      log "⚠️ PR #$pr $(printf '%s' "$pzs" | tr '\n' ' ')"
      zombie=$((zombie + 1))
      wake "$REPO" "$ledger" "尚书省" \
        "PR #$pr ${pzs}"
    fi

    # ⑭ 合并停摆（Anti-Stall 只读告警 · i.o/x PR #55 折中形态 · Issue #333）
    if handle_merge_stall "$REPO" "$pr" "$pmerge" "$prow" "$ledger"; then
      merge_stalled=$((merge_stalled + 1))
    fi

    # ⑨ PR 代码冲突无人认领：mergeable=false 且最近 CONFLICT_GRACE_MIN 内无人认领处理
    #    认领判据：PR 评论中出现「冲突」响应 / 运行锁 / 唤醒，或 PR 刚更新过（可能已 rebase）
    #    建立即冲突免宽限（Issue #144）：PR 年龄仍在宽限窗内即 mergeable_state=conflict，
    #    说明冲突自诞生即存在（非「先正常后被 main 冲掉」），无缓冲期可言 → 免宽限直告警；
    #    仅留 CONFLICT_BORN_FLOOR_S 下限，等平台异步算完 mergeable_state，防新建 PR 瞬态误报。
    if [ "$pmerge" = "conflict" ]; then
      local claimed pupd_age grace_s pr_age born_conflict
      pupd_age=999999
      pr_age=999999
      born_conflict=0
      grace_s=$(( CONFLICT_GRACE_MIN * 60 ))
      claimed="$(cnb pulls list-pull-comments --repo "$REPO" --number "$pr" --verbose --page-size 100 2>/dev/null \
        | jq -e --argjson now "$(date -u +%s)" --argjson grace "$grace_s" \
            '[ .data[]? | select(
                (((.body // "") | contains("冲突")) and (.author.username != "OCI"))
                or ((.body // "") | test("^@\\S+\\("))
                or ((.body // "") | contains("状态: 运行中"))
                or (.statuses.npc != null and (.statuses.npc | length) > 0)
              ) | select((($now - (.created_at | sub("\\.\\d+Z$";"Z") | fromdateiso8601? // 0))) < $grace)
            ] | length > 0' 2>/dev/null || echo false)"
      if [ -n "$(echo "$prow" | jq -r '.updated // ""')" ]; then
        pupd_age=$(( $(date -u +%s) - $(to_epoch "$(echo "$prow" | jq -r '.updated // ""')") ))
      fi
      if [ -n "$pcreated" ]; then
        pr_age=$(( $(date -u +%s) - $(to_epoch "$pcreated") ))
      fi
      # 建立即冲突：越过宽限下限（平台已算完 mergeable）且 PR 年龄未出宽限窗 → 免宽限直告警
      if [ "$pr_age" -ge "$CONFLICT_BORN_FLOOR_S" ] && [ "$pr_age" -lt "$grace_s" ]; then
        born_conflict=1
      fi
      if [ "$claimed" != "true" ] && { [ "$born_conflict" -eq 1 ] || [ "$pupd_age" -ge "$grace_s" ]; }; then
        # 归属清晰且本宽限窗未尝试过 → 先走自动解冲（T-044-A2 · Issue #194）
        #   成功：本 PR 已恢复 mergeable，跳过下方手动告警；失败/归属不清：回落人工判定（cond1/4）。
        local manual_needed=1
        if ! already_alerted "$REPO" "$ledger" "PR#${pr}自动解冲"; then
          post_note "$REPO" "$ledger" "监正认领告警: PR#${pr}自动解冲"
          if [ -n "$phead" ] && [ -n "$pauthor" ]; then
            if try_auto_resolve "$REPO" "$pr" "$phead" "$pauthor" "$pmerge" "$ledger"; then
              log "✅ PR #$pr 自动解冲成功，恢复 mergeable"
              resolved=$((resolved + 1))
              manual_needed=0
            else
              log "PR #$pr 自动解冲未执行或失败 → 回落人工判定"
            fi
          fi
        fi
        if [ "$manual_needed" -eq 1 ]; then
          if ! already_alerted "$REPO" "$ledger" "PR#${pr}冲突无人认领"; then
            unclaimed=$((unclaimed + 1))
            post_note "$REPO" "$ledger" "监正认领告警: PR#${pr}冲突无人认领"
            if [ "$born_conflict" -eq 1 ]; then
              log "⚠️ PR #$pr 建立即冲突（创建 $(( pr_age / 60 )) 分钟即 mergeable_state=conflict）且无人认领，免宽限直告警"
              wake "$REPO" "$ledger" "尚书省" \
                "PR #$pr 建立即冲突（创建 $(( pr_age / 60 )) 分钟即 mergeable_state=conflict）且无人认领，免宽限直告警。请判定责任部门 rebase 解决，或关闭该 PR。"
            else
              log "⚠️ PR #$pr 存在代码冲突（mergeable_state=conflict）且超 ${CONFLICT_GRACE_MIN} 分钟无人认领"
              wake "$REPO" "$ledger" "尚书省" \
                "PR #$pr 检测为冲突（mergeable_state=conflict）且超 ${CONFLICT_GRACE_MIN} 分钟无人认领。请判定责任部门 rebase 解决，或关闭该 PR。"
            fi
          fi
        fi
      fi
    fi
    # ⑩ 新增 PR 无人认领：创建超 UNCLAIMED_MIN、无受理痕迹（无 reviewer/assignee/@唤醒/运行锁）
    #    任何作者一视同仁——NPC 所开 PR 若无受理痕迹同样告警（修复盲区：PR #40 曾 19h 无人受理）
    if [ -n "$pcreated" ] && [ $(( $(date -u +%s) - $(to_epoch "$pcreated") )) -ge $(( UNCLAIMED_MIN * 60 )) ]; then
      if [ -z "$passignees" ]; then
        local pengaged
        pengaged="$(cnb pulls list-pull-comments --repo "$REPO" --number "$pr" --verbose --page-size 100 2>/dev/null \
          | jq -e '[ .data[]? | select(
              ((.body // "") | test("^@\\S+\\("))
              or ((.body // "") | contains("状态: 运行中"))
              or (.statuses.npc != null and (.statuses.npc | length) > 0)
            ) ] | length > 0' 2>/dev/null || echo false)"
        if [ "$pengaged" != "true" ]; then
          if ! already_alerted "$REPO" "$ledger" "新增PR#${pr}无人认领"; then
            log "⚠️ PR #$pr 新增超 ${UNCLAIMED_MIN} 分钟无人认领（作者 $pauthor）"
            unclaimed=$((unclaimed + 1))
            post_note "$REPO" "$ledger" "监正认领告警: 新增PR#${pr}无人认领"
            wake "$REPO" "$ledger" "尚书省" \
              "PR #$pr 由 $pauthor 创建已超 ${UNCLAIMED_MIN} 分钟，尚无 NPC 受理（无评审/唤醒/锁）。请派发对应部门评审或处置。"
          fi
        fi
      fi
    fi
  done <<< "$pr_rows"

  # ⑪ 任务队列推进（Issue #305 全仓单任务串行闸门）：
  #    a) 队首占位超时（持有者崩溃）→ 强制释放并放行下一棒（防死锁）；
  #    b) 队首已正常释放但下一棒未被放行（release 时 next 网络抖动等）→ 补放行。
  #    与脚本共用协议；这里只做"兜底推进"，正常路径由各角色 acquire/release 自驱。
  #    队列挂 TASKQ_ISSUE（专用 Issue，与台账分离——皇上指示勿混用，Issue #305）
  if [ -x "${SCRIPT_DIR}/task-queue.sh" ]; then
    # 队首超时强制放行：借 task-queue.sh 的 head_is_stale 判定（不重复实现）
    #   release 形参是队首 issue 号（纯数字），不是子命令名——早期写法传字面 stale-head
    #   会落「任务队列: 完成 | #stale-head」垃圾协议行污染审计、且绕过 is_head 让 next
    #   放行下一棒与真实队首双写并发（CASEBOOK pipeline-scripts 在册教训）。
    local stale_head_issue
    #   路径坑（本 PR 顺带修复）：早期写法 `bash -c 'source "${0%/*}/task-queue.sh" ...'
    #   "${SCRIPT_DIR}"` 中 $0=目录路径（无尾部斜杠）时，${0%/*} 会剥掉目录自身名，
    #   source 到错误路径 → head_is_stale 永远加载失败 → STALE 分支静默死亡（stderr 被
    #   2>/dev/null 吞掉）。改用 $1 传完整脚本路径，$0 占位为 "bash"。
    stale_head_issue="$(TASKQ_LIB_ONLY=1 TASKQ_ISSUE="${TASKQ_ISSUE:-415}" bash -c '
        source "$1"
        if head_is_stale; then
          taskq_snapshot | sed -n "s/^head: //p" | cut -d"|" -f1
        fi' bash "${SCRIPT_DIR}/task-queue.sh" 2>/dev/null | head -1 || true)"
    if [ -n "$stale_head_issue" ]; then
      log "⚠️ 任务队列队首占位超时（持有者疑似崩溃），强制放行 $stale_head_issue"
      queue_forced=1
      TASKQ_ISSUE="${TASKQ_ISSUE:-415}" bash "${SCRIPT_DIR}/task-queue.sh" release "${stale_head_issue#\#}" >/dev/null 2>&1 || true
    fi
    # 常规补放行：队首空且有排队 → next
    TASKQ_ISSUE="${TASKQ_ISSUE:-415}" bash "${SCRIPT_DIR}/task-queue.sh" next >/dev/null 2>&1 || true
  fi

  local summary="监正状态: 完成

巡检结果：完工未汇报=${missed} 卡死=${stuck} 构建失败=${failed} 评论逼近上限=${warned} 长期无流转=${stalled} 无权限唤醒=${bad_wake} 僵尸stage=${zombie} 无人认领=${unclaimed} 磨洋工=${slacker} 自动解冲=${resolved} 队列强制放行=${queue_forced} 合并停摆=${merge_stalled} 收口待复核=${close_pending}"

  post_note "$REPO" "$ledger" "$summary"
  log "巡检完成：完工未汇报=$missed 卡死=$stuck 构建失败=$failed 评论告警=$warned 长期无流转=$stalled 无权限唤醒=$bad_wake 僵尸stage=$zombie 无人认领=$unclaimed 磨洋工=$slacker 自动解冲=$resolved 队列强制放行=$queue_forced 合并停摆=$merge_stalled 收口待复核=$close_pending"
  return 0
}


# ─────────────────────────────────────────────────────────────
# PR 代码冲突自动解冲引擎（T-044-A2 · Issue #194）
#   目标：命中归属清晰且有明确 base 的冲突 PR 时，无需人工介入，
#   自动走「merge-tree 三方校验 → 基于 origin/main 线性重放 → push --force-with-lease
#   → 重跑 CI → PR 评论区留痕」，使 PR 恢复 mergeable。
#   仅做「解冲突」本身，绝不触碰合并授权（合并入 main 终动作维持门下省准后合并，cond 5）。
#
#   关键安全护栏（门下省放行附加条件，须逐条钉死）：
#     cond1 归属/基线清晰才自动 push：源部门自建分支（作者为六部/CodeBuddy，head_ref
#           与其部门对应）+ `git merge-base origin/main <head>` 存在 + 源分支无 merge commit
#           （`git log --merges origin/main..HEAD` 为空）；归属不清只告警不自动 push。
#     cond2 解冲后产出走源分支 + 独立 PR + 刑部/门下省质量门；本引擎只把源分支线性重放到
#           新 origin/main，不改源部门业务语义；解冲后 CI 由分支 push 自然重跑。
#     cond3 强制留痕：每次自动解冲在 PR 评论区留痕（解冲前 mergeable_state → 重放 commit
#           → 解冲后 mergeable_state）。
#     cond4 回滚兜底：force-with-lease 失败（远端分支已被他人推进/改写）即中止转人工，
#           禁止绕过；本引擎失败一律回落到「手动告警」路径，绝不静默半途。
#
#   git 操作以本地临时 worktree 完成：clone → fetch origin/main 与 head 分支 →
#   三方 merge-tree 预检 → rebase/cherry-pick 线性重放 → push --force-with-lease。
#   认证：CNB_TOKEN（HTTPS 用户名固定 cnb，密码=CNB_TOKEN）。
#   仓库 remote 可经 CNB_REPO_HTTPS_URL 注入（测试用本地 fixture 亦可指向该值）。
# ─────────────────────────────────────────────────────────────

# 组装可 push 的仓库 HTTPS URL（测试可用 CNB_REPO_HTTPS_URL 注入指向本地 fixture）
resolve_git_url() {
  if [ -n "${CNB_REPO_HTTPS_URL:-}" ]; then printf '%s' "$CNB_REPO_HTTPS_URL"; return; fi
  local repo="${1:?repo required}"
  printf 'https://cnb:%s@cnb.cool/%s.git' "$CNB_TOKEN" "$repo"
}

# 发 PR 普通评论（无 @，不触发 NPC）—— 与 post_note(issue) 对应，供 cond3 留痕
#   post_pull_note <repo> <pr_number> <body>
post_pull_note() {
  local repo="$1" pr="$2" body="$3"
  local f
  f="$(mktemp)"
  printf '%s' "$body" > "$f"
  cnb pulls post-pull-comment --repo "$repo" --number "$pr" --body-file "$f" >/dev/null 2>&1 || true
  rm -f "$f"
}

# 部门作者 → 对应源分支前缀标记（识别「源部门自建分支」，cond1 归属清晰判据）
#   dept_marker <author>  输出该部门的分支命名标记（如 兵部 → "兵部"），非六部/CodeBuddy 返回空
dept_marker() {
  case "$1" in
    *\(兵部\)*|*\(工部\)*|*\(吏部\)*|*\(户部\)*|*\(礼部\)*|*\(刑部\)*)
      # 取括号内部门名（兵部/工部/…）
      printf '%s' "$1" | sed -n 's/.*(\([^)]*部\)).*/\1/p' ;;
    *CodeBuddy*|*\(CodeBuddy\)*) printf 'CodeBuddy' ;;
    *) printf '' ;;
  esac
}

# cond1 归属判定（纯平台数据，可单测）：源部门自建分支 + head_ref 与作者部门对得上
#   resolve_owned_branch <repo> <pr> <head_ref> <author>
#   返回 0=归属清晰可自动解冲；1=归属不清/非源部门分支（只告警不自动 push）
resolve_owned_branch() {
  local repo="$1" pr="$2" head_ref="$3" author="$4"
  # 仅处理可归属到某部门/CodeBuddy 自建分支的 head_ref（feat/…-X部 或 auto/… 形态）
  case "$head_ref" in
    feat/*|fix/*|docs/*|refactor/*|chore/*|test/*|auto/*) ;;
    *) return 1 ;;   # head_ref 形态不清（如主干/他人分支）→ 归属不清
  esac
  [ -z "$head_ref" ] && return 1
  # head_ref 必须含作者部门的标记（防误动他部门分支）
  local marker
  marker="$(dept_marker "$author")"
  [ -z "$marker" ] && return 1          # 作者非六部/CodeBuddy → 不自动动其 PR
  # head_ref 命名须体现该部门（feat/T-xxx-兵部 等）；CodeBuddy 用 auto/ 兜底分支亦认
  if [ "$marker" = "CodeBuddy" ]; then
    case "$head_ref" in *CodeBuddy*|auto/*) : ;; *) return 1 ;; esac
  else
    case "$head_ref" in *"$marker"*) : ;; *) return 1 ;; esac
  fi
  return 0
}

# 在本地 worktree 执行解冲（git 语义核心，可对本地 fixture 真实跑通）
#   git_rebase_replay <head_ref> <workdir>   [origin/main 恒为默认 base]
#   流程：merge-tree 三方预检（冲突在自动合并下可否消解）→ 确认无 merge commit →
#         checkout 源分支 → rebase --onto origin/main 线性重放 → 清理 merge commit → push
#   前置（由 resolve_conflict_pr 准备好）：workdir 内已有 origin/main 与 origin/<head_ref> 两个远端 ref。
#   返回：0=解冲并 push 成功；1=不可解（自动合并仍冲突/含 merge commit/环境不可写，交由上层回落人工）
git_rebase_replay() {
  local head_ref="$1" wd="$2"
  local err
  cd "$wd" || return 1
  git fetch origin main >/dev/null 2>&1 || { echo "fetch main 失败"; return 1; }
  git fetch origin "$head_ref" >/dev/null 2>&1 || { echo "fetch head($head_ref) 失败"; return 1; }
  # cond1 基线清晰：merge-base 必须存在（head 确实基于某 main 演进），否则不自动动
  if ! git merge-base origin/main "origin/$head_ref" >/dev/null 2>&1; then
    echo "merge-base origin/main..head 不存在（无共同基线）→ 归属不清，不自动 push"; return 1
  fi
  # cond1 无 merge commit：源分支相对 origin/main 不得含 merge commit（变基合并逐笔重放前提）
  if [ -n "$(git log --merges origin/main.."origin/$head_ref" --oneline 2>/dev/null)" ]; then
    echo "源分支相对 origin/main 含 merge commit → 归属不清，不自动 push"; return 1
  fi
  # 预检：三方合并是否可自动消解（不可自动合并的 PR 也不自动动）
  err="$(git merge-tree --write-tree origin/main "origin/$head_ref" 2>&1 || true)"
  if [ -n "$err" ] && printf '%s' "$err" | grep -q 'conflict'; then
    echo "三方自动合并仍冲突（git merge-tree）→ 需人工介入，不自动 push"; return 1
  fi
  # 线性重放：以 origin/main 为底座把源分支所有提交逐笔 cherry-pick 重放
  git checkout -B "local/$head_ref" origin/main >/dev/null 2>&1 || return 1
  local commits base
  commits="$(git rev-list --reverse origin/main.."origin/$head_ref" 2>/dev/null)"
  base="$(git merge-base origin/main "origin/$head_ref")"
  # 若源分支已领先于 main（无新提交差异），直接用其 head
  if [ -z "$commits" ]; then
    git reset --hard "origin/$head_ref" >/dev/null 2>&1 || return 1
  else
    # cherry-pick 从 merge-base 之后逐笔；出现任一冲突即中止回落人工（绝不硬解）
    git cherry-pick $commits >/dev/null 2>&1 || {
      echo "cherry-pick 线性重放出现冲突 → 中止回落人工"
      git cherry-pick --abort >/dev/null 2>&1 || true
      git checkout -f main >/dev/null 2>&1 || true
      return 1
    }
  fi
  # push --force-with-lease：仅当远端 head 未被他人推进时成功；否则失败回落人工（cond4）
  if ! git push --force-with-lease origin "HEAD:$head_ref" >/dev/null 2>&1; then
    echo "force-with-lease push 失败（远端 head 已被改写？）→ 中止转人工，禁止绕过"
    return 1
  fi
  return 0
}

# 自动解冲编排（cond3 留痕 + cond4 回滚兜底）
#   resolve_conflict_pr <repo> <pr> <head_ref> <pmerge_before> <ledger>
#   返回 0=解冲成功；1=回落人工（归属不清/不可解/环境不可写/失败）
resolve_conflict_pr() {
  local repo="$1" pr="$2" head_ref="$3" pmerge_before="$4" ledger="$5"
  local wd marker note_before
  # 归属判定：只动源部门自建分支（cond1）
  #   —— 归属需作者信息，由调用方（try_auto_resolve）判定后传入；此处只做 git 语义
  # 临时 worktree
  wd="$(mktemp -d)"
  trap 'rm -rf "$wd"' RETURN
  local url
  url="$(resolve_git_url "$repo")"
  # cond3 留痕 · 前
  post_pull_note "$repo" "$pr" "【监正自动解冲】检测到 PR 冲突（mergeable_state=${pmerge_before:-unknown}），
归属清晰且基线明确，尝试基于 origin/main 线性重放自动解冲突。"
  # 克隆（只取 main + head 分支的轻量拷贝即可，用 --filter 省流量）
  # 全量 clone（--no-checkout 免 HEAD 检出）：解冲需完整历史做逐笔 cherry-pick，故不用 --depth；
  # 不用 --filter 避免依赖服务端 promisor（小仓全量 clone 开销可忽略）
  if ! git clone --quiet --no-checkout "$url" "$wd" >/dev/null 2>&1; then
    post_pull_note "$repo" "$pr" "【监正自动解冲】clone 失败，转人工处理。"
    log "⚠️ PR #$pr 自动解冲 clone 失败 → 回落人工"
    return 1
  fi
  if ! out="$(git_rebase_replay "$head_ref" "$wd" 2>&1)"; then
    post_pull_note "$repo" "$pr" "【监正自动解冲】未能自动解冲突（${out}），转人工判定处理。"
    log "⚠️ PR #$pr 自动解冲失败：${out}"
    wake "$repo" "$ledger" "尚书省" "PR #$pr 代码冲突未能自动解冲（${out}），请判定责任部门人工 rebase 或关闭。"
    return 1
  fi
  # 解冲后回查 mergeable_state（cond3 留痕 · 后）
  local after
  after="$(cnb pulls list-pulls --repo "$repo" --state open --verbose 2>/dev/null \
    | jq -r --arg n "$pr" '.data[]? | select((.number|tostring)==$n) | .mergeable_state // ""' 2>/dev/null || true)"
  post_pull_note "$repo" "$pr" "【监正自动解冲】已完成：head 分支已基于最新 origin/main 线性重放并 push。
解冲前 mergeable_state=${pmerge_before:-unknown} → 解冲后 mergeable_state=${after:-（查询中）}。
CI 已由分支 push 自动重跑；合并入 main 仍须走刑部/门下省质量门（本动作不触碰合并授权）。"
  log "✅ PR #$pr 自动解冲完成：mergeable_state ${pmerge_before:-unknown} → ${after:-unknown}"
  return 0
}

# 巡检⑨ 集成入口：归属清晰 → 自动解冲；否则走原有「无人认领」手动告警
#   try_auto_resolve <repo> <pr> <head_ref> <author> <pmerge_before> <ledger>
try_auto_resolve() {
  local repo="$1" pr="$2" head_ref="$3" author="$4" pmerge_before="$5" ledger="$6"
  local marker
  marker="$(dept_marker "$author")"
  if [ -z "$marker" ]; then
    # 归属不清（作者非六部/CodeBuddy）→ 只告警不自动 push（cond1）
    return 1
  fi
  if ! resolve_owned_branch "$repo" "$pr" "$head_ref" "$author"; then
    # 归属不清（分支非源部门自建）→ 只告警不自动 push（cond1）
    log "PR #$pr 冲突但归属不清（head=$head_ref author=$author）→ 仅告警不自动 push"
    return 1
  fi
  # 归属清晰：交给自动解冲编排
  resolve_conflict_pr "$repo" "$pr" "$head_ref" "$pmerge_before" "$ledger"
  return $?
}

# ─────────────────────────────────────────────────────────────
# 测试可 source：WATCHDOG_LIB_ONLY=1 时只加载函数，不执行命令
# ─────────────────────────────────────────────────────────────
if [ "${WATCHDOG_LIB_ONLY:-0}" != "1" ]; then
  cmd="${1:-patrol}"
  case "$cmd" in
    await_started) shift; await_started "$@" ;;
    patrol)        patrol ;;
    resolve)       shift; REPO="${1:?repo}"; PR="${2:?pr}"; HEAD_REF="${3:?head_ref}";
                   AUTHOR="${4:-}"; BEFORE="${5:-conflict}"; LEDGER_ISSUE="${LEDGER_ISSUE:-422}"
                   resolve_conflict_pr "$REPO" "$PR" "$HEAD_REF" "$BEFORE" "$LEDGER_ISSUE" ;;
    *) echo "Usage: $0 {await_started <repo> [issue <iid> | pr <num>] <comment_id> [max_retry] | patrol | resolve <repo> <pr> <head_ref> [author] [before_mergeable_state]}" >&2; exit 2 ;;
  esac
fi
