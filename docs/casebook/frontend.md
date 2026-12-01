# 案例册 · 前端分册（docs/casebook/frontend）

> B-10（G14）：从仓外真源 `ZCodeProject/evolution/casebook.md` 同步的**前端相关**经验卡摘要（截至 2026-09-10，9 卡取 7）；#10 起为仓内自产卡。
> 真源永远以仓外 casebook.md 为准（含 receive-pack 推送、并行会话判定等非前端卡，未收录于此）；新增经验卡先落真源，再同步本分册。
> 本分册条目：**21 张**（#1~#21）。新增卡（#11~#13）来源 Issue #25 G1 缺口巡检实战；（#14~#15）来源 Issue #30 工作流 CRUD 收口实战；（#16）来源 Issue #29 H4 卡点时钟实战；（#17）来源 PR #33 CI 未通过复盘；（#18）来源 Issue #9 工人名竖排 bug 修复；**（#19~#20）来源 Issue #36 第 1 步多会话并行施工（用户直接口令、无单人评审锚点）**；**（#21）来源 Issue #8 接单实测「时弊测试」修复（解冲续延，原 #19）**。

## 1. 显示字段必须有实时数据源（数据真实性规约）｜G10

任何展示「状态/时间/计数」的列或卡片，先问数据从哪个请求来：没有就补查询（useWorkers 三源合并：meta 名册 + online-status 30s + load 15s）；后端列表字段可能是对象 map，统一 `toList()` 归一（api-client）；静态名册字段（status:active）只能作兜底并注明；给出新鲜度证据（数据更新时间 + 手动刷新）。验证：直接 curl 生产 action 对比页面显示。

## 2. 图标体系统一规范（设计规约）｜G8

UI 图标只允许 TDesign 线性图标（tdesign-icons-react，导出名 PascalCase）；标签/提示/Tab/Empty 文案纯文本，禁止 emoji 充当图标；消息内容里的 emoji 属用户数据不在此列。回归门：`node tools/scan-emoji.mjs` 输出必须为空。已验证可用图标名：RobotIcon / VerifiedIcon / SecuredIcon / UserCircleIcon / CheckCircleIcon / ArrowDownIcon / SearchIcon / ChartIcon / FlowchartIcon / HeartIcon。

## 3. Virtuoso firstItemIndex 绝对序号｜一期实测

`firstItemIndex` 模式下 `itemContent(index)` 与 `scrollToIndex({index})` 收到的都是绝对序号，不是 0 基下标；直接 `list[index]` 越界白屏（实测踩坑）。解法：取数据 `filteredMessages[index - firstItemIndex]`；滚到底 `firstItemIndex + length - 1`；prepend 后 `setFirstItemIndex(i => i - prepended)`。所有消息区改造必须沿用此换算。

## 4. 装饰型列表元素应随消息项渲染，不新增列表项｜G2

跨日分隔线等非消息元素若作为独立列表项插入，totalCount 与绝对序号被挤占，prepend 时 prepended 计数、scrollToIndex 目标、序号换算全要跟着改，极易锚定漂移。解法：作为「当前消息项的内部元素」渲染，列表项数不变；判断法——凡「不影响项数」的改造都优先内联。

## 5. TDesign Tabs 定位器计数抖动（自动化测试）｜二期实测

浏览器自动化点击 Tabs 标签时，`.t-tabs__nav-item-text-wrapper` 匹配数在 1/2 间抖动（渲染瞬态），locator 断言偶发失败。解法：`playwright.evaluate` 页面内精确文本查找 + MouseEvent click，绕开 locator 竞态；功能验证以 domSnapshot 变化为准。

## 6. 本仓 tsc 基线即坏的判定法｜验证口径

`tsc -b` 在干净 main 上即报 40+ 错误（@types/index 别名 TS6137、Card onClick 等）。仓库验收标准 = `npm run build`（仅 vite build）通过；tsc 只做「错误清单不新增」比对，不作通过门槛。

## 7. 生产 API CORS 与本地验证路径｜本地开发

生产云函数 CORS 只放行 tcloudbaseapp.com，本地直连必挂。解法：`npm run preview`（自动继承 vite server.proxy 的 `/worker-dashboard` 规则），浏览器 localStorage 把 `worker-dashboard-settings.state.apiBase` 设为 `/worker-dashboard` 后刷新；发送类验证无需 secret——游客态本身就是被测行为。

## 8. 「tsc 不新增错误」判据在裸环境无法取证（环境型失败）｜F-G1 实测

`npm run typecheck`（`tsc -b`）在裸克隆环境**必然失败且失败原因与被检查代码无关**：`tsconfig.node.json` 的 `types:["node"]` 找不到 `@types/node`（它并非依赖树产物），`tsconfig.app.json` 的 `types:["vite/client"]` 在 project references 路径下解析失败（vite 6 不把 `client.d.ts` 暴露为 root 级 @types 包）。后果：连程序都建不起来，「错误清单不新增」这条验收判据**根本拿不到数字**，只能靠感觉说「没新增」。解法（已验证）：`tools/ts/ts-check.cjs` 用 TypeScript 编译器 API 显式覆盖 `types` / `typeRoots` 后建程序取数，计数采「文件 × 错误码」口径（行号漂移不致假红），`npm run ts:check -- --baseline` 落基线、`npm run ts:compare` 新增即 rc=1。**判据：任何"不新增"类验收，先确认基线真的取得到数——取不到数就等于没验收。**

## 9. TDesign Alert 不接受 children（只认 message）｜F-G1 实测

`<Alert theme="warning" title="t">正文</Alert>` 报 TS2322：`AlertProps` 里只有 `message?: TNode` 与 `title?: TNode`，**没有 children**（实现里 `renderMessage()` 只读 `message`，传 children 会被 React 忽略且类型不认）。同理 `Card` 不接受 `onClick`（见卡 6 上下文）。解法：正文一律走 `message={...}`，标题走 `title`。**判据：TDesign 组件的「内容区」入口是 message 而非 children——照 React 直觉写会同时踩类型与渲染两个坑。**

## 10. 验收脚本必须打在编译后的真实模块上（防测副本）｜F-G1 实测

把被测逻辑在验收脚本里"重写一份"再断言，会出现「脚本全绿、线上全挂」的假绿——测的是副本不是实现。解法（已验证）：用 TypeScript 编译器 API 把**真实源码**编译到临时目录，再经 `module.register()` 的 resolve/load 钩子处理路径别名（`@config/` `@services/` 等）与 `import.meta.env` 垫片，然后 import 真实产物做断言；依赖用符号链接借给产物目录（package.json 零变更）。**判据：断言里出现的函数名必须能 grep 回 src/ 真源，否则是副本。**

## 11. 「字段名 + 值」组合式关键词规则永远匹配不到（自建匹配器首版踩坑）｜#25 G1 实测

判定类功能（缺口检测 / 敏感词 / 分类器）常写成「关键词组合命中」：`patterns: [['a','b']]` 表示 a、b 同现才算命中。首版把组合写成**字段名 + 值**，如 `['result','error']`、`['state','error']`——**看着合理，永远匹配不到**：匹配器喂进去的是**字段值拼成的文本**（`rowToHaystack` 只 join `action/result/reason/...` 的 **value**），根本不含 `result` 这个字段名。结果：规则条目俱全、单测骨架全绿、真实数据一条也认不出（**装饰性规则**）。解法（已验证）：组合里只写**值域里真实会出现的语句**（`['build','fail']`、`['构建','失败']`），并在验收脚本里为**每一条规则**放一条真实形态正向用例（四类规则 = 四条正向断言，缺一即失败）。**判据：任何白名单式匹配规则，必须有一条「规则存在 → 真实样本命中」的成对断言；只有「不误报」断言而无「必命中」断言 = 规则可以全是死的而测试全绿。**

## 12. 假绿三兄弟：0 条 / 取不到数 / 分母为 0（巡检类功能的语义分叉）｜#25 G1 实测

巡检/检测类面板把「信号源挂了」渲染成「0 条问题」，是 **frontend #8「取不到数等于没验收」换个马甲复发**。三态必须显式分开：① 可用且有 N 条；② 可用且 0 条（= 在被观测窗口里**没看见**，不等于不存在）；③ **不可用**（取不到数，不具任何"正常"含义）。解法（已验证）：数据结构里放布尔 `available` 作**唯一判据**（不用 `signals.length === 0` 兼判），UI 上三态三种文案（错误态明确写「这不是 0 条缺口」），并把**分母**印出来（「窗口内扫过 N 行 / 服务端共 M 行」）——`0/0` 与 `0/3000` 的置信度天差地别。**判据：巡检类功能交付时必须能回答「你这 0 条是在多少行里数出来的」，答不出即未验收。**

## 13. 只读模块的「零写动作」需要源码级 + 行为级双证｜#25 G1 实测

声明「本模块只读」不能只写在注释里。解法（已验证）：① **源码级**——对服务层源文件扫禁令牌（`method: 'POST'`、`work_mode: true`、`inbox-patch`、`retry` 等）逐条断言不得出现；② **行为级**——垫片 `fetch` 记录全部调用，断言拉取全过程 `method` 恒为 `GET`。两条都过才叫只读。**判据：「只读/只草拟/不自动执行」类承诺，必须有一条断言能证明"它做不到那件事"，否则承诺只是文案。**

## 14. 对象字面量合并词条表会踩 TS1117（状态词表扩容首版踩坑）｜#30 实测

给「状态 → 中文词条」这类表扩容时，把工人/任务/工作流三套词汇**直接续写进同一个对象字面量**，
一旦出现同名键（如任务侧 `done`/`completed` 与工作流侧 `completed`）即触发
`TS1117: An object literal cannot have multiple properties with the same name`——
单测与 build 未必拦截（vite build 不查类型），但 `npm run ts:compare` 会当场新增一条错误，
按本仓口径即"验收失败"。
解法（已验证）：三套词汇**各自成常量表**，再用 `{ ...WORKER, ...TASK, ...WORKFLOW }` 合并
（同名以最后一套覆盖，语义一致时无行为差异），并把合并结果导出一个 `KNOWN_STATUS_KEYS`
供验收脚本断言"词条表与状态机同源"。
**判据：任何"往公共词条表里加一套词汇"的改动，先按套分表再合并——直接续写同一字面量 = 必然踩重复键。**

## 15. 「未知取值静默回落默认值」是状态映射表的隐形地雷｜#30 实测

工作流状态映射表 `WF_STATUS_MAP` 映射了 `running→active` 却**漏了后端真实存在的 `done`**，
落点写的是 `WF_STATUS_MAP[raw] || 'draft'`——于是 `done` 静默回落成 `draft`，
操作列亮出「启动」按钮，**可以把跑完的流程再启动一遍**（误重启，语义级事故），
且全程无任何日志、无任何 UI 异常，只有"看起来正常"的错误行为。
解法（已验证）：① 剔除默认值兜底，未知词走显式分支——`console.warn` 留痕 +
回退值标记 `unknown: true` + 把后端**原文**随实体带给 UI（`rawStatus`）让徽章直显原文；
② UI 侧对未知态**保守处理**：操作列白名单遇到未知态只读（不给启停/推进入口），
防"下一次新增状态词又误判"；③ 验收脚本对**实测真实数据**（本例 `running×4 + done×1`）
逐条断言映射结果与中文词条，不用构造的理想样本。
**判据：任何 `map[x] || 默认值` 写法都要问——漏词时这个默认值会不会被当成真实语义使用？会 → 必修。**

## 16. 「无活动」是负信号，不能直接当判定依据（卡点/超时类功能首版坑）｜#29 H4 实测

巡检/卡点/超时类功能想把「N 小时没动静」判成异常。**坑点：审计日志里「没有新行」既可能是"任务没卡"，也可能是"根本没落审计"**——照直觉写「N 小时无新行 = 卡点」，会把**所有安静的正常任务**报成卡点（假阳性地狱），且窗口外的历史完全失真。这是 #12「假绿三兄弟」的**姊妹坑**：#12 是「把取不到数当 0 条」，本条是「把没有信号当有问题」。解法（已验证）：**不做"无活动"判定，改判"有阻塞签名 + 之后无接续"**——只对「存在阻塞终态行（reject/error/fail）」的聚合键计时，且只取该键**最新一行**（之后有更新行即视为已接续、不报）；把负信号转成**可证伪的正信号**。误报防线用 5 例逐条堵住（已接续 / 未达 SLA / 正常行 / 无签名失败 / 单独 403），并用**真实数据回验**证明「未达 SLA 正确不报、达到 SLA 才报」。**判据：任何"检测异常/缺失"的功能，判据必须是"存在某条可核对的签名"而非"缺少活动"——负信号无法证伪，正信号才能。**

## 17. 验收脚本别把「运行环境差异」变成「验收不通过」｜PR #33 CI 未通过实测

在 CI / 别人机器上跑 `npm run verify:*` 类验收脚本，报出来的错**未必是业务代码的问题**。**坑点（本 PR 亲踩）**：验收脚本用 `createRequire` 去加载 `node_modules` 里的工具包（`typescript` 等）时，一旦运行环境**没有 node_modules**（干净检出 / 未跑 `npm ci`），脚本会抛**未捕获的 `MODULE_NOT_FOUND` 堆栈**直接崩溃——表现与「断言不通过」几乎一样，排查方向被带偏到业务代码上，白的查半天。这是 #12「假绿三兄弟」的**第三面**：#12 防「取不到数当 0 条」（假绿），本条防「环境缺依赖当业务错」（**假红**）。更隐蔽的一层：把「到哪找 node_modules」隐含寄托在「当前工作目录 = 仓库根」上，一旦脚本在别处被调用（`cd` 过的 shell / 流水线不同 stage / 被当 lib import）就静默失效。解法（已验证）：① **前置就绪性检查**——脚本开头（**早于任何 `require`**）断言 `node_modules` 与关键工具包存在，缺则**显式报错 + 给出处置命令（`npm ci`）**，并给**专属退出码 2**，与「验收不通过（1）」区分开；② 报错文案写明「本次验收未运行，禁止据此判通过或不通过」；③ **不写任何平台/CI 特定路径假设**，靠 `path.resolve(__dirname, '..','..')` 自锚定仓库根，本地缺 node_modules 时同款生效。**判据：验收脚本的失败必须能区分三类——「判据不通过」/「环境未就绪」/「脚本自身崩溃」，三者混在一起时 CI 红是噪点而不是信号。**

## 18. `Card title` 里塞 `Space`：长文本会被 flex 压到「单字符宽」逐字竖排｜Issue #9 实测

**现象**：看板「工人状态」卡片里，工人名（如 `Q W E N W O R K - W O R K E R - 0 1`）被渲染成**逐字竖排**，卡片被撑到 190+ px 高；短名（`M`/`Y`）正常，故极易被当成「数据问题」而非「样式问题」。
**根因（TDesign Card 真实 DOM 三层叠加，缺一不复现）**：
```
.t-card__header（flex, space-between）
  .t-card__header-wrapper（flex:1, display:flex）
    <div>（无类名！Card.js 内部包一层；flex item，min-width:auto）  ① 不收缩
      .t-card__title（TDesign 默认 word-break:break-all）          ② min-content = 单字符宽
        .t-space > .t-space-item（默认 min-width:auto）             ③ 跟着被压到 1 字宽
  .t-card__actions（float:right）
```
① 无类名 div 是**真正卡住收缩的那一层**——只给 `.t-card__title` 加 `min-width:0` 无效（这是首版踩坑，测试仍溢出）；② `word-break:break-all` 让标题的 min-content 缩到单字符，flex 于是放心把它压到 1 字宽；③ `.t-space-item` 默认 `min-width:auto`，一起被压 → 每字符断行。
**解法（已验证）**：逐层放行收缩 + 名称项单行省略号，落**全局**而非单组件（覆盖 WorkerCard / TaskItem 等所有 `Card title + Space`）：
```css
.t-card__header-wrapper { min-width: 0; }
.t-card__header-wrapper > div:has(> .t-card__title) { flex: 1 1 auto; min-width: 0; } /* ① 关键 */
.t-card__title:has(> .t-space) { flex: 1 1 auto; min-width: 0; overflow: hidden; }
.t-card__title > .t-space { display: flex; flex-wrap: nowrap; width: 100%; max-width: 100%; min-width: 0; }
.t-card__title > .t-space > .t-space-item { min-width: 0; }
.t-card__title > .t-space > .t-space-item:first-child,
.t-card__title > .t-space > .t-space-item:last-child { flex: 0 0 auto; }        /* 徽章/标签不压 */
.t-card__title > .t-space > .t-space-item:not(:first-child):not(:last-child) { flex: 1 1 auto; min-width: 0; }
.t-card__title > .t-space > .t-space-item:not(:first-child):not(:last-child) > span {
  display: block; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
```
**验证（真实构建产物 + headless Chromium 端到端）**：`npm run build` 后本地起静态服务、拦截 `?action=dashboard` 注入真实工人名，量得标题高度 **192px → 25px**、`titleRight ≤ cardRight`（无溢出）、名称 `text-overflow: ellipsis` 生效。**判据：flex 布局里出现「文本逐字竖排 / 元素莫名超高」时，先查父链上每一层 flex item 的 `min-width`（尤其框架内部无类名的包裹 div）与文本 `word-break`；只改最内层必然不够——收缩链上有一环不松，整条链都压不动。**
**来源**：Issue #9（用户截图报障）／CodeBuddy 修复 PR（`fix/worker-card-title-vertical-wrap`）。

## 19. 布尔位「只认显式 true、非 true 不发字段」是授权类变量的唯一安全口径｜#36 G0 实测

给接口加「预授权开工」布尔位（如 `work_mode`）时，首版直觉是"发一个布尔值"：
`JSON.stringify({ body, work_mode: workMode })`。这有三重坑：
① 把 `"true"`（字符串）/ `1`（数字）/ 缺省 都当成"接近 true"→ 越权推导；
② 恒发 `work_mode: false`，下游若对未知字段静默剥离，**你无法从请求体判断布尔位到底生效没有**
（真源被"发了但被丢掉"掩盖）；
③ 审计没落布尔位 → 事后无法复核"这次派发带权没有"（评论即凭证链断）。
**解法（已验证）**：① 只认**显式 `=== true`**，其余一律 false（`body.work_mode === true`）；
② 出网请求体用三元收敛为 `workMode === true ? { body, work_mode: true } : { body }`——
**非 true 时字段根本不出现**（零外溢，且下游剥离与否一目了然）；
③ 布尔位随审计行落档（`cnb_relay_log.work_mode`），全链可回溯。
**判据：授权/权限类布尔变量，判据必须是「显式等于 true」，且"未授权"表现为"字段不存在"而非"字段为 false"——前者才能与「下游静默剥离」区分开。**

## 20. 给「失败签名」匹配器加输入字段，先问「正常行会不会也被命中」｜#36 G0 实测

消费侧 `rowToHaystack` 把审计行压成可匹配文本再喂给缺口规则。G0 落地后要把
`work_mode` 布尔位纳入匹配，最直接的做法是 `row.work_mode === false ? 'work_mode false' : undefined`。
**这是误报风暴**：只读通道（工位简报 / 公告跟帖）本就该是 `work_mode:false` + `result:success`，
一加上去，**全部正常只读行都会命中「带权失配」规则**（狼来了，比漏报更伤信任）。
**解法（已验证）**：加**复合条件**——仅当 `work_mode === false` **且该行是失败**
（`result === 'error' || 'reject'`）时才拼成签名；正常只读行不拼。
**判据：往「缺口/异常」匹配器的输入里加任何新字段前，先造一条"该字段合法出现且一切正常"的样本，
确认它不被命中；只加字段不加 result 语境条件 = 把基线噪声变成告警。**（承 #12「假绿三兄弟」同源纪律：
判据的**分母**必须被想清楚。）
**来源**：Issue #36 §2.1 G0 派发侧落地（PR `auto/issue36-work-mode-passthrough`）。

## 21. 验收夹具写死绝对时间戳 = 测试随真实时间腐烂（time-rotted test）｜Issue #8 接单实测

**现象**：`npm run verify:ops-signal` 由 **75/75 全绿** 静默退化为 **71/75**（4 项 DOM 数据态断言红），
`npm run verify:stuck-clock` 由 66/66 退化为 **65/66**（1 项红）——**代码一行没改，测试自己变红了**。
报告里那一刻 `main` 是干净的、无人动过这两个文件。

**根因**：DOM 数据态断言走的是**真实时钟**路径——`fetchOpsSignalScan({ hours: 24 })` 内部
按 `Date.now()` 做 `filterByWindow(rows, 24, now)` 窗口过滤；而夹具 `created_at` 写的是
**绝对历史日期**（`2026-09-12T01:26:14Z`）。测试写就当天（09-12）在 24h 窗口内 → 绿；
真实时间一旦越过「固定日期 + 24h」（本次 09-14 已 45h+），夹具行被窗口**全部剔除** →
计数锚点渲染 0 而非 2 → 断言必红。**测试的有效期被写进了它的夹具里。**

**判定法（三条问句，任一命中即疑似时弊）**：
① 断言依赖「截至现在的窗口」？（含 `24h`/`1h`/`近 N 天` 语义）
② 夹具时间戳是**日期字面量**而非「N 分钟前」？
③ 断言文案里写死了日期（如"含 2026-09-12"）？
→ ①②同为是 = 定时炸弹；③ 为是 = 换天必红。

**解法（已验证）**：
1. **夹具相对化**——真实时钟路径的夹具一律用 `agoMinutes(n)` / `n(minutesAgo)` 生成
   （基于 `Date.now()` / `NOW = Date.now()`）；断言用 **N 的精确值**（如「31h → waitedMinutes = 1860」）
   而非绝对日期，等时长断言仍逐条可复核，却不再随真实时钟漂移；
2. **注入 NOW 的纯函数测试可保留固定基准**——但**同一批夹具若同时喂真实时钟路径**，
   必须以它为准相对化（本仓即此：`CASES` 既喂 `evaluateStuck(row, NOW)` 又喂 DOM 渲染）；
3. **日期断言改为"今天"**——把 `/2026-09-12/` 换成
   `new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai'}).format(new Date())`，
   口径不变（仍证明走 format.ts 的 Asia/Shanghai 转换），但不再锁死某一天。

**验证（已验证）**：修复后 `verify:ops-signal` **75/75**、`verify:stuck-clock` **66/66**，
另三套（48/43 + workflow-crud 后端数据型 1 项）无回归；`build` rc=0；`ts:compare` 无新增。
**判据：任何"截至现在的窗口"类断言，夹具时间戳必须相对当前时刻生成；日期字面量进夹具 = 给测试设了保质期。**
**来源**：Issue #8（CEO「接单」实测巡检全绿假象被戳破）／CodeBuddy 修复 PR（`fix/verify-time-rotted-fixtures`）。
