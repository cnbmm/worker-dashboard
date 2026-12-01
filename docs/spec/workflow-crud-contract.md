# 工作流 CRUD 后端契约规格书（workflow-update / workflow-delete / workflow-cancel）

> 交付来源：Issue #30《工作流板块增删改查收口》（判级 M，CodeBuddy 单兵执行）。
> 本规格书是**仓外后端（云函数）实现方的唯一契约真源**；前端按同一契约实现并按 §3 双阶段验收。
> 实测基线时间：2026-09-12 19:27（北京时间）。后端源码不在本仓，本单不做跨仓 push（Issue #30 §五边界）。

## 一、为什么需要本契约

工作流是看板里老板唯一的「批量派活」入口（一次编排、多步推进、按序派发给工人），
但它是**有壳无门**的板块：增/查有界面，改/删/停三种最基本的纠错能力不存在。

实测证据（2026-09-12 19:27，可独立复现）：

```bash
GW=https://mochi-d7givmyljc62b4c53.service.tcloudbase.com/worker-dashboard
# 读侧：现存 5 条工作流，状态词汇只有 running ×4 / done ×1
curl -s "$GW?action=workflow-list&limit=50"
# 写侧：9 个候选 action 名全部未注册
for a in workflow-update workflow-delete workflow-pause workflow-cancel \
         workflow-stop workflow-edit workflow-remove workflow-reset workflow-retry; do
  curl -s -X POST -H 'Content-Type: application/json' -d '{}' "$GW?action=$a"; echo
done
# → 全部 {"ok":false,"error":"Unknown action: <name>"}
```

现存实体形态（字段断链依据）：

- workflow keys：`id / name / status / currentStep / steps / createdBy / createdAt`
  —— **无 `description` / `updatedAt` / `completedAt`**；
- step keys：`index / task / status / worker / taskId / result`
  —— **无 `title` / `description` / `assignedTo` / `skills`**（前端 `adaptWorkflowStep` 负责补位）。

## 二、Action 契约

| action | 语义 | 请求字段 | 约束 | 未就绪时前端行为 |
|---|---|---|---|---|
| `workflow-update` | 改 name / description / steps | `workflowId`（必填）、`name?`、`description?`、`steps?: [{ task, worker }]`、`from` | 仅 `draft` 全量可改；`running` 仅允许 `index ≥ currentStep` 的未开始步骤；终态（`done`/`completed`/`failed`）返回 400 拒绝 | 企微式明确文案「后端云函数未升级」，不发成功提示 |
| `workflow-delete` | 删工作流 | `workflowId`（必填）、`from` | **非 running 才可删**；running 返回明确文案；删除工作流**不撤**已派发 `taskId`（审计可回看） | 同上 |
| `workflow-cancel`（P2 可选） | `running` → `cancelled` 终态 | `workflowId`、`from` | 已派发任务**不自动撤单**，只做标记 | 前端本轮不接入（无 UI 入口），仅登记契约 |

### 2.1 通用要求（三件套，对齐既有 `org-delete-member`）

1. **鉴权**：`X-API-Secret` 请求头校验（前端 `api-client` 请求拦截器已自动注入，**零新机制**）；
   拒绝时返回 `{ ok:false, error:"<明确原因>" }`，前端按原文转述，禁笼统「失败」。
2. **审计日志**：每次写操作落审计（操作人 / action / workflowId / 时间 / 结果），可比对复核。
3. **企业微信通知**：与 `org-delete-member` 同口径（谁改了哪条工作流）。
4. **落库**：走 memory-store crud-api 的 `workflows` 表；
   **`description` 需实体落库**——否则前端编辑该字段即假入口（Issue #30 六节第 7 条）。

### 2.2 响应形态（与既有 action 一致）

```jsonc
// 成功
{ "ok": true, "workflow": { "id": "...", "name": "...", "status": "draft",
  "currentStep": 0, "steps": [ { "index": 0, "task": "...", "worker": "...",
  "status": "pending", "taskId": null, "result": "" } ],
  "createdBy": "CEO", "createdAt": "...", "description": "...", "updatedAt": "..." } }

// 业务规则拒绝（HTTP 400；前端按原文显示，不当作「后端未升级」）
{ "ok": false, "error": "工作流正在运行中，不能删除" }

// action 未注册（现状；前端据此走降级路径）
{ "ok": false, "error": "Unknown action: workflow-update" }
```

### 2.3 字段权威性（防止双方各自发明）

- step 的任务正文权威字段是 **`task`**（不是 `title`）：前端 create/update 一律写 `task`，
  展示侧由 `adaptWorkflowStep` 映射为 `title`/`description`；
- step 的工人字段权威名是 **`worker`**（前端映射为 `assignedTo` 供展示）；
- `taskId` 由后端在派发时写入，前端只读（详情弹窗据此回看已派发任务）。

## 三、分阶段验收（诚实验收 · Issue #30 §3.3）

**验收清单本身不改字**（AGENTS.md §11.8-2 防篡改），只切换判定路径：

- **后端未就绪（当前实测状态）→ 降级路径**：
  按钮在、提交得明确拒绝文案（含「后端云函数未升级」字样）、**零假成功**；
  可复现断言：`node tools/verify/workflow-crud.mjs` 判据 ⑦ / ⑪。
- **后端就绪 → 全量路径**：复跑同一脚本，判据 ⑦ 转「业务规则拒绝不被误判」分支、
  判据 ⑪ 转「后端已注册 workflow-update」分支，无需改脚本、无需改清单文字。

验收脚本自带就绪性现场探测（`GET workflow-list` 可达性 + `POST workflow-update` 注册判定），
输出末尾会打印本次走的是哪条路径。

## 四、部署（仓外通道，先问再动）

- Ask-First 清单第 4 项（新增公开 API 端点）→ 本单**只交付契约，不实施**；
- 部署通道：云函数维护者执行 `tcb fn deploy`；
- 凭证纪律：token 只进云函数环境变量（见 relay-gateway README），**不得**进仓库、进前端、
  进 URL query（前端凭证只走 `X-API-Secret` 头，P-08 口径）。

## 五、前端侧落地索引（与本契约同源）

| 契约点 | 前端落点 |
|---|---|
| `workflow-update` | `src/services/api.ts` → `workflowApi.update` |
| `workflow-delete` | `src/services/api.ts` → `workflowApi.remove` |
| 未知词不静默吞 | `src/services/api-client.ts` → `mapWorkflowStatus` / `rawStatus`；`status-badge.tsx` 未登记词 warn + 原文 |
| `done` 态映射 | `src/services/api-client.ts` → `WF_STATUS_MAP.done = 'completed'` |
| 操作权限白名单 | `workflow-panel.tsx` → `STARTABLE_STATUSES` / `ADVANCEABLE_STATUSES` / `DELETABLE_STATUSES` |
| 诚实降级判定 | `src/services/api-client.ts` → `isUnknownActionError` |
| 编辑态预填 | `workflow-create-dialog.tsx` → `editing` 入参 + 逆向映射 |
| 单校验路径 | `workflow-create-dialog.tsx` → `handleSubmit`（创建/编辑同一 `form.validate()`） |

## 六、边界声明

- 不改 relay-gateway / worker-orchestrator 通道；不动 vite 代理与 CORS 方案；
- 不动 API_SECRET 发放与存储方式；零新增依赖；
- 本单**不在本仓实现云函数**，故 §二 未落地前，前端如实走 §三 降级路径，**零假成功**。

---

Ref: Issue #30（工作流板块增删改查收口）；契约对照 `docs/casebook/frontend.md` #1 #12；
规范依据 AGENTS.md §11.5（Ask-First 第 4 项）/ §11.6（研究优先）/ §11.8（DoD）。
