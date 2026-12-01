# CI 唤醒规范

> 非评论触发的场景如何唤醒 NPC：定时任务、PR 事件、外部系统。

## 一、三种唤醒入口对比

| 入口 | 事件名 | prompt 从哪来 | 是否需要 `@` | 工作模式 |
|---|---|---|---|---|
| Issue/PR 评论 | `issue.comment@npc` / `pull_request.comment@npc` | `.cnb/settings.yml` 的角色 prompt（**忽略** `npc:go` 的 role/systemPrompt/userPrompt） | 是，`@` 必须独立成段 | 勾选「替我上班」或评论带 `work_mode: true` |
| 流水线内触发 | `pull_request` / `push` / `web_trigger` 等 | `npc:go` 的 `options.role` + `systemPrompt` + `userPrompt` | 否 | 取决于流水线 `CNB_TOKEN` scope |
| API 触发 | `api_trigger_*` | 同上，由请求体 `env` 传入 | 否 | `npc.workMode: true` |

**关键结论**：评论触发时改 `npc:go` 的 prompt 是无效的，人设只能在 `settings.yml` 改。

## 二、定时任务唤醒（监正巡检）

配置见 `.cnb/watchdog.yml`：

```yaml
main:
  "crontab: */5 * * * *":
    - name: 监正巡检
      docker:
        image: cnbcool/default-npc:latest
      stages:
        - name: patrol
          script: bash scripts/watchdog.sh patrol
```

约束：

- 表达式带 `crontab:` 前缀，最小间隔 **5 分钟**
- 分支 key 必须是**明确的单一分支名**（本仓库 `main`），不支持 glob
- 执行身份 = 最后修改并推送该配置的用户；成员变动后需重新推送
- `include` 模板变更后需手动同步：`cnb build build-crontab-sync --repo xgzwlkj/npcteam --branch main`
- 定时任务**不携带 Issue 上下文**，由脚本扫描全仓 Issue，再用 `scripts/post_issue_comment.sh` 发评论唤醒

## 三、唤醒脚本（唯一 `@` 出口）

```bash
NPC_NAME="尚书省" COMMENT_BODY="请派发 T-001" \
  bash scripts/post_issue_comment.sh xgzwlkj/npcteam 1
```

- 内置 `work_mode: true`，缺了它 NPC 不会进入工作模式
- 未指定 `NPC_NAME` 时默认 `@CodeBuddy`
- `@` 前加换行，保证独立成段

## 四、启动确认（禁止「发了就走」）

```bash
bash scripts/watchdog.sh await_started xgzwlkj/npcteam <issue号> <唤醒评论ID>
```

流程：每 20s 回查该评论的 `statuses.npc[].context.sn` → 拿到 sn 后查
`cnb build get-build-status`；3 分钟未启动自动重圈（最多 2 次），仍失败则告警人工介入。

## 五、API 触发（外部系统）

```
POST https://api.cnb.cool/xgzwlkj/npcteam/-/build/start
{
  "event": "api_trigger_npc",
  "npc": { "name": "CodeBuddy", "workMode": true },
  "env": { "NPC_ROLE": "监正", "systemPrompt": "...", "userPrompt": "..." }
}
```

- 事件名必须以 `api_trigger_` 开头
- `npc.name` **仅支持 `CodeBuddy`**，其他值 400 拒绝
- 需要评论 / push 的平台操作时，`sandbox` 必须为 `false`（`sandbox: true` 会让 `CNB_TOKEN` 失效）
- 返回 `sn`，用 `cnb build get-build-status` 轮询

## 六、安全限制

- 单次评论最多触发 **10 个** NPC 事件；本体系纪律要求一次只 `@` 一个
- 评论数 **>100 条**后 `issue.comment` / `@npc` 事件全部停止触发 → 达 80 条即须续接新 Issue
- 引用 / 代码块 / 折叠块 / 列表 / 表格中的 `@` **不会触发**
- `Reporter` / `Guest` 无法启用工作模式
