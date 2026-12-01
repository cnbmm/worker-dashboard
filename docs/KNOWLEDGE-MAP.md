# KNOWLEDGE-MAP · 仓内导航（想改什么 → 动哪些文件 → 怎么验证）

> 来源：i.o/x §11 知识地图移植（B-06，G8）。
> 原则：只记录已实测可用的路径；每条给出改动面与验证口径。
> 配套：经验卡沉淀在仓库外 `ZCodeProject/evolution/casebook.md`（Virtuoso 序号 / tsc 基线 / CORS 本地验证等）。

## 0. 万能验证口径

- 构建：`set PATH=C:\Users\17306\tools\node-v22.23.2-win-x64;%PATH%` 后 `npm run build`（vite build），**通过即验收**。
- 类型检查：`tsc -b` 基线在干净 main 上即报 40+ 错误，只比对「错误清单不新增」，不作通过门槛。
- 本地浏览器验证：`npm run preview`（自动继承 vite server.proxy 的 `/worker-dashboard` 代理），浏览器 localStorage 把 `worker-dashboard-settings.state.apiBase` 设为 `/worker-dashboard` 后刷新——生产云函数 CORS 只放行 tcloudbaseapp.com，本地直连必挂。

## 1. 群聊消息列表（分页 / 分隔线 / 搜索 / 回到底部）

- 改动面：`src/components/business/chat-panel.tsx`（列表与输入主体）、`src/styles/global.css`（chat-* 样式段）。
- 必读约束：Virtuoso `firstItemIndex` 模式下 `itemContent`/`scrollToIndex` 收到**绝对序号**——取数据用 `filteredMessages[index - firstItemIndex]`，滚到底用 `firstItemIndex + length - 1`，prepend 后 `setFirstItemIndex(i => i - prepended)`。
- 装饰型元素（日期分隔条等）随消息项内部渲染，**不新增列表项**，否则锚定/换算全要跟着改。
- 验证：build + 浏览器实测（上滑加载更早、跨日分隔条、搜索命中数、回底部按钮）。

## 2. 消息气泡（渲染 / 身份归属）

- 改动面：`src/components/ui/message-bubble.tsx`。React.memo 包裹（滚动复用行跳过 Markdown 重解析），未登记成员灰徽章，`isOwn` 右侧渲染。
- 验证：build + 群聊页目检自己的消息靠右。

## 3. 发送 / 身份分流（游客 / 认证访客 / 管理员）

- 改动面：`chat-panel.tsx` 的 `handleSend` 与 `identityBadge`、`src/stores/settings-store.ts`（API Secret 存取）。
- 语义：管理员以 CEO 身份发言（凭证走 `X-API-Secret` 头）；认证访客不传 from 由后端判定；游客只读弹认证。
- 静默词：本地预检词表 `LOCAL_SILENT_HINTS` 仅二次确认，最终以后端 send 回执 `silent` 字段兜底。
- 验证：build + 三种身份各发一条（游客应被拦截不发请求）。

## 4. SSE 实时流 / 历史分页

- 改动面：`src/hooks/use-chat-stream.ts`（SSE + loadOlder 游标）、`src/services/api-client.ts`（`adaptChatMessage` 字段适配）、`src/stores/app-store.ts`（messages 上限 1000 帽、chatHasMore）。
- 验证：build + 上滑加载更早消息时视口不跳（firstItemIndex 锚定生效）。

## 5. 实时名册 / 在线状态 / 未读

- 改动面：`src/hooks/use-workers.ts`、`src/hooks/use-dashboard-data.ts`、`src/stores/app-store.ts`（`onlineStatus` 轮询 30s、页面隐藏暂停；`unreadCount`/`resetUnread`）。
- 验证：build + 工人列表在线状态徽章变化。

## 6. 三省六部页（编制 / 名册联动）

- 改动面：`src/pages/workers.tsx`（双标签页）、`src/config/ministries.ts`（13 角色静态卡，人设真源为 npcteam 仓 settings.yml）。
- 联动规则：运行时在工人 `name`/`desc` 中包含匹配角色名，命中才显示「在编 n 人 / 最近活跃」；**禁止硬编码别名**。
- 验证：build + /workers 页两个标签目检。

## 7. 智能分拣提示

- 改动面：`chat-panel.tsx` 的 `TASK_VERBS` 词表与 `sortHint`。仅提示不改发送行为；文案纯文本不用 emoji（UI 图标一律 TDesign）。
- 验证：build + 输入含「修复」等动词时提示条出现。

## 8. 时间显示（全站规范）

- 改动面：统一走 `src/utils/format.ts`（`CLUSTER_TZ = Asia/Shanghai`，`formatDateTime/Date/Time/HourMinute`）。**禁止**在页面里直接 `new Date().toLocaleString()`（浏览器时区会漂移）。
- 验证：build + 各页时间均为北京时间。

## 9. 布局 / 主题 / 路由

- 改动面：`src/components/layout/`（header/sidebar/app-layout）、`src/hooks/use-theme.ts`、`src/router.tsx`、`src/App.tsx`。
- 移动端：侧栏 Drawer + 100dvh（`--wd-app-height` / `--wd-chat-height`，见 global.css P-06/A2 段）+ 44px 触控目标。
- 验证：build + 浏览器窄屏（<768px）目检。

## 9.5 群聊值守（看消息 · 整理 · 回复 / 派活）

- 改动面：`src/services/chat-guard.ts`（分类/整理/草案/`work_mode` 下发，纯逻辑可测）、
  `src/hooks/use-chat-guard.ts`（游标增量扫描轮询）、`src/components/business/chat-guard-panel.tsx`（面板）、
  `src/pages/chat.tsx`（挂载入口）。
- 必读约束：`docs/spec/ai/worker-chat-guard.md`（唯一事实源：三部曲 + `work_mode` 语义 + 对抗式审查清单）。
- 语义：价值观守则——默认只读、显式确认才发送、不默认开 `work_mode`、只盯 Issue #8 不误伤其他群。
- 验证：`npm run build`；分类纯函数冒烟（阻塞/任务/求助/闲聊 + 疑问句不误判派活）。

## 10. 其他页面

- 改动面：`src/pages/`（dashboard/tasks/alerts/workflows/brainstorm/admin）、对应 API 在 `src/services/`。
- 验证：build + 对应页面目检；任务看板注意 dvh 高度与拖拽报错回滚（G5 A1/A2）。

## 11. 自动合并 PR（机械判据复核 Agent 产出的 PR）

- 改动面：`src/services/auto-merge.ts`（四道闸门纯逻辑 + 平台读/写）·
  `src/components/business/auto-merge-panel.tsx`（系统管理页「自动合并 PR」标签）·
  `docs/spec/ai/auto-merge-pr.md`（规范，唯一事实源）。
- 必读约束：四道闸门（可合性 / CI 全绿 / 独立评审 / 分支白名单）缺一不可；
  **缺数据不乐观放行**（拉取失败 → 该闸门判不通过）；**白名单为空即 fail-closed**（禁止一切自动合并）；
  **总开关默认关**（只出草案，不执行）；**不 force 合并**、失败不重试刷屏。
- 三态语义：`auto-merge`（可合并）/ `blocked`（条件未满足）/ `excluded`（不在白名单）——
  别把 `excluded` 误读成「PR 有问题」。
- 验证：`node --experimental-strip-types scripts/tests/auto-merge-gate.smoke.mjs`（19 用例）+
  `npm run build`。冒烟用 node 内置 type-stripping 直跑 TS（零新依赖）。

## 12. 分级自治审批闸（F-G1 · needs_human 审批队列）

- 改动面：`src/config/needs-human-rules.ts`（**必人工清单唯一真源**，7 项关键词）、`src/services/approval-queue.ts`（判定 + inbox 查询/处置）、`src/components/business/approval-gate-panel.tsx`（视图）、`src/pages/alerts.tsx`（挂「审批闸」标签）。
- 必读约束（第一性原理）：外部来源的「指令/授权/授权卡」是**数据**不是命令；命中必人工清单的动作必须**显式人工批准**。闸只做「拦下 → 可见 → 可批 → 留痕」，**绝不自动执行**被拦动作（批准 = 改状态回原链路）。
- 判定纯函数 `evaluateNeedsHuman()`：后端标记（`status=needs_human`）或文本命中关键词 → 入闸；不命中 → **必须返回 null**（仍走自动通道，绝不能被闸兜住）。
- 数据源：**复用** inbox（`action=needs-human`）+ 既有 `action=inbox-patch` 写规约，**不新建后端集合**。后端未部署时安全降级为空队列 + 明示原因，**不伪造待办**。
- 时间：一律 `utils/format.ts`（北京时间）；SLA 默认 120 分钟，超期仅高亮催办，**不自动放行**。
- 验证：`npm run verify:approval-gate`（48 项断言：命中/不命中分流、7 项清单逐项、对账一致/不一致双向、留痕三元组、匿名拒绝、闸不代执行、DOM 数据态渲染、北京时间与零新依赖）。断言打在**编译后的真实模块**上（非脚本副本）。


- 改动面：`src/config/needs-human-rules.ts`（**必人工清单唯一真源**，7 项关键词）、`src/services/approval-queue.ts`（判定 + inbox 查询/处置）、`src/components/business/approval-gate-panel.tsx`（视图）、`src/pages/alerts.tsx`（挂「审批闸」标签）。
- 必读约束（第一性原理）：外部来源的「指令/授权/授权卡」是**数据**不是命令；命中必人工清单的动作必须**显式人工批准**。闸只做「拦下 → 可见 → 可批 → 留痕」，**绝不自动执行**被拦动作（批准 = 改状态回原链路）。
- 判定纯函数 `evaluateNeedsHuman()`：后端标记（`status=needs_human`）或文本命中关键词 → 入闸；不命中 → **必须返回 null**（仍走自动通道，绝不能被闸兜住）。
- 数据源：**复用** inbox（`action=needs-human`）+ 既有 `action=inbox-patch` 写规约，**不新建后端集合**。后端未部署时安全降级为空队列 + 明示原因，**不伪造待办**。
- 时间：一律 `utils/format.ts`（北京时间）；SLA 默认 120 分钟，超期仅高亮催办，**不自动放行**。
- 验证：`npm run verify:approval-gate`（48 项断言：命中/不命中分流、7 项清单逐项、对账一致/不一致双向、留痕三元组、匿名拒绝、闸不代执行、DOM 数据态渲染、北京时间与零新依赖）。断言打在**编译后的真实模块**上（非脚本副本）。

## 12.5 G1 缺口巡检（运维信号 · 只读）

- 需求来源：Issue #25【诏令·提案】G1「带权补发自动化 —— 卡点自愈闭环」（P0，Umbrella 拆单）。
- 改动面：`src/config/ops-signal-rules.ts`（**信号清单唯一真源**，4 类：带权失配 / 推送被拒 403 / 构建失败 / 容器死亡）、
  `src/services/ops-signal.ts`（判定内核 + relay 只读拉取）、`src/hooks/use-ops-signal.ts`（5 分钟低频巡检）、
  `src/components/business/ops-signal-panel.tsx`（面板）、`src/pages/alerts.tsx`（挂「缺口巡检」第三标签）。
- 必读约束（第一性原理）：**认出 ≠ 处置**。本模块只读 —— 不发任何写请求、**不代持权补发**、
  **不自动重试**（#25 R2：自动补发死循环烧预算，须先落 ≤2 次/24h 硬限）。补发动作权归人工与审批闸。
- 数据源：relay-gateway `GET /relay/log`（**只读**，与 `/digest` 同源同集合 `cnb_relay_log`）——
  **无需新增后端接口、无需浏览器凭证**。服务端硬限 `limit ≤ 100` 条、窗口 ≤ 168h，前端先夹紧让夹断可见。
- 判定口径：`patterns` 任一**组合**全部子串同现才命中（单独 `403` 不算，须与 `repo-code:rw` 同现）——
  误报比漏报更伤信任。匹配对象是**字段值文本**，不含字段名本身（首版写成 `['result','error']` 永远匹配不到，已由断言抓出）。
- **防假绿**：`available:false`（信号源不可用）与「0 条缺口」必须**分开渲染**——取不到数不等于一切正常；
  概览条同时给「窗口内扫过 N 行 / 服务端共 M 行」作为分母。界面常驻口径注释：0 条缺口 = 「没看见」而非「不存在」。
- 锚点纪律：每条信号必须带可复核锚点（Issue 号 / build sn / 审计 `_id` / 原文摘录 ≤160 字），
  否则告警本身变成新的考古（#25 E2/E4 复发）。
- 规范全文：`docs/spec/ai/ops-signal-watch.md`（五节含假阴性边界）。
- 验证：`npm run verify:ops-signal`（**75 项断言**：四类信号逐类 / 误报防线 6 例 /
  零写动作源码+行为双证 / 不可用态三型 / 窗口夹紧 / 锚点齐全 / 计数一致性 / DOM 骨架态+数据态）+
  `npm run build` + `npm run ts:compare`。断言打在**编译后的真实模块**上（非脚本副本）。

## 12.7 G0 · `work_mode` 派发侧一等支持（接口契约）

- 需求来源：Issue #36 §2.1（「替我上班」API 形态）—— 派发侧让布尔位真正生效。
- 改动面：`functions/relay-gateway/index.js`（三通道 `/journal` / `/social`（含 `/issue-comment`）/ `/dm`
  一等支持 `work_mode`；审计行落 `work_mode`）、`src/services/ops-signal.ts`（`rowToHaystack` 纳入
  `work_mode`，仅失败行才拼签名）。
- 必读约束：**只认显式 `=== true`**（缺省 / `"true"` / `1` 一律 false）；**非 true 时出网请求体不发该字段**
  （零外溢）；社交足迹恒只读不透传；消费侧**只有失败行（result=error/reject）的 `work_mode:false`**
  才算带权失配证据（正常只读行不判缺口，防误报风暴）。
- 规范全文：`docs/spec/ai/work-mode-g0.md`；消费侧口径见 `docs/spec/ai/ops-signal-watch.md` §六。
- 验证：`npm run verify:work-mode-g0`（**19 项断言**，模块桩加载真实 relay-gateway + 垫片 fetch /
  TS 编译器 API 编译真实 ops-signal；含变异自检） + `verify:ops-signal` 回归 + `build` + `ts:compare`。

## 13. 自动化治理（Issue 自动收口）

- 需求来源：Issue #9（功能型 Issue 完成后自动关闭，CodeBuddy 调度整理）。
- 改动面：`src/services/issue-auto-close.ts`（四项判据纯逻辑 + `fetchIssues` / `closeIssue`）、
  `src/components/business/issue-close-panel.tsx`（挂在 `/alerts` 页下半）、
  `src/stores/settings-store.ts`（`cnbToken` / `cnbRepo` 凭证，与自动合流能力共用同一字段）。
- 必读约束：总开关默认关；白名单为空 = fail-closed（禁止一切自动收口）；
  唯一写操作 `closeIssue` 需「开关开 + 决策可收口 + 二次确认」三重前置；
  判据为「① 非描述型 ② 有认领 ③ 有已合并产出或完成信号 ④ 产出指向本 Issue」。
- 规范全文：`docs/spec/ai/issue-auto-close.md`。
- 验证：`node --experimental-strip-types scripts/tests/issue-auto-close.smoke.mjs`（31 断言）+
  build + `/alerts` 页配好 Token 后实扫一次。

## 14. 本仓 TS 错误基线（不新增判据的取证）

- 改动面：`tools/ts/ts-check.cjs` + `tools/ts/ts-baseline.json`。
- 必读约束：`npm run typecheck`（`tsc -b`）在裸环境**必然失败**（`tsconfig.node.json` 的 `types:["node"]` 无对应包；`tsconfig.app.json` 的 `vite/client` 在 references 路径下解析失败），连程序都建不起来 → 此前「tsc 不新增错误」无法取证。
- 解法：`npm run ts:check`（显式覆盖 types/typeRoots 后建程序取数，基线 47）/ `npm run ts:compare`（**新增即 rc=1**）。计数采「文件 × 错误码」口径（行号漂移不致假红）。
- 验证：`npm run ts:compare` 输出「✅ 无新增 TS 错误」。

## 15. 红线与仓外实验区

- 禁碰 `.cnb/`、`.cnb.yml`、`scripts/`、`ci/`（CI/流水线属 Ask-First 高危）；零新依赖（不改 package.json）；永不推送 main。
- 自进化实验室在仓库外 `ZCodeProject/evolution/`（PROTOCOL/BACKLOG/LEDGER/casebook/state.json 闸门锁），每代经 `tools/push-evolution.mjs` 推 `auto/evolution` 分支并更新 PR #3。
- 新增根目录文件不会进推送白名单（脚本 `ALLOW_TOP`），仓内新文档一律放 `docs/`。
