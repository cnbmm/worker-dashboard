# CASEBOOK.md — 三省六部案例册（Common Pitfalls 速查 · 唯一事实源）

> 本文件是本仓**固化经验库的唯一事实源**（借鉴 `i.o/x` CASEBOOK 拆册机制，Issue #83 第 2 轮学习落地）。
> 拆册理由：案例是唯一会持续无脑累积、且不需每次全量精读的内容；留在 AGENTS.md / TRACK.md
> 会让主纲随经验膨胀、稀释核心规则（lost-in-the-middle）。TRACK.md 只记任务台账，
> 坑点结论一律沉淀到本文件体系。
>
> - **谁回放**：所有角色开工前（AGENTS.md §11.4 开工先回放）——回放本任务**同领域**分册
>   （见下「领域路由表」），不复发已知旧错；
> - **谁沉淀**：任何角色踩新坑/得新解法，按文末【经验卡】格式在回奏中附一条（不沉淀不视为完成），
>   由礼部/CodeBuddy 校验后固化入对应领域分册；
> - **退役**：条目已常识化 / 已过时 / 已内化进脚本或规范时移入对应分册末尾归档区（见"体量治理"）。

## 当前体量

- 主入口：< 2 KB（本文件）；**案例明细已按领域拆入 `docs/casebook/` 8 分册**（AGENTS.md §13.1）。
- 分册条目合计：**84 案例条目 + 10 技能索引 = 94 条**（分册行级实测：13+7+14+24+6+13+7 = 84，含 #318 基线落地 +1、Issue #305 任务队列根治 +2、#321/#322 重复建单 +1、main 侧评论预算队列协议行豁免补登 +1、Issue #333 第 4 轮 i.o/x 移植 3 坑、第 5 轮 4 坑、**第 6 轮 1 坑（中文公文判定子串陷阱）**、Issue #338 / T-061 术语一致性回放 +1（自动解冲↔自动解冲突，防 #348 型回归）、Issue #338 / T-062 收口断链巡检项 15 +1（自维护收口信号，防全仓 body 反查不可行坑））、Issue #368 第 2 轮礼部 B1 复查登记沉淀 +2（⑧b 守卫否定语境误命中入 pipeline-scripts、队列挂载点已关闭/超硬限闸门静默失效入 comment-budget-handover，对应 T-064/T-065）、Issue #368 / T-065 后续吏部自建 TRACK 续接登记静默等巡检兜底（PR #390 训责复盘 +1，入 commit-review，勿把「登记完」当「交付完」）、Issue #379 重派发未先实测在途产出致双胞胎 PR 事故（皇上判 75min 崩溃为严重事故防复发，入 pr-conflict-merge +1，主责尚书省/次责礼部）、Issue #389 第 7 轮 i.o/x 全量移植 3 坑（搬声明不搬落点 / 章节号直引悬空 / 能力包整套复制，入 external-skill-borrow，计数 4→7）、Issue #389 第 7 轮 PR #397 门下省封驳 4 处自洽性硬伤（真源与正文指针编号/问数漂移，入 docs-refactor +1，计数 5→6）、Issue #398 复核时点快照（复核他人审查报告须先取 PR 最新 head 实测，防时间截面滞后误报「已修复为未修」，入 commit-review +1，计数 12→13）、Issue #430 全团队接入 hy4-preview 换模型落点（自定义 NPC 换模型改 npc:go options.model 而非 role 名、勿照抄官方仓 `${CNB_NPC_NAME}`，入 platform-npc-trigger-permission +1，计数 12→13））。
- **另有仓内自产分册** `docs/casebook/frontend.md`（前端专册，2026-09-12 由 10 张增至 18 张，2026-09-14 增至 **21 张**，均来源仓内实战：新增 #11 字段名+值组合式规则永远匹配不到 / #12 假绿三兄弟 0条·取不到数·分母为0 / #13 只读模块零写动作需源码+行为双证，来源 Issue #25 G1 缺口巡检实战；#14 对象字面量合并词条表会踩 TS1117 / #15 未知取值静默回落默认值是状态映射表隐形地雷，来源 Issue #30 工作流 CRUD 收口实战；#16「无活动」是负信号不能直接当判定依据，来源 Issue #29 H4 卡点时钟实战；#17 验收脚本别把「运行环境差异」变成「验收不通过」，来源 PR #33 CI 未通过复盘；**#18 `Card title` 里的 `Space` 被 flex 压到单字符宽致长文本逐字竖排（父链每层 flex item 的 min-width 与 word-break 都要查）**，来源 Issue #9 工人名竖排 bug 修复；**#19 验收夹具写死绝对时间戳 = 测试随真实时间腐烂（time-rotted test，`截至现在的窗口`类断言夹具必须相对当前时刻生成）**，来源 Issue #8 接单实测）。
- 计数口径（防再虚报，Issue #337 实测校准）：**数据条目 = 该分册 `|` 行总数 − 表头 − 分隔行**；多表格分册取全部表格合计。改动后必须与本路由表、分册自声明三处一致。
- **阈值：任一分册 > ~16 KB 触发评估 / 超主入口 ~24 KB 必须再治理。**

## 领域路由表（坑点回放入口 · 按领域索引到分册）

> 开工先回放**本任务同领域分册**；添加新坑点先定位到对应分册，勿在下方计数处另列条目。
> 每条分册的条目数须与分册实际内容一致（防导语计数漏改旧错复发）。

| 领域分册（`docs/casebook/`） | 坑点速查（案例条目） | 技能索引（SkillHub） | 对应案例区 |
|---|---|---|---|
| [`platform-npc-trigger-permission.md`](docs/casebook/platform-npc-trigger-permission.md) | 13 条 | — | 平台机制 · NPC 触发与权限 |
| [`pr-conflict-merge.md`](docs/casebook/pr-conflict-merge.md) | 7 条 | — | 多 PR 冲突与解冲 |
| [`comment-budget-handover.md`](docs/casebook/comment-budget-handover.md) | 14 条 | — | 评论数与续接 |
| [`pipeline-scripts.md`](docs/casebook/pipeline-scripts.md) | 24 条 | — | 流水线与脚本 |
| [`docs-refactor.md`](docs/casebook/docs-refactor.md) | 6 条 | — | 文档与机制重构 |
| [`commit-review.md`](docs/casebook/commit-review.md) | 13 条 | — | 提交与评审 |
| [`external-skill-borrow.md`](docs/casebook/external-skill-borrow.md) | 7 条 | — | 外部技能借入 |
| [`skillhub-index.md`](docs/casebook/skillhub-index.md) | — | 10 条 | 技能索引区 |
| **合计** | **84 条** | **10 条** | — |

## 技能索引区（SkillHub Index · 对应 AGENTS.md §11.7）

已拆入分册 [`docs/casebook/skillhub-index.md`](docs/casebook/skillhub-index.md)。
用途/维护/使用纪律见该分册头部。

## 【经验卡】沉淀格式（回奏内附，一行一经验）

```markdown
【经验卡】领域：<platform-npc-trigger-permission / pr-conflict-merge / comment-budget-handover / pipeline-scripts / docs-refactor / commit-review / external-skill-borrow / skillhub-index>
- 场景：<什么任务/什么现象触发的>
- 坑点：<具体踩了什么坑，越具体越好>
- 解法（已验证）：<现行有效的做法/配置/写法>
- 来源：<任务 T-xxx / Issue #n / 外部 URL>
- 建议并入：<docs/casebook/<领域>.md 哪一行，或哪个角色规范>
```

## 体量治理

- 案例明细按领域存 `docs/casebook/<领域>.md`（8 分册）；主入口本文件只留路由表 + 通用规范。
- **分册治理**：任一分册超 **16 KB** 触发评估：① 同领域条目合并（一行多坑）；② 进一步细分册；
  ③ 退役三类条目——**已常识化**（长期未再踩）/ **已过时**（平台已改，解法失效）/ **已内化**
  （固化进脚本或角色规范自检项），退役条目移入该分册归档区并注明原因与日期。
- 退役前确认"确实不再踩"；每次退役在 TRACK.md 记一行（条目/原因/去向/日期）。
- 拆册/归档后同步本文件路由表条目数与 §〇 导航（防漏改旧落点，见 `docs/casebook/docs-refactor.md` 旧错）。
