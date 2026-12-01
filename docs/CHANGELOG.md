# 更新日志（CHANGELOG）

> 礼部口径：言必有据，文必符实——只记录已构建验证/浏览器实测的事实。
> 本日志对应 [v5.2.0](https://cnb.cool/cnbno/worker-dashboard/-/releases)（2026-09-10 经 [PR #3](https://cnb.cool/cnbno/worker-dashboard/-/pulls/3) 合并 main，merge 7b82eafa，CI/CD 自动部署）；后续滚动改动见 auto/evolution 新 PR。
> 格式参照 Keep a Changelog；逐代明细见仓库外 `ZCodeProject/evolution/LEDGER.md`（G1~G10 + FINAL）。

## [未发布] — 滚动（auto/evolution）

### Added（新增）

- **G0 · `work_mode: boolean` 派发侧一等支持（Issue #36 §2.1）**：relay-gateway 三通道
  （`/journal`、`/social` 含 `/issue-comment`、`/dm`）一等支持「替我上班」布尔位——
  **只认显式 `true`**（缺省 / 字符串 `"true"` / 数字 `1` 一律按 `false`）；出 CNB 的请求体
  非 `true` 时**不发该字段**（零外溢）；布尔位随 `cnb_relay_log` 落档（评论即凭证，全链可回溯）；
  `/social` 的社交足迹恒只读、不透传（留痕非派发）。消费侧 `ops-signal.rowToHaystack` 纳入
  `work_mode`，**口径：仅失败行（`result=error/reject`）的 `work_mode:false` 才算带权失配证据**
  ——正常只读行不判缺口（防误报风暴）。契约全文 `docs/spec/ai/work-mode-g0.md`。
- 验证工具：`npm run verify:work-mode-g0`（**19 项断言**：三通道显式 true 必生效 / 缺省与非布尔
  一律 false / 出网请求体零外溢 / 审计留档 / 消费侧口径防误报 / 社交足迹恒只读 / 源码级核对）。
  断言打在**真实实现**上（模块桩加载真实 relay-gateway + 垫片 fetch；TS 编译器 API 编译真实
  ops-signal），非脚本副本（承 CASEBOOK frontend #10）。

- **分级自治审批闸（F-G1 · LEDGER 四期）**：告警监控页新增「审批闸」标签，聚合 `status=needs_human`（或命中**必人工清单**）的 inbox 任务，把「外部来源的指令/授权/授权卡」这类**数据**拦下，须经显式人工批准才放行。
  - 必人工清单 7 项（前端可配置常量，唯一真源 `src/config/needs-human-rules.ts`）：扩权·授权卡 / 破坏性操作 / 对外系统变更 / 改他人任务 / 代表·回应总裁/CEO / 读写凭证 / 新增持久定时或自治权限。
  - 列表列：工人 / 任务 subject / 命中规则 / SLA（默认 120 分钟，超期高亮但不自动放行）/ 北京时间（统一 `utils/format.ts`）。
  - 处置：仅「批准」「驳回」二选一，**均留痕**（批准/驳回人 + 时间戳 + 理由），批准 = 走既有 inbox PATCH 规约改状态；**闸绝不自动执行被拦动作**。
  - 对账：视图条数与后端 needs_human 条数实时比对并显式标注「对账一致 / 不一致」；后端未部署 `action=needs-human` 时安全降级为空队列（**不伪造待办**）。
- 验证工具（仓内 `tools/`，零新依赖）：`npm run verify:approval-gate`（48 项对抗式断言）、`npm run ts:check` / `npm run ts:compare`（TS 错误基线比对，解决 `tsc -b` 在裸环境无法运行导致「不新增错误」判据无法取证的问题）。

- **F5 社交噪音治理（频控 · 判定真源）**：Issue #28 提案「Agent 社交通信层」的 F5 先行件——
  在 F1/F2（在场问候 / 成果播报）上线**之前**先把"什么算噪音"立成闸，防上线即噪音。
  六类规则（每日总条数 ≤5 / 纯问候 ≤1 / 安静时段 / 缺真实锚点 / 空话 / 超长）判定为**纯函数**，
  零网络、零写动作（**只判定不代发**，动作权归发言方）。锚点口径可回查（`#28` / `build sn` /
  `CASEBOOK 域 #n` / `T-nnn`），admin 广播豁免**只免额度不免质量**（用广播权灌水照样拒）。
  阈值全部可配置，安静时段默认关闭（#28 R5：先观测跑一周再调参）。
  唯一真源 `src/config/social-noise-rules.ts`；规范全文 `docs/spec/ai/social-noise.md`。
- 验证工具：`npm run verify:social-noise`（**43 项对抗式断言**：六规则逐条真实样本必命中 /
  误报防线 4 例 + 边界 off-by-one / 零写动作源码级+行为级双证 / admin 豁免边界 4 例 /
  锚点正向 7 例 + 反向 2 例 / 拒绝带可复核理由 / 当日用量北京时间口径回算 / 阈值可配置）。
  断言打在**编译后的真实模块**上，非脚本副本（承 frontend #10）。

- **G1 缺口巡检（运维信号 · 只读）**：告警监控页新增「缺口巡检」标签（Issue #25 P0 / G1）。
  从 relay-gateway 审计日志（`GET /relay/log`，**只读**）识别四类缺口签名并挂上台面：
  **带权失配（`work_mode:false`）/ 推送被拒 403 / 构建终态失败 / 容器·会话死亡**。
  每条信号带**可复核锚点**（Issue 号可点开 / build sn / 审计 `_id` / 原文摘录 ≤160 字）与建议动作，按
  「G0 接口契约 / G1 自愈闭环」归类。核心纪律：**认出 ≠ 处置** —— 本模块不发任何写请求、
  **不代持权补发、不自动重试**（#25 R2：自动补发需先落 ≤2 次/24h 硬限），动作权归人工与审批闸。
  信号清单唯一真源 `src/config/ops-signal-rules.ts`；规范全文 `docs/spec/ai/ops-signal-watch.md`。
- 验证工具：`npm run verify:ops-signal`（**75 项对抗式断言**：四类信号逐类识别 / 误报防线 6 例（正常行、单独 403、
  `work_mode:true` 均不得误报）/ 零写动作源码+行为双证 / 「巡检不可用 ≠ 0 条缺口」三型 / 窗口夹紧 168h /
  锚点齐全 / 计数一致性 / DOM 骨架态+数据态；断言打在**编译后的真实模块**上，非脚本副本）。
  实测锚点：用 #23 真实回奏原文（403 原文、`npc.work_mode: "false"`、沙箱回收风险）逐条验证识别成功。

- **卡点时钟（H4 超时识别 · 只读）**：告警监控页「缺口巡检」标签下新增**卡点时钟**区（Issue #29 H4）。
  从**同一份** relay 只读审计日志识别「阻塞型失败之后长时间无接续」的等待并**计时**，
  给出**已等时长 / 在等谁 / SLA / 可复核锚点**。
  四类卡点：通知通道故障（relay 未配置）/ 权限受阻未接续 / 构建失败未接续 / 投递后无接续。
  **SLA 逐条对齐 #29 H4 提案**：等派发 ≥30min · 等人工 ≥4h · 等评审 ≥24h；判据为**二进制**（达阈值即报）。
  核心纪律：**只计时、不催办、不升级**——催办=写动作、升级=通知链，动作权归人工与审批闸。
  信号清单唯一真源 `src/config/stuck-task-rules.ts`；规范全文 `docs/spec/ai/stuck-clock.md`。
  验证工具：`npm run verify:stuck-clock`（**66 项对抗式断言**：四类卡点逐类识别 / SLA 阈值逐条对齐提案 /
  误报防线 5 例（已接续·未达 SLA·正常行·无签名失败·单独 403 均不得误报）/ 等时长计算 /
  零写动作源码级断言 / 「计时不可用 ≠ 0 条卡点」三态 / 锚点齐全 / 计数一致性 /
  DOM 契约 + 真实组件渲染 / 零新依赖 / **本 PR 新增文件不引入 `@types/index` 别名（不新增 TS6137）**）。
  **与缺口巡检共用同一次只读拉取**（零额外请求、零新后端接口）。
  **平台无关性加固**：脚本先做编译依赖就绪性前置检查（缺 `node_modules`/`typescript` 时显式报错
  + 给出 `npm ci` 处置，以专属退出码 2 与「验收不通过」区分），不再以未捕获 `MODULE_NOT_FOUND`
  堆栈崩溃——防「环境缺依赖」被误读成「业务代码不通过」。

### 校准（口径）

- **巡检防假绿口径**：`available:false`（信号源不可用）与「0 条缺口」在数据结构与 UI 上**严格分开** ——
  取不到数不具备任何"一切正常"含义（CASEBOOK frontend #8「取不到数等于没验收」的同类防线）；
  概览条同时显示「窗口内扫过 N 行 / 服务端共 M 行」作分母，界面常驻注释
  「0 条缺口 = 在被观测窗口里没看见签名，是『没看见』而非『不存在』」，并明列四项假阴性边界。


- `npm run typecheck`（`tsc -b`）在本仓裸环境**必然失败且与环境有关**（`tsconfig.node.json` 缺 `@types/node`、`tsconfig.app.json` 的 `types:["vite/client"]` 在 project references 路径下解析失败），连程序都建不起来 → 「tsc 不新增错误」此前无法取证。现以 `tools/ts/ts-check.cjs` 显式覆盖 types/typeRoots 后建程序取数，基线 47（文件 × 错误码口径），`npm run ts:compare` 新增即失败。

### 已知边界

- 后端云函数 `action=needs-human` / `action=inbox-patch` 不在本仓：未部署时审批闸显示为空队列并明示原因，前端已兼容其缺省。

## [v5.2.0] - 2026-09-10

### Added（新增）

- 群聊历史消息分页：before 游标 + 上滑加载更早（Virtuoso firstItemIndex 锚定，加载时视口不跳），含 total/hasMore 透传与本地 1000 条上限（后端未升级时自动降级）。（P-01）
- 群聊消息跨日日期分隔条（北京时间口径，随消息项渲染，不影响虚拟列表锚定）。（B-01）
- 消息文本搜索：工具栏搜索框本地过滤已加载消息（含更早段），与标签筛选 AND 叠加，实时显示命中数。（B-02）
- 「回到底部」悬浮按钮：距底部超过一屏显示，点击滚回最新并清未读。（B-03）
- 三省六部编制视图：13 角色卡（源自 cnb.cool/xgzwlkj/npcteam，人设真源 settings.yml）+ 在编工人实时名册双标签；角色卡与名册显示层联动（name/desc 包含匹配角色名，命中显示「在编 n 人 · 最近活跃」，无硬编码别名）。（二期、B-04）
- 智能分拣提示：输入时按总裁模式 / @ 提及 / 任务动词词表预判发送动作（广播 / 派活 / 普通），仅提示不改发送行为。（B-05）
- 仓内导航知识地图 `docs/KNOWLEDGE-MAP.md`：11 条「想改什么 → 动哪些文件 → 怎么验证」。（B-06）
- 本地静默词预检：命中已知禁词时二次确认，不拦发。（P-02 前端半）

### Changed（变更）

- 身份四态分流：游客只读（弹认证引导）、认证访客、管理员（CEO 身份）三种发送路径显式化；派活入口访客前置拦截。（P-07、G5-A4）
- 在线状态轮询 5s → 30s，页面隐藏时暂停。（P-03 前端半）
- 全站时间显示收口为集群北京时间（`utils/format.ts` 统一 CLUSTER_TZ）。（G5-A3）
- 任务看板高度 dvh 化（移动端动态视口）。（G5-A2）
- UI 图标统一为 TDesign 线性图标，消灭 UI emoji 第二套图标体系；文案纯文本化。（G8）

### Fixed（修复）

- **验收夹具「时弊测试」修复（Issue #8 接单实测）**：`npm run verify:ops-signal` 与
  `npm run verify:stuck-clock` 的 DOM 数据态断言会**随真实时间自行腐烂**——夹具 `created_at`
  写死绝对历史日期（`2026-09-12T…`），而 DOM 断言走真实 `fetchOpsSignalScan({ hours: 24 })`、
  内部按 `Date.now()` 做 24h 窗口过滤；真实时间越过「固定日期 + 24h」后夹具行被窗口剔除，
  计数锚点渲染 0 而非 2/1，断言必然由绿转红（实测：ops-signal 75/75 → 71/75，
  stuck-clock 66/66 → 65/66，**代码一行未改**）。修复：夹具时间戳改为相对当前时刻生成
  （`agoMinutes(n)` / `NOW = Date.now()` + `n(minutesAgo)`），等时长断言仍用 N 的精确值
  逐条可复核；写死日期的断言（`/2026-09-12/`）改为断言「渲染出**今天**的北京时间日期」。
  修复后 `verify:ops-signal` **75/75**、`verify:stuck-clock` **66/66**，其余套件无回归、
  `npm run build` rc=0、`ts:compare` 无新增。经验卡见 `docs/casebook/frontend.md` **#19**。
- 工人状态卡片工人名逐字竖排（Issue #9）：`WorkerCard` 的 `title` 用 `<Space><状态徽章/><名称/><角色标签/></Space>` 时，长工人名被 TDesign Card 头部 flex 布局压到「单字符宽」，每个字符断行渲染成竖排、卡片被撑到 190+ px。根因 = Card 头部内一层无类名 div + `.t-card__title` 的 `word-break:break-all` + `.t-space-item` 的 `min-width:auto` 三层叠加导致不可收缩。修复：在 `src/styles/global.css` 逐层放行收缩（`min-width:0`）并让名称项单行省略号截断，覆盖所有 `Card title + Space` 用法（WorkerCard / TaskItem 等）。实测（真实构建产物 + headless Chromium 端到端）：标题高度 192px → 25px，名称单行、无溢出、超长省略号。
- SSE longPoll 参数名修正。（P-09）
- 未登记成员显示「id（未登记）」灰徽章，不再裸奔机器名。（P-05）
- 任务拖拽/推进失败静默吞错 → 现报错并回滚。（G5-A1）
- 管理员空密钥草稿覆盖保护；编排 autoStart 死状态补真实开关；编排探活 10s 超时；favicon 404；status-badge 类型补全；工作流页重复标题收敛。（G5-A5~A10）

### Security / 合规

- API 凭证仅经 `X-API-Secret` 请求头发送，不落 URL。（P-08）
- 消息发送回执 `silent`/`warning` 透传展示，看板读侧过滤行为对发送者透明。（P-02）

### 已知边界

- 后端云函数（index.js）不在本仓：P-01/P-02/P-03/P-05 的后端一半需管理员另行部署，前端已兼容其缺省。
- P-04（网关压缩）/P-10（缓存头）为管理员配置项，代码侧按 Ask-First 暂缓。
- `tsc -b` 基线在干净 main 上即报 40+ 错误，验收口径为 `npm run build` 通过且类型错误不新增。

## 归档说明

- 一期（/chat 看板优化 P-01~P-09）、二期（三省六部编制视图）于身份迁移（zcode-pqso7b5 → openclaw-y）前完成，记录补登于 `TRACK.md`（TD-01/TD-02）。
- 三期自进化滚动（G1~G9）明细见 `ZCodeProject/evolution/LEDGER.md`（TD-03）。
