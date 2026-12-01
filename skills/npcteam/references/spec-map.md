# npcteam Skill · 规范真源映射速查

> 本 skill 正文引用的"唯一事实源"定位表。改动口径一律回到真源核对，禁止以本文档为准发明新规。
> 真源冲突时，以带 `★` 的权威文件为准。

| 主题 | 真源（★ 权威） | 本 skill 对应章节 |
|---|---|---|
| @ 召唤格式与五条铁律 | ★ `docs/spec/shared/at-discipline.md` | 召唤语法与 @ 纪律 |
| 13 角色注册与召唤格式 | ★ `.cnb/settings.yml`（`npc.roles[].name`） | 快速开始 / 概念澄清 |
| 权限矩阵与六条红线 | ★ `AGENTS.md` §二 / §四 | 权限矩阵与六条红线 |
| 三种唤醒入口对比 | ★ `docs/spec/ci/README.md` | 三种唤醒入口 |
| 工作模式权限语义 | ★ `docs/reference/cross-repo-npc-dispatch.md` §一.3（三档令牌 scope） | 权限语义 |
| 触发用户 ≥Developer 前提 | ★ `docs/spec/shared/at-discipline.md` §5.3 | 权限语义 |
| 评论预算 100-80 硬约束 | ★ `AGENTS.md` §八 | 评论预算 |
| 转派走脚本 + T-003b 事故 | ★ `scripts/post_issue_comment.sh`（头部注释） | @ 纪律 第 5 条 |
| 提交规范 / 质量门 | ★ `AGENTS.md` §11.1 / §三 | 协作产出约定 |
| PR-first 禁直推 main（红线 6） | ★ `scripts/check-pre-push.sh` / `AGENTS.md` §11.1 | 协作产出约定 |
| 启动确认 | ★ `scripts/watchdog.sh await_started` | 协作产出约定 |
| 历史坑点 | ★ `CASEBOOK.md` | 更多 |
| 跨组织能力边界 | ★ `docs/reference/cross-repo-npc-dispatch.md` | 更多 |
| 开工前置检查（六条基线+六问） | ★ `AGENTS.md` §11.5 / `docs/spec/shared/pre-flight-checklist.md` | 快速开始（前置检查提示） |
| 任务分级与编成路由 | ★ `skills/npcteam/references/task-triage.md` / `AGENTS.md` §九点六 | 协作产出约定 |
| i.o/x 移植对照（已搬/不搬及理由） | ★ `skills/npcteam/references/iox-port-diff.md` | 更多 |

## 用前先核对

- 角色名是否精确匹配：读 `.cnb/settings.yml` 的 `npc.roles[].name`，禁止凭记忆。
- `@` 是否独立成段：确认不在列表 / 引用 / 代码块 / 折叠块 / 表格中。
- 是否需要写权限：转派走脚本带 work_mode；手工 `@` 只读 403。
