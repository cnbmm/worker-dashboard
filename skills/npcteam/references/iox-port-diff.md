# i.o/x → npcteam 移植对照（Issue #333 · 第 4 轮学习）

> 侦察范围：i.o/x 83 提交 / 11 Issue 全评论区 / 43 PR 评论区 / 三件套 /
> 14 个 `.codebuddy/skills/` 能力包 / CHANGELOG 47KB。
> 处置原则：**只搬本仓没有且不与本仓治理冲突的**；本仓更优/重复/治理冲突的一律不搬并记理由。

## 一、已移植（本 PR 落地）

| # | i.o/x 来源 | 本仓缺口 | 落地形态 |
|---|---|---|---|
| 1 | 10 角色 prompt `<expert_enhance>` 专家增强启发块（PR #43，源 borghei/Claude-Skills T1） | 本仓角色 prompt 只有「铁律」，无职责相关方法论启发 | `.cnb/settings.yml` 13 角色各加 `<expert_enhance>` 块 |
| 2 | §6.5 任务分级与编成路由 + `task-triage` 能力包（PR #40） | 本仓不分任务大小，一律整套三省六部，小任务烧评论预算 | 新增 `skills/npcteam/references/task-triage.md` + AGENTS §九点六 |
| 3 | §11.4 学思闭环（Learn-Think Loop，PR #38） | 本仓只「学」（采集沉淀），无「思」（批判内省/回炉求证） | `docs/spec/agent/taishiling.md` 增 §五 学思闭环 |
| 4 | 派单即给 eval criteria（尚书令 expert_enhance） | 本仓诏令有验收清单，但派发方未强制「何时算完成」判据 | `docs/spec/agent/shangshu.md` §三 增派单 eval criteria |
| 5 | `.cnb.yml` PR 安全网 `failStages` 构建失败自愈（PR #54） | 本仓 PR 流水线失败只红，无自动拉起修复（docs/metrics 已记「待立项」） | `.cnb/npc.yml` `$` 下 PR job 加 `failStages` |
| 6 | system-sanity 体系配置一致性守护（PR #33） | 本仓 check-config.sh 只查角色名/语法，不查「能力包↔角色↔总纲引用」漂移 | `scripts/check-config.sh` 增 §7 交叉一致性自检 |

## 一之二、第 5 轮增量移植（本 PR 追加 · 2026-09-07）

> 基线：第 4 轮时 i.o/x 最新为 `9a11311`。本轮扫描到 PR #55 / #57 / #58 / #59 / #60，
> 并采纳 i.o/x 中书令跨仓协侦回评（本仓 Issue #333）的源侧指认。

| # | i.o/x 来源 | 本仓缺口（实测） | 落地形态 |
|---|---|---|---|
| 7 | PR #54-A 评论触发不分场景（为缺 `pull_request.comment@npc` 的三角色补齐） | 本仓 `.cnb/npc.yml` 13 角色中**只有太史令独缺** `pull_request.comment@npc`（`yaml` 解析实测），PR 上 @ 太史令只能走 `$` 兜底 | 补齐该行 + `check-config.sh` 增 §7.4「角色评论双事件齐全」守护 + 独立单测 `test_check_config_dual_event.sh`（3 例全绿，含负向实测） |
| 8 | PR #58 Auto-Close 两道互补约束中的**防呆锁**：唯一 open 入口禁止关闭 | 本仓 `handover.md` 只有「续接后立即关旧档」，无「关之前数 open 数」；`AGENTS.md` 全文 grep「唯一 open 入口 / 防呆」零命中 | `docs/spec/agent/shangshu.md` §五点五第 2 条 + `docs/spec/shared/handover.md` §四，统一为「先建新 → 确认 `total`≥2 → 再关旧」 |
| 9 | PR #37 / #TASK-EVOLVE-IDX 技能索引「有进有出」治理 | 本仓 `docs/casebook/skillhub-index.md` 有 2 条标「待验证」，与 §13.3 治理要求不符 | GitHub API 实测核验收口：`f/awesome-chatgpt-prompts` 已 301 更名至 `f/prompts.chat`（★169,542）；`PlexPt/…zh` ★62,093 最近 push 2026-04-28 标注维护放缓；「待验证」字样清零 |

### 第 5 轮新增不搬（补记）

| i.o/x 项 | 不搬理由 |
|---|---|
| PR #55 Anti-Stall「中书令主动轮询补触发自动合并」 | 本仓合并权在三权分立下归「门下省准 → CodeBuddy 获皇上授权执行」，且 `task-queue.sh` 串行闸门本身即防并发；照搬「调度者自轮询自合并」会绕开红线 2。**改法：只取「轮询发现」的一半**——由监正巡检（合并权持有者之外的第三方）做「质量门已全过却久未合并」的只读告警并指名合并权持有者，**监正自身绝不执行 merge** |
| PR #55 Anti-Stall「中书令主动轮询补触发自动合并」（**第 6 轮推进：折中形态已落地**） | 上表「改法」已于第 6 轮落地为 `docs/spec/agent/censor.md` **巡检项 14（合并停摆）** + `scripts/watchdog.sh` `pr_gate_passed_at` / `pr_has_merge_action` / `check_merge_stall` 三函数 + patrol 新增 ⑭ 分支 + 汇总行「合并停摆=N」+ 单测 `scripts/tests/test_watchdog_merge_stall.sh`（21 例）；**仍不搬原形态的「自动 merge」**，监正实现层零 `merge` 调用，红线 2 不受影响 |

| PR #57/#59 Auto-Close「自动关单任务台账 Issue」 | 本仓收口为尚书省**人工**关派发子 issue（`shangshu.md` §五点五），且已有「回评一句收口确认」防误报闭环；NPC 自动关会弱化「人确认后才闭环」这一层。**只搬与其耦合最弱的一半：防呆锁（≥1 open 入口）**，不搬自动关本身 |
| PR #60 AGENTS.md 体量治理一期施工（§五/§十二措辞压缩） | 本仓 AGENTS.md 实测 26KB，远离 §13.1 的 40KB 软阈值，**无体量压力**；其治理判据（B1「删掉这行会否致错」、强调多条则皆不突出）与本仓 AGENTS.md §13.3 退役口径同源，无新增信息，无需另立章节 |

## 二、不移植（记理由，防后续轮次重复提案）

| i.o/x 项 | 不搬理由 |
|---|---|
| 自动合并闭环（中书令唯一合并权 + 多轮状态机） | 与本仓红线 2（门下省未准禁合并）/ 三权分立冲突；Issue #83 第 2 轮已明确不学 |
| 取消 80 轮对话上限 | 本仓本无轮次上限（90/100 是平台评论硬限，非轮次） |
| 分层台账（总纲 Issue + N 单任务台账 Issue） | 本仓 TRACK.md 台账 + 队列 Issue #322 已更细；台账 Issue #292 已承重 |
| 场景化提示词路由（scenario-prompt-router，12 场景库） | 本仓是 NPC 协作框架仓，无终端内容产出场景；引入会稀释核心 |
| 跨根组织三通道调兵（api_trigger 调兵令） | 本仓是该机制**实弹上游**（i.o/x §14.4 明引 npcteam 三仓验证）；本仓统一走 `post_issue_comment.sh` |
| plugin-paradigm / orchestration-ledger / agenda-rollover 等 11 个能力包 | 与本仓 skills/npcteam + project-relay + 监正巡检 + task-queue.sh 覆盖重叠 |
| README「参考项目」鸣谢章节 | 纯礼节，无机制价值（第 3 轮已判不搬） |
| 模型代际勘误（Kimi K3/GLM-5/DeepSeek V4） | 属其案例库内容更新，非机制；本仓技能索引已含同类来源 |


## 一之三、第 7 轮：**Issue #389 改造包 A/B/C/D 全量落地**（2026-09-08 一手读取源仓 commit `0ac2279`）

> 皇上旨意：太史令差距清单（4 点 + 12 项新增量）**全部排期搬过来改造，并做好学习沉淀**。
> 本轮由 CodeBuddy 协同太史令承做，源仓一手读取（`cnb git get-raw`：`AGENTS.md` 65KB /
> `KNOWLEDGE-MAP.md` / `casebook/classics-philosophy.md` / `casebook/regulatory-notes.md` /
> `.codebuddy/skills/README.md`），逐条确认落点后实施。

| # | 差距点 | 落地形态（本仓真源） | 状态 |
|---|---|---|---|
| A-1 | 交付前三省自检 | `.cnb/settings.yml` **13 角色 prompt 各加 `<self_check>` 块**（人设唯一真源 §一）：复发旧错/未验证断言/新坑沉淀/时间戳去 Z 四问 | ✅ 已落地（check-config 全绿，13/13 实测） |
| A-2 | 显式 DoD 节 | `AGENTS.md` **§11.8 完成定义（11 条）**——验收逐条/清单防篡改/L-XL 硬阈值/自评非证据/质量门/白名单/台账同步/沉淀/回放/三省自检/复发审计 | ✅ 已落地（挂 §11 子节，避开 Ask First 第 8 项「新增顶层章节编号」） |
| A-3 | 复发审计责任化 | `AGENTS.md` §11.4 复发审计条补「责任化落点」+ 门下省审核清单**第 13 项** + DoD 第 11 条 | ✅ 已落地 |
| B-1 | 断点根治 | ① `taishiling.md` **§五点一 提案必带裁决唤醒**（@ 唯一决策方，红线 5 走脚本）；② `censor.md` **巡检项 16 进化提案待裁决** + 阈值 `PROPOSAL_PENDING_MIN=30min` | ✅ 已落地（巡检项 16 为文档口径，脚本检测未实现已显式注明） |
| B-2 | 11 条中华典籍守则 | `AGENTS.md` **§11.9**（一行结论速查）+ `docs/spec/shared/classics-principles.md`（学思四问/对照互补/原文锚点详释，本地化改写 4 处口径） | ✅ 已落地 |
| C-1 | KNOWLEDGE-MAP | 新设 **`docs/KNOWLEDGE-MAP.md`**（六节：总纲/案例库/角色规范/能力包/外部沉淀/运行时资产） | ✅ 已落地 |
| C-2 | 判据成文强化 | 门下省审核清单**新增第 10~14 项**（自评非证据/清单防篡改/L-XL 硬阈值/复发审计/三省自检）；尚书省 **§三 4.1.1 工序式契约**（L/XL 施工方案三要素预审）+ **4.1.2 验收清单防篡改** | ✅ 已落地 |
| C-3 | 简洁≠限字数 | `AGENTS.md` **§11.10** 表达口径（要点化≠硬限字数，附 Anthropic 2026-04-23 postmortem T0 来源） | ✅ 已落地 |
| C-3b | 机制陈旧度审计双问 | `AGENTS.md` **§13.2 第四类可退役对象**：护栏/机制陈旧 + **双问判据**（还防得住吗 / 有无该补未补）+ 本仓 6 类核心护栏首跑「全维持」结论 | ✅ 已落地 |
| C-3c | 快照裁剪档位 | `handover.md` **§三点五**：锚点全量 + 过程按需，N=0/1/2 三档 | ✅ 已落地 |
| C-4 | regulatory-notes 详注卷 | **评估结论：不另立卷**——本仓 `CASEBOOK.md` + `docs/casebook/` 8 分册 + `docs/reference/` 已承载「踩坑经验」与「外部学习」，总纲条款的「机制演进注记」体量尚小（§11 各子节自带「为什么」导语），**维持分散承载，新增注记就写入对应章节导语**；待主纲逼近 §13.1 软阈值（40KB）再由太史令评估立卷 | ⚠️ 评估不搬（理由已记，防重复提案） |
| D | 13 能力包 + plugin-paradigm | **评估结论：不整套引进**（见下「第 7 轮新增不搬」）；本仓 `skills/` 2 包 + 监正巡检 + `task-queue.sh` + `check-config.sh` 已覆盖；本轮**补映射表**让后续轮次一眼看清「哪些已就位、哪些是差异」 | ⚠️ 评估不搬（映射表已入 KNOWLEDGE-MAP §四） |

### 第 7 轮新增不搬（补记 · 防后续轮次重复提案）

| i.o/x 项 | 不搬理由 |
|---|---|
| `casebook/regulatory-notes.md` 治理详注卷（整卷引进） | 本仓主纲体量无压力（AGENTS.md ~30KB，远低于 §13.1 软阈值 40KB），条款注记尚未膨胀到需要独立成卷；强行立卷会新增一层指针、提高查找成本。**触发条件**（写入本案）：主纲逼近 40KB 软阈值时由太史令重评估 |
| 13 个 `.codebuddy/skills/` 能力包整套引进 | 与 `skills/npcteam`（角色召唤/评论预算）+ `skills/project-relay`（接手/交棒）+ 监正 15 项巡检 + `task-queue.sh` + `check-config.sh` 覆盖重叠；且本仓 `docs/spec/agent/*.md` 13 份角色规范已是「每角色一份可精读正文」，比能力包更贴合三权分立公文体系。**只取其中 `task-triage`（第 4 轮已搬）、`system-sanity` 思想（第 4 轮已落地为 check-config §7）两条已消化的** |
| `plugin-paradigm` 能力接缝/插件契约 | 本仓技能是「给 NPC 读的方法文档」，无运行时插件加载/卸载/依赖声明机制；引入契约规范无对应实现对象，属无的放矢 |
| `scenario-prompt-router` 12 场景库 | 第 4 轮已判不搬（本仓无终端内容产出场景），本轮重申 |
| `orchestration-ledger` 全局编排台账 | 本仓 `TRACK.md` + 台账 Issue + 队列 Issue 分担，且监正每 5 分钟巡检已承担「在途扫描」 |
| `agenda-rollover` 评论配额滚动续接 | 本仓 `handover.md` + `comment-budget-handover` 分册 + 监正巡检项 5 已覆盖，本轮补「快照裁剪 N 档」即其增量 |
| `memory-culture` 经验沉淀/复发审计 | 本仓 `taishiling.md` 四大职责 + §11.4 + §13.2 已覆盖 |
| `plan-gate-review` 规划评估门 | 本仓门下省审核清单 + 刑部判词 + DoD §11.8 已覆盖 |
| `research-first-implement` | 本仓 §11.6 自主研究优先已覆盖 |
| `dependency-env-secure` / `deploy-health-rollback` | 本仓无应用交付场景（纯 shell/markdown 框架仓），户部/兵部规范已含环境与安全红线 |
| `docs-spec-sync` 文档同步守门 | 本仓礼部 `rites.md` + §13.1 grep 全文核验已覆盖 |
| KNOWLEDGE-MAP 的「源仓章节号」直引 | 本仓章节编号与源仓不同源（如源仓 §12.1 典籍守则 → 本仓 §11.9；源仓 §15.3 → 本仓 §13.2），**本仓文档一律写本仓章节号**，源仓号仅在括号内标注以便回查 |
