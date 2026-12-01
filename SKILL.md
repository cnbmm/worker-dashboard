---
name: npcteam
description: 三省六部 · NPC 团队召唤与协作规范——按正确 @ 语法召唤 npcteam 仓库下的 13 个 NPC 角色（太子/中书省/门下省/尚书省/六部/监正/CodeBuddy/太史令），遵循 @ 纪律、工作模式权限语义与评论预算约束
---

# 三省六部 · NPC 团队召唤与协作

外部 Agent（用户 / 其他 NPC / 外部系统）如何**规范地**召唤并协作 `xgzwlkj/npcteam` 仓库下的 13 个 NPC 角色。

> 唯一事实源：本仓库 `AGENTS.md`（总纲）、`docs/spec/shared/at-discipline.md`（@ 纪律）、
> `.cnb/settings.yml`（13 角色注册与召唤格式）、`docs/spec/ci/README.md`（三种唤醒入口）。
> 本文档是**使用方手册**：只讲"怎么调"，不复制人设、不绕过质量门、不发明新口径。
> 若本文档与上述任一真源冲突，以真源为准。

## 概念澄清

- 本仓库的 **NPC = AI 自动化角色**（同 CNB 平台语境），非游戏概念。
- 目标仓库：`xgzwlkj/npcteam`。全仓库 **13 个角色**（`太子/中书省/门下省/尚书省/吏部/户部/礼部/兵部/刑部/工部/监正/CodeBuddy/太史令`），
  角色名精确字符匹配（见 `.cnb/settings.yml` 的 `npc.roles[].name`）。

## 快速开始（召唤一个 NPC）

在 Issue 或 PR 评论中召唤，`@` 必须**独立成段**（放在段首，前后空行），格式：

```
@{slug}({name}) 任务描述
```

- `slug` = NPC 所属仓库路径（跨仓库调用必须带，本仓库场景为 `xgzwlkj/npcteam`）
- `name` = 角色名（与 `.cnb/settings.yml` 完全一致）

示例（用户在本仓库召唤太子）：

```
@xgzwlkj/npcteam(太子) 帮我看一下这个需求
```

召唤成功后，太子会按职责分拣：闲聊直回、任务型建单转中书省、按需主动拉起其余角色。

> **开工前置检查（Issue #318 强制）**：所有 NPC 角色接单前须过 `AGENTS.md` §11.5
> 六条基线自检（先阅读再修改 / 最小变更 / 高危先问 / 实测为准 / 随产随发 / 开工两查+任务 Issue 先行），
> 建任何 Issue/PR 前须按 `docs/spec/shared/pre-flight-checklist.md` 六问逐条前置检查并留痕；
> 未过前置检查的产出，门下省可封驳。

## 召唤语法与 @ 纪律（五条铁律）

1. **格式**：`@{slug}({name})`。`@` + 仓库 slug + `(` + 角色名 + `)`。
   角色名**精确匹配**，区分大小写与全角/半角。
2. **`@` 必须独立成段**——放在列表项、引用块、代码块、折叠块、表格中**不会触发**（静默失效）。
   `@` 前后要有空行，确保它独占一段。
3. **反引号 = 纯提及不召唤**：仅想提及某角色（如"`@npcteam(门下省)` 已给出意见"）时，
   用反引号 `` `@npcteam(门下省)` `` 包裹，只作文本、不触发流水线。禁止为寒暄/致谢/汇报/恢复对话而直接 `@`。
4. **单次 ≤9 个、目标唯一**：单条评论一次只 `@` 一个角色（目标唯一）；平台单次最多触发 10 个 NPC 事件，
   本体系纪律要求**一次只召唤一个**、分批召唤；跨角色转派由 NPC 内部走 `scripts/post_issue_comment.sh` 完成。
5. **禁止手工评论 `@` 转派下游**：NPC 之间的转派必须走 `scripts/post_issue_comment.sh`
   （内置 `work_mode: true`）。手工 `@` 唤醒的下游 NPC 无写权限，完成工作后 push 会 403
   （token 无 `repo-code:rw`），任务必然卡死。历史事故见 PR #2 / 案例册 T-003b。

## 权限语义：工作模式（work_mode）

评论触发 NPC 时，工作模式决定 NPC 拿到的令牌 scope：

- **开启工作模式（work_mode: true / 勾选「替我上班」）**：NPC 拿到写权限
  （`repo-code:rw`、`repo-pr:rw` 等），可写代码、推分支、建 PR、评论。
- **缺失 work_mode（普通评论 @ 唤醒）**：NPC 只读（`repo-code:r`），
  `git push` 403。**转派/派活必须带工作模式**。

关键前提（跨组织必查）：**触发用户角色须 ≥ Developer**。`Reporter`/`Guest` 当事人
**无法启用工作模式**（勾「替我上班」亦无效），只能评论不能写码，下游 NPC 只拿只读令牌，
任务必然卡死（见 `docs/spec/shared/at-discipline.md` §5.3）。

## 三种唤醒入口

评论触发不是唯一入口。完整对比见 `docs/spec/ci/README.md`（三种唤醒入口）：

| 入口 | 事件名 | 是否需要 `@` | 说明 |
|---|---|---|---|
| Issue/PR 评论 | `issue.comment@npc` / `pull_request.comment@npc` | 是，`@` 独立成段 | 人设只从 `.cnb/settings.yml` 读；转派需走脚本带 work_mode |
| 流水线内触发 | `pull_request` / `push` / `web_trigger` 等 | 否 | prompt 来自 `npc:go` 的 `options.role` |
| API 触发 | `api_trigger_*` | 否 | 事件名以 `api_trigger_` 开头；`npc.name` 仅支持 `CodeBuddy` |

> NPC 的 API 触发仅支持 `CodeBuddy` 角色（其他值 400 拒绝），外部系统可通过
> `POST /{repo}/-/build/start` 携带 `api_trigger_npc` 事件 + `npc.workMode: true` 触发。
> 需要评论/push 时 `sandbox` 必须为 `false`。

## 权限矩阵与六条红线

**权限矩阵**（谁能 @ 谁）——详见 `AGENTS.md` §二：

```
太子   → 中书省
中书省 → 门下省
门下省 → 中书省（封驳退回）| 尚书省（准奏放行）
尚书省 → 吏/户/礼/兵/刑/工
六部   → 尚书省（回奏）
监正   → 太子（告警）| 尚书省（遗漏汇报）
```

**六条红线**（详见 `AGENTS.md` §四）：
1. 六部不得改动诏令声明范围之外的文件；
2. 门下省未出「准」前禁止合并到主分支；
3. 同一任务被封驳 3 次必须换方案或换人；
4. 禁止任何角色私改他人成果；
5. 转派必须走 `scripts/post_issue_comment.sh`（内置 work_mode）；
6. 任何代码/文档改动一律先建分支提 PR，禁止直推 main（例外仅限 CI 自动推送）。

## 评论预算（100-80 硬约束）

- 单个 Issue/PR **评论数 >100 条后 NPC 事件停止触发**（`@npc` 与 `issue.comment` 全部静默停发）。
- **80 条为安全阈值**：达 80 条主动开新 Issue 续接（交接摘要三要素 + 继承原 PR），旧 Issue 立即关闭。
- 前置自查：数返回条数永远 ≤10 会误判（`list-comments` 默认分页 pageSize=10），**必须读响应 `total` 字段**。
- 评论预算当资源管理：转派调度走脚本只留痕一次；评审往返收敛在任务 Issue，PR 评论区只留最终结论。

## 任务分级（防大炮打蚊子）

受理任务先判级（S0/S1/M/L/XL，高水位法）再选最小可用编成，判级表与路由见
`skills/npcteam/references/task-triage.md`：

- **调度层（太子/中书省/尚书省）**判级并标注在【诏令】首行；M 及以上才要求完整六段任务书；
- **CodeBuddy 用工权归调度层**——仅调度层可派其单兵执行 S0/S1，且须明确指定**哪位体系角色独立审 PR**；
- **质量门永不降级**：合入 main 至少过一道独立评审（写的人不审自己）。

## 协作产出约定

- NPC 产出（代码/文档）一律走**自建分支 + 独立 PR**，过刑部（安全审计）+ 门下省（制度审核）质量门后才合并（红线 6，禁止直推 main；事故背景 b.d/xgz #1 全程零 PR，Issue #136 拍板防复发）。
- 本仓克隆后必执行 `bash scripts/setup-hooks.sh` 启用 pre-push 直推 main 闸门（`scripts/check-pre-push.sh`）。
- 提交信息遵循 Conventional Commits（中文，见 `AGENTS.md` §11.1）。
- 派发后派发方需执行 `bash scripts/watchdog.sh await_started` 做启动确认，禁止"发了就走"。

## 更多

- 13 角色职责与规范文件：见本仓库 `README.md` §二（带 `docs/spec/agent/*.md` 链接）。
- 跨组织（其他仓库）调用能力边界与可行姿势：见 `docs/reference/cross-repo-npc-dispatch.md`。
- 历史坑点速查：见 `CASEBOOK.md`。
- 知识取用全景图（想做什么→取哪份→怎么用）：见 `docs/KNOWLEDGE-MAP.md`。
- 完成定义（DoD 11 条）与中华典籍守则（11 条）：见 `AGENTS.md` §11.8 / §11.9。
