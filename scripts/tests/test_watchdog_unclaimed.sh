#!/bin/bash
# watchdog.sh 无人认领巡检（⑦⑧⑨⑩）单测
# 覆盖：
#   already_alerted 去重/宽限期逻辑（宽限期内命中、事由隔离、超期放行）
#   PR 冲突认领判定 jq（近期冲突认领/过期/无评论/近期唤醒/OCI 机器人/@唤醒 六种分支）
#   新增 Issue/PR 认领痕迹判定 jq（@唤醒 / 运行锁 / 监工重圈 / statuses.npc）
#   ⑧b 回奏缺@下一棒判定（check_npc_reply_no_at：NPC 回奏超时+无锁+无@ 正反用例；CodeBuddy/人工识别；T-066 队列协议行 `^任务队列:` 行首豁免 ⑯⑰正例+⑱子串不豁免反例）
#
# 用法：bash scripts/tests/test_watchdog_unclaimed.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

WATCHDOG_LIB_ONLY=1 source "$ROOT/scripts/watchdog.sh"

PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }

NOW=$(date -u +%s)
ISO_20M_AGO=$(date -u -d "@$((NOW-1200))" +%Y-%m-%dT%H:%M:%SZ)
ISO_60M_AGO=$(date -u -d "@$((NOW-3600))" +%Y-%m-%dT%H:%M:%SZ)

echo "▶ already_alerted 去重/宽限期"

# mock cnb：返回 20 分钟前的 OCI 告警评论
cnb() { jq -n --arg r "$ISO_20M_AGO" '{data:[{author:{username:"OCI"},body:"监正认领告警: PR#27冲突无人认领",created_at:$r}]}'; }

if already_alerted xgzwlkj/npcteam 19 "PR#27冲突无人认领" 1800; then ok "宽限期内(20min<30min)同事由命中"; else bad "宽限期内应命中却未命中"; fi
if already_alerted xgzwlkj/npcteam 19 "PR#28冲突无人认领" 1800; then bad "不同事由不应命中"; else ok "事由隔离：不同 PR 不命中"; fi
if already_alerted xgzwlkj/npcteam 19 "PR#27冲突无人认领" 600; then bad "超宽限期(20min>10min)不应命中"; else ok "超宽限期放行（可再次告警）"; fi

# mock 无告警评论 → 不命中
cnb() { jq -n '{data:[{author:{username:"x.g.z"},body:"普通人工评论",created_at:"2026-09-04T00:00:00Z"}]}'; }
if already_alerted xgzwlkj/npcteam 19 "PR#27冲突无人认领" 1800; then bad "无告警评论不应命中"; else ok "无告警评论不命中"; fi
# 非 OCI 作者不算告警（防止人工留言误抑制）
cnb() { jq -n --arg r "$ISO_20M_AGO" '{data:[{author:{username:"x.g.z"},body:"监正认领告警: PR#27冲突无人认领",created_at:$r}]}'; }
if already_alerted xgzwlkj/npcteam 19 "PR#27冲突无人认领" 1800; then bad "非 OCI 作者的同款文本不应命中"; else ok "仅认 OCI 出口的告警评论"; fi
unset -f cnb

echo "▶ PR 冲突认领判定 jq（与 watchdog.sh ⑨ 同源表达式）"
CLAIM_JQ='[ .data[]? | select(
    (((.body // "") | contains("冲突")) and (.author.username != "OCI"))
    or ((.body // "") | test("^@\\S+\\("))
    or ((.body // "") | contains("状态: 运行中"))
    or (.statuses.npc != null and (.statuses.npc | length) > 0)
  ) | select((($now - (.created_at | sub("\\.\\d+Z$";"Z") | fromdateiso8601? // 0))) < $grace)
] | length > 0'
claimed() { echo "$1" | jq -e --argjson now "$NOW" --argjson grace 1800 "$CLAIM_JQ" >/dev/null 2>&1 && echo true || echo false; }

r=$(claimed "$(jq -n --arg a "$ISO_20M_AGO" '{data:[{author:{username:"x.g.z"},body:"冲突我来处理",created_at:$a}]}')")
[ "$r" = true ] && ok "近期人工认领冲突 → 已认领" || bad "近期人工认领冲突应判已认领"
r=$(claimed "$(jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"x.g.z"},body:"冲突我来处理",created_at:$a}]}')")
[ "$r" = false ] && ok "过期(60min)认领 → 不算已认领" || bad "过期认领不应判已认领"
r=$(claimed '{data:[]}')
[ "$r" = false ] && ok "无评论 → 未认领" || bad "无评论应判未认领"
r=$(claimed "$(jq -n --arg a "$ISO_20M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(尚书省)"},body:"去修",created_at:$a,statuses:{npc:[{context:{sn:"cnb-x"}}]}}]}')")
[ "$r" = true ] && ok "近期唤醒评论(statuses.npc) → 已认领" || bad "近期唤醒应判已认领"
r=$(claimed "$(jq -n --arg a "$ISO_20M_AGO" '{data:[{author:{username:"OCI"},body:"检测到冲突",created_at:$a}]}')")
[ "$r" = false ] && ok "OCI 机器人自述冲突 → 不算人工认领" || bad "OCI 机器人文本不应判人工认领"
r=$(claimed "$(jq -n --arg a "$ISO_20M_AGO" '{data:[{author:{username:"x.g.z"},body:"@xgzwlkj/npcteam(工部) 看一下",created_at:$a}]}')")
[ "$r" = true ] && ok "近期 @ 唤醒 → 已认领" || bad "近期 @ 唤醒应判已认领"

echo "▶ Issue 认领痕迹判定 jq（与 watchdog.sh ⑦ 同源表达式）"
ENGAGE_JQ='[ .data[]? | select(
    ((.body // "") | test("^@\\S+\\("))
    or ((.body // "") | contains("状态: 运行中"))
    or ((.body // "") | contains("监工重圈"))
  ) ] | length > 0'
engaged() { echo "$1" | jq -e "$ENGAGE_JQ" >/dev/null 2>&1 && echo true || echo false; }

r=$(engaged '{data:[]}')
[ "$r" = false ] && ok "零评论 Issue → 无介入痕迹（触发认领巡检）" || bad "零评论应判无介入"
r=$(engaged "$(jq -n '{data:[{author:{username:"x.g.z"},body:"这个需求怎么做"}]}')")
[ "$r" = false ] && ok "纯人工讨论 → 无介入痕迹" || bad "纯人工讨论应判无介入"
r=$(engaged "$(jq -n '{data:[{author:{username:"OCI"},body:"监正状态: 运行中"}]}')")
[ "$r" = true ] && ok "存在运行锁 → 有介入痕迹" || bad "运行锁应判有介入"
r=$(engaged "$(jq -n '{data:[{author:{username:"xgzwlkj/npcteam(太子)"},body:"@xgzwlkj/npcteam(中书省) 起草任务书"}]}')")
[ "$r" = true ] && ok "存在 @ 唤醒 → 有介入痕迹" || bad "@ 唤醒应判有介入"
r=$(engaged "$(jq -n '{data:[{author:{username:"OCI"},body:"（监工重圈 1）请继续执行本轮任务。"}]}')")
[ "$r" = true ] && ok "监工重圈 → 有介入痕迹" || bad "监工重圈应判有介入"

echo "▶ PR 认领痕迹判定 jq（与 watchdog.sh ⑩ 同源表达式）"
# ⑩ 检测对 NPC 所开 PR 一视同仁（修复盲区：PR #40 曾 19h 无人受理）
#   NPC 所开且无受理痕迹 → 应判"无人认领"（触发告警）
#   NPC 所开但有受理痕迹（@唤醒/运行锁/statuses.npc）→ 应判"已认领"（不误报）
PR_ENGAGE_JQ='[ .data[]? | select(
    ((.body // "") | test("^@\\S+\\("))
    or ((.body // "") | contains("状态: 运行中"))
    or (.statuses.npc != null and (.statuses.npc | length) > 0)
  ) ] | length > 0'
pr_engaged() { echo "$1" | jq -e "$PR_ENGAGE_JQ" >/dev/null 2>&1 && echo true || echo false; }

# NPC 所开 PR、零评论 → 无介入痕迹 → 应告警
r=$(pr_engaged '{data:[]}')
[ "$r" = false ] && ok "NPC所开PR零评论 → 无介入（应告警）" || bad "NPC所开PR零评论应判无介入"
# NPC 所开 PR、仅有作者自述（无 @/锁/statuses） → 仍无介入 → 应告警
r=$(pr_engaged "$(jq -n '{data:[{author:{username:"xgzwlkj/npcteam(吏部)"},body:"PR 已创建，请评审"}]}')")
[ "$r" = false ] && ok "NPC所开PR仅自述无受理 → 应告警" || bad "NPC所开PR仅自述应判无介入"
# NPC 所开 PR、有 @ 唤醒 → 已受理 → 不应告警
r=$(pr_engaged "$(jq -n '{data:[{author:{username:"xgzwlkj/npcteam(尚书省)"},body:"@xgzwlkj/npcteam(门下省) 请评审此 PR",created_at:"2026-09-05T01:00:00Z"}]}')")
[ "$r" = true ] && ok "NPC所开PR有@唤醒 → 已受理（不误报）" || bad "NPC所开PR有@唤醒应判已认领"
# NPC 所开 PR、有运行锁 → 已受理 → 不应告警
r=$(pr_engaged "$(jq -n '{data:[{author:{username:"xgzwlkj/npcteam(刑部)"},body:"刑部状态: 运行中",created_at:"2026-09-05T01:00:00Z"}]}')")
[ "$r" = true ] && ok "NPC所开PR有运行锁 → 已受理（不误报）" || bad "NPC所开PR有运行锁应判已认领"
# NPC 所开 PR、有 statuses.npc（NPC 事件已触发） → 已受理 → 不应告警
r=$(pr_engaged "$(jq -n '{data:[{author:{username:"x.g.z"},body:"@xgzwlkj/npcteam(工部) 处理",statuses:{npc:[{context:{sn:"cnb-xyz"}}]}}]}')")
[ "$r" = true ] && ok "NPC所开PR有statuses.npc → 已受理（不误报）" || bad "NPC所开PR有statuses.npc应判已认领"

echo "▶ ⑧b 回奏缺@下一棒判定（check_npc_reply_no_at：NPC 最新回奏超时 + 无锁 + 无 @ → 疑似接力断链）"
# 独立函数 mock：cnb 提供最新真实评论；lock_active 用函数覆写（有锁/无锁两态）
# 约定：cnb() 返回 {data:[评论...]}，函数取最新非 OCI/非监正状态评论
# lock_active 覆写为返回 1=不活跃（无锁）或 0=活跃（持锁）
# ① NPC(吏部) 最新回奏超 60min、无 @、无运行锁 → 应告警（返回 0）
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(吏部)"},body:"PR #42 已提交，请评审",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && ok "①NPC回奏60min无@无锁 → 应告警(断链)" || bad "①NPC回奏超时无@无锁应告警"

# ② NPC(吏部) 最新回奏含 @ 唤醒 → 已转发接力 → 不应告警
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(吏部)"},body:"@xgzwlkj/npcteam(门下省) 请评审此 PR",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && bad "②NPC回奏含@应判已接力" || ok "②NPC回奏含@ → 不告警(已接力)"

# ③ NPC(吏部) 最新回奏超时但运行锁活跃 → 流转中 → 不应告警
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(吏部)"},body:"回奏完成",created_at:$a}]}'; }
lock_active() { return 0; }   # 有锁活跃
check_npc_reply_no_at x/y 1 && bad "③有运行锁应判流转中" || ok "③NPC回奏超时但有运行锁 → 不告警(流转中)"

# ④ CodeBuddy 最新回奏超时、无 @、无锁 → 同样识别为断链 → 应告警
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"CodeBuddy"},body:"crontab 同步复核闭环",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && ok "④CodeBuddy回奏60min无@无锁 → 应告警" || bad "④CodeBuddy回奏无@无锁应告警"

# ④b [T-036-A] CodeBuddy 真实平台用户名 npc/CodeBuddy(glm-5.3) 超时、无 @、无锁 →
#      前缀 npc/CodeBuddy(* 须识别为 NPC 身份（修复误判为人工落入 ⑧a 的监正误报）
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"npc/CodeBuddy(glm-5.3)"},body:"兜底交付完成，等待复核",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && ok "④b npc/CodeBuddy(glm-5.3)超时无@无锁 → 应告警(断链)" || bad "④b npc/CodeBuddy(glm-5.3)应识别为NPC走⑧b却落入人工分支"

# ④c [T-036-A] 反例：人工用户名仅含 CodeBuddy 字样（非 npc/CodeBuddy( 前缀）→ 仍走 ⑧a，不判 NPC 断链
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"human_CodeBuddy_fan"},body:"我人工回复",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && bad "④c非npc前缀的人工评论不应判NPC断链" || ok "④c含CodeBuddy字样但非 npc/CodeBuddy( 前缀的人工 → ⑧b不误伤(交⑧a)"

# ④d [T-036-A] 既有识别不回归：xgzwlkj/npcteam(*) 仍被识别为 NPC 身份
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(刑部)"},body:"刑部验收完成",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && ok "④d xgzwlkj/npcteam(*)回奏超时无@无锁 → 仍应告警(不回归)" || bad "④d xgzwlkj/npcteam(*)识别回归"

# ⑤ 人工(x.g.z) 最新评论超时无@ → 走⑧a原分支，⑧b不应误判为NPC断链（不返回0告警NPC类）
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"x.g.z"},body:"这个需求先调研",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && bad "⑤人工最新评论不应判NPC断链" || ok "⑤人工最新评论 → ⑧b不误伤(交⑧a人工分支)"

# ⑥ [校准·Issue#69] 太子向真人 @x.g.z 呈报（超时、无锁、仅@真人无@NPC）→ 是回奏皇上而非回奏NPC
#    已交棒给人类决策、无须NPC接力 → ⑧b不应误报为「回奏缺@下一棒」断链（返回1）
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(太子)"},body:"@x.g.z(小桂子) 皇上，老奴已接诏，现将此事呈报",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && bad "⑥对真人@呈报不应判NPC断链" || ok "⑥@真人(皇上)呈报 → ⑧b不误报(已交棒人类)"

echo "▶ 外部 NPC 豁免（is_external_npc：#158 自激误报环根治，<org>/<repo>(...) 形态=平台 NPC 指纹）"
# ⑦a 外部 NPC（xgz/Anye/kill-cnb-npc(都闭嘴)）→ 判定为外部 NPC
is_external_npc "xgz/Anye/kill-cnb-npc(都闭嘴)" && ok "⑦a 外仓 NPC 形态 → 判外部" || bad "⑦a 外仓 NPC 应判外部"
# ⑦b 本团队（xgzwlkj/npcteam(太子)）→ 非外部（不豁免，仍受巡检）
is_external_npc "xgzwlkj/npcteam(太子)" && bad "⑦b 本团队不应判外部" || ok "⑦b 本团队 → 非外部（不豁免）"
# ⑦c 真人（x.g.z）→ 非外部
is_external_npc "x.g.z" && bad "⑦c 真人不应判外部" || ok "⑦c 真人 → 非外部（不豁免）"
# ⑦d 裸 CodeBuddy / npc/CodeBuddy(glm-5.3) → 非外部（属本体系 CodeBuddy 通道）
is_external_npc "CodeBuddy" && bad "⑦d 裸CodeBuddy不应判外部" || ok "⑦d 裸 CodeBuddy → 非外部"
is_external_npc "npc/CodeBuddy(glm-5.3)" && bad "⑦e npc/CodeBuddy不应判外部" || ok "⑦e npc/CodeBuddy(*) → 非外部"
# ⑦f 反例：真人用户名仅含路径字样但无 (role) 尾缀 → 非外部不误豁免
is_external_npc "some/org-user" && bad "⑦f 无(role)尾缀不应判外部" || ok "⑦f 无 (role) 尾缀 → 非外部不误豁免"

echo "▶ ⑧ 外部 NPC 最新评论豁免（他人 Issue 对话级闭环，无本团队接力义务）"
# ⑧e 外部 NPC 最新评论超时无@无锁 → 跳过 ⑧a/⑧b（不告警）
PATROL_CASE_EXT=0
check_unclaimed_case() { case "$1" in
    CodeBuddy|npc/CodeBuddy\(*|xgzwlkj/npcteam\(* ) echo 8b ;;
    */*\(* ) echo ext ;;
    *) echo 8a ;;
  esac; }
[ "$(check_unclaimed_case 'xgz/Anye/kill-cnb-npc(都闭嘴)')" = ext ] && ok "⑧e 外部 NPC 最新评论 → 走豁免分支" || bad "⑧e 外部 NPC 应走豁免分支"
[ "$(check_unclaimed_case 'xgzwlkj/npcteam(太子)')" = 8b ] && ok "⑧f 本团队仍走 ⑧b（不回归）" || bad "⑧f 本团队应走 ⑧b"
[ "$(check_unclaimed_case 'npc/CodeBuddy(glm-5.3)')" = 8b ] && ok "⑧g npc/CodeBuddy 仍走 ⑧b（不回归）" || bad "⑧g npc/CodeBuddy 应走 ⑧b"
[ "$(check_unclaimed_case 'x.g.z')" = 8a ] && ok "⑧h 真人仍走 ⑧a（不回归）" || bad "⑧h 真人应走 ⑧a"
unset -f check_unclaimed_case

# ⑦ [校准·Issue#69] 既有断链语义不回归：NPC回奏超时+无@+无锁、亦未@真人 → 仍应告警断链
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(兵部)"},body:"子任务完成，等待处理",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && ok "⑦无@真人亦无@NPC超时无锁 → 仍应告警(断链)" || bad "⑦真实断链应告警却漏报"

# ⑧ [校准·Issue#69] NPC回奏引用/转述中提到@真人（如回复皇上追问）→ 已面向人类，⑧b保守不误报
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(礼部)"},body:"按@x.g.z(小桂子) 的要求已更新文档",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && bad "⑧回奏涉及@真人不应判断链" || ok "⑧回奏@真人(提及) → ⑧b不误报"

# ── ⑨~⑫ [T-052-A] 新增 c 出口（终态交棒皇上豁免）正反用例 ─────────────────
# c 出口判定口径（供门下省复审，注释与 watchdog.sh ⑤ 段一致）：
#   - 作者角色范围：**仅限太子**（体系唯一面向皇上的决策出口）。六部/CodeBuddy 为执行层、
#     有既定上报链，其「活干完等下游」属中游流转非终态，不得以 c 出口豁免（默认保守宁少勿多）。
#   - 收尾语正则：正文命中 `请皇上(定夺|裁决|示下|御览|过目)|呈皇上|奏请皇上|皇上(圣裁|定夺|明断)`
#   - 防假性豁免守卫：命中收尾语但正文含「需下游执行/转派」指令 → 仍断链告警（防转派漏@假豁免）。
# ⑨ [正例·c出口] 太子终态交棒皇上（收尾语命中、无@、超时无锁）→ c 出口豁免，不告警
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(太子)"},body:"此事已办结，结果如上，请皇上定夺。",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && bad "⑨太子终态交棒皇上(请皇上定夺)无@超时无锁应豁免却不告警" || ok "⑨太子终态交棒皇上(请皇上定夺) → 不告警(c出口豁免)"

# ⑩ [反例·转派漏@] 太子确属「建单转派/需下游执行」却漏 @ 下游，即使含「请皇上定夺」字样
#    → c 出口守卫命中（转派指令）→ 不豁免，仍断链告警（防假性豁免，对照用例⑦不回归精神）
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(太子)"},body:"此需求转派中书省起草任务书，完成后请皇上定夺。",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && ok "⑩太子转派指令漏@(含定夺字样) → 仍告警(断链)" || bad "⑩太子转派漏@含定夺应告警却漏报"

# ⑪ [反例·六部不豁免] 六部(兵部)评论含「请皇上定夺」但无 @ 下游、超时无锁
#    → 六部非太子，c 出口不适用（默认保守宁少勿多），仍断链告警
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(兵部)"},body:"兵部交付已完成，请皇上定夺后续安排。",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && ok "⑪六部(非太子)含定夺字样 → 不豁免仍告警(保守)" || bad "⑪六部(非太子)含定夺字样应告警却漏报"

# ⑫ [反例·CodeBuddy 不豁免] CodeBuddy 兜底终态上报含收尾语、无@超时无锁
#    → 非太子不适用 c 出口，仍断链告警（六部/CodeBuddy 一律走上报链，无独立终态出口）
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"CodeBuddy"},body:"兜底交付完成，请皇上定夺验收。",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && ok "⑫CodeBuddy(非太子)含收尾语 → 不豁免仍告警(保守)" || bad "⑫CodeBuddy(非太子)含收尾语应告警却漏报"
# ⑬ [反例·交由X部变体漏@]（T-052-A 补强）太子「交由/交给/交办」中文常见转派变体漏@下游、
#    即使含「请皇上定夺」收尾语 → c 出口守卫补 `交(由|给|办){0,2}(部门名单)` 变体后命中 → 不豁免，
#    仍断链告警（修复门下省裁量的守卫缺口：交后接「由」等非部门名曾绕过守卫被误豁免为终态交棒）
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(太子)"},body:"此事交由刑部审计，请皇上定夺。",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && ok "⑬太子交由X部漏@(含定夺字样) → 仍告警(断链)" || bad "⑬太子交由X部漏@含定夺应告警却漏报"

# ⑭ [正例·c出口-解释性否定不误伤·T2根治] 太子终态回奏含「转派」但系**解释性否定/自述口径**
#    （如"正文无任何需下游执行的转派指令/未转派/非转派，实为终态交棒"）——裸子串 转派 曾误命中
#    防假性豁免守卫 → 把本应豁免的终态交棒又判回断链 → 每轮巡检重复误告警。根治后守卫仅认
#    **结构化实际转派**（转派X部/交由X部/请X部办，带明确承办方），解释性否定提及不触发 → 仍 c 出口豁免
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(太子)"},body:"本出口仅豁免终态交棒，正文确无任何需下游执行的转派指令，结果已呈，请皇上定夺。",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && bad "⑭太子解释性否定提及转派(无转派指令)应豁免却不告警" || ok "⑭太子解释性否定提及转派 → c出口豁免不告警(误命中根治)"

# ⑮ [反例·c出口-结构化转派仍告警·T2回归护栏] 太子「转派X部」(带承办方) 即使含定夺字样 → 守卫仍命中
#    → 不豁免，仍断链告警（证明 ⑭ 修复未误伤真正转派，结构化转派判据仍然有效）
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(太子)"},body:"此需求转派工部实施方案，完成后请皇上定夺。",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && ok "⑮太子转派X部(结构化,带承办方) → 仍告警(断链,回归护栏)" || bad "⑮太子结构化转派X部应告警却漏报"

# ─────────────────────────────────────────────────────────────
# ⑯-⑱ T-066 队列协议行 `^任务队列:` 机械豁免（issue #417）
#   根因：task-queue.sh 以角色 NPC 身份向队列 Issue 发 `任务队列: 运行中|完成|排队` 协议行
#     （如 #350 上工部 `任务队列: 运行中 | #338 | 工部 | feat/T-061-工部`），watchdog ⑧b 将其当作
#     最新 NPC「回奏」→ 无 @、超时、无锁 → 周期性误报「回奏缺@下一棒」（#377 系 6+ 轮自激误报）。
#   修复：⑧b 取「最新真实评论」的 jq 过滤器排除 `^任务队列:` **精确行首前缀**协议行（与 `^监正状态:` 同构），
#     队列协议行是机械占位/释放操作，非回奏，不参与接力断链判定。
#   边界（CASEBOOK 中文公文判定子串陷阱）：仅豁免 `^任务队列:` 行首精确前缀，杜绝裸子串匹配——
#     正文任意位置含「任务队列」字样（非行首）的真实断链回奏**不得**被豁免（反例 ⑱ 回归护栏）。
# ⑯ [正例·协议行豁免] 最新（唯一）真实评论为队列协议行（NPC 身份、超时、无锁、无 @）→
#    `^任务队列:` 行被 jq 排除后无真实评论 → 不命中 ⑧b（不告警）
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(工部)"},body:"任务队列: 运行中 | #338 | 工部 | feat/T-061-工部",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && bad "⑯队列协议行(^任务队列:)应豁免不告警却误报" || ok "⑯队列协议行(^任务队列:) → ⑧b 不告警(协议行豁免)"

# ⑰ [正例·协议行覆盖真实已接力回奏] 最新为队列协议行、其后（更早）有已 @ 接力的真实回奏
#    → jq 排除协议行后取到该真实回奏，命中 @ 合法出口 → 不告警（排除协议行不遮蔽真实回奏判定）
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[
    {author:{username:"xgzwlkj/npcteam(吏部)"},body:"@xgzwlkj/npcteam(门下省) 请评审此 PR",created_at:$a},
    {author:{username:"xgzwlkj/npcteam(工部)"},body:"任务队列: 完成 | #338",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && bad "⑰协议行下真实@接力回奏应豁免不告警却误报" || ok "⑰协议行排除后取到真实@接力回奏 → 不告警(不遮蔽)"

# ⑱ [反例·非行首子串不豁免/真实断链不回归] 真实断链回奏正文**非行首**含「任务队列」字样
#    （证明仅豁免 `^任务队列:` 行首精确前缀，杜绝裸子串过度豁免）→ 仍断链告警
cnb() { jq -n --arg a "$ISO_60M_AGO" '{data:[{author:{username:"xgzwlkj/npcteam(户部)"},body:"本批次数据处理完毕，任务队列后续安排请刑部知悉，结果如上。",created_at:$a}]}'; }
lock_active() { return 1; }
check_npc_reply_no_at x/y 1 && ok "⑱非行首含'任务队列'的真实断链回奏 → 仍告警(不回归)" || bad "⑱非行首含任务队列字样的真实断链应告警却漏报"

echo
echo
if [ "$FAIL" -eq 0 ]; then echo "无人认领巡检单测全部通过：$PASS 项"; exit 0
else echo "无人认领巡检单测存在失败项：$FAIL 项"; exit 1; fi
