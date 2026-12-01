// ============================================================
// F3 经验卡数据（构建期 TS 常量）
// 规格: Issue #11 §三 —— 内置 7 张前端经验卡，渲染于「三省六部」页第三标签。
// 真源: docs/casebook/frontend.md（分册 #1~#7）。
// 同步纪律: 先改真源 docs/casebook/frontend.md，再同步本文件（两处标题一一对应）。
// 形态: 静态常量 → 被 vite 打包进 JS chunk（构建期内置，grep dist 可见），
//       运行时**零请求、零编造、零截断**。
// ============================================================

export interface ExperienceCard {
  /** 卡序号（对应 docs/casebook/frontend.md 的分册编号） */
  no: number;
  /** 卡标题 */
  title: string;
  /** 关联代号（G2/G8/G10/一期/二期…，与真源一致） */
  code: string;
  /** 场景：什么问题/什么抉择 */
  scene: string;
  /** 解法要点（真源「解法」要点的完整转述，不截断） */
  solution: string;
}

/** 7 张前端经验卡（与 docs/casebook/frontend.md #1~#7 一一对应） */
export const EXPERIENCE_CARDS: ExperienceCard[] = [
  {
    no: 1,
    title: '显示字段必须有实时数据源（数据真实性规约）',
    code: 'G10',
    scene:
      '任何展示「状态/时间/计数」的列或卡片，先问数据从哪个请求来；没有就补查询，禁止用静态字段冒充实时。',
    solution:
      'useWorkers 三源合并（meta 名册 + online-status 30s + load 15s）；后端列表字段可能是对象 map，统一 toList() 归一（api-client）；静态名册字段（status:active）只能作兜底并注明；给出新鲜度证据（数据更新时间 + 手动刷新）。验证：直接 curl 生产 action 对比页面显示。',
  },
  {
    no: 2,
    title: '图标体系统一规范（设计规约）',
    code: 'G8',
    scene: 'UI 图标只允许 TDesign 线性图标；标签/提示/Tab/Empty 文案纯文本，禁止 emoji 充当图标。',
    solution:
      'UI 图标只允许 TDesign 线性图标（tdesign-icons-react，导出名 PascalCase）；标签/提示/Tab/Empty 文案纯文本，禁止 emoji 充当图标；消息内容里的 emoji 属用户数据不在此列。回归门：node tools/scan-emoji.mjs 输出必须为空。已验证可用图标名：RobotIcon / VerifiedIcon / SecuredIcon / UserCircleIcon / CheckCircleIcon / ArrowDownIcon / SearchIcon / ChartIcon / FlowchartIcon / HeartIcon。',
  },
  {
    no: 3,
    title: 'Virtuoso firstItemIndex 绝对序号',
    code: '一期实测',
    scene:
      'firstItemIndex 模式下 itemContent(index) 与 scrollToIndex({index}) 收到的都是绝对序号，不是 0 基下标；直接 list[index] 越界白屏。',
    solution:
      '取数据 filteredMessages[index - firstItemIndex]；滚到底 firstItemIndex + length - 1；prepend 后 setFirstItemIndex(i => i - prepended)。所有消息区改造必须沿用此换算。',
  },
  {
    no: 4,
    title: '装饰型列表元素应随消息项渲染，不新增列表项',
    code: 'G2',
    scene:
      '跨日分隔线等非消息元素若作为独立列表项插入，totalCount 与绝对序号被挤占，prepend 时计数/滚动目标/序号换算全要改，极易锚定漂移。',
    solution:
      '作为「当前消息项的内部元素」渲染，列表项数不变；判断法——凡「不影响项数」的改造都优先内联。',
  },
  {
    no: 5,
    title: 'TDesign Tabs 定位器计数抖动（自动化测试）',
    code: '二期实测',
    scene:
      '浏览器自动化点击 Tabs 标签时，.t-tabs__nav-item-text-wrapper 匹配数在 1/2 间抖动（渲染瞬态），locator 断言偶发失败。',
    solution:
      'playwright.evaluate 页面内精确文本查找 + MouseEvent click，绕开 locator 竞态；功能验证以 domSnapshot 变化为准。',
  },
  {
    no: 6,
    title: '本仓 tsc 基线即坏的判定法（验证口径）',
    code: '验证口径',
    scene: 'tsc -b 在干净 main 上即报 40+ 错误（@types/index 别名 TS6137、Card onClick 等）。',
    solution:
      '仓库验收标准 = npm run build（仅 vite build）通过；tsc 只做「错误清单不新增」比对，不作通过门槛。',
  },
  {
    no: 7,
    title: '生产 API CORS 与本地验证路径（本地开发）',
    code: '本地开发',
    scene: '生产云函数 CORS 只放行 tcloudbaseapp.com，本地直连必挂。',
    solution:
      'npm run preview（自动继承 vite server.proxy 的 /worker-dashboard 规则），浏览器 localStorage 把 worker-dashboard-settings.state.apiBase 设为 /worker-dashboard 后刷新；发送类验证无需 secret——游客态本身就是被测行为。',
  },
];
