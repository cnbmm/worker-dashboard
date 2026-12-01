#!/usr/bin/env node
// ============================================================
// H4 卡点时钟（超时识别 · 只读）对抗式验收脚本 —— 可外部观测、可复核
// ============================================================
// 判据来源：Issue #29【诏令·提案】H4「卡点超时升级链」（P0）。
//   ① 四类卡点逐类可识别（阻塞签名 + 超时判据，均用真实审计行形态）；
//   ② 误报防线：正常行 / 已接续的失败 / 未达 SLA 的等待 一律不得报卡点；
//   ③ SLA 阈值逐条对齐提案：等派发 30min / 等人工 240min / 等评审 1440min；
//   ④ 零写动作：本模块只读 —— 不发写请求、不自动催办、不自动升级；
//   ⑤ 「计时不可用」与「0 条卡点」严格区分（防假绿，CASEBOOK frontend #8/12 同类）；
//   ⑥ 锚点齐全 + 已等时长可复核；
//   ⑦ DOM 契约：卡点区锚点齐全，界面显式声明「只计时 · 不催办」。
//
// 做法：把**真实实现**用 TypeScript 编译成 ESM 到临时目录后 import，
//   **不复制、不重写逻辑**；断言全部打在真实导出上。
//
// 用法: node tools/verify/stuck-clock.mjs
// 退出码: 0 = 全部通过；1 = 有失败
// ============================================================

import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

// ---- 前置：编译依赖就绪性（**平台无关的硬前置**）----
// 背景（PR #33 CI 未通过根因 · Issue #29 H4 实战）：
//   本脚本用 TypeScript 编译器 API 编译真实实现，需本仓 node_modules 下的 `typescript`
//   包与 `node_modules` 目录本身（symlink 到临时目录，供编译产物解析裸模块与路径别名）。
//   ★ 若依赖未就绪（干净检出 / 未跑 npm ci / 在别处调用）而直接 require，会抛未捕获的
//     MODULE_NOT_FOUND 堆栈 —— 表现为「脚本崩溃」，极易被误读成「验收不通过」，
//     把排查方向带偏到业务代码上。
//   纪律：验收脚本不因**环境**缺依赖而失败；缺依赖必须显式报错 + 给出处置（npm ci），
//   并以**专属退出码 2** 与「验收不通过（1）」区分开（未运行 ≠ 不通过）。
//   ★ 本检查先于任何 require，且不依赖任何平台/CI 特定环境（本地缺 node_modules 时同款生效）。
const missingPrereq = [];
if (!fs.existsSync(path.join(ROOT, 'node_modules'))) missingPrereq.push('node_modules（先执行 npm ci）');
if (!fs.existsSync(path.join(ROOT, 'node_modules', 'typescript', 'lib', 'typescript.js'))) {
  missingPrereq.push('node_modules/typescript（先执行 npm ci）');
}
if (missingPrereq.length > 0) {
  console.error('❌ 验收前置未就绪（环境依赖缺失，非验收不通过）：');
  for (const m of missingPrereq) console.error(`   - ${m}`);
  console.error('   本次验收未运行，禁止据此判「通过」或「不通过」（CASEBOOK frontend #12：取不到数 ≠ 0 条）。');
  process.exit(2);
}

const ts = require(path.join(ROOT, 'node_modules', 'typescript', 'lib', 'typescript.js'));

let pass = 0;
let fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) {
    pass += 1;
    console.log(`  ✅ ${name}`);
  } else {
    fail += 1;
    failures.push(name + (detail ? ` —— ${detail}` : ''));
    console.log(`  ❌ ${name}${detail ? ` —— ${detail}` : ''}`);
  }
}

// ---- 步骤 0：编译真实实现到临时目录（不改仓库、不留产物）----
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-stuck-clock-'));
const outDir = path.join(workDir, 'out');

const entryFiles = [
  path.join(ROOT, 'src', 'config', 'stuck-task-rules.ts'),
  path.join(ROOT, 'src', 'services', 'stuck-clock.ts'),
  path.join(ROOT, 'src', 'services', 'ops-signal.ts'),
  path.join(ROOT, 'src', 'config', 'ops-signal-rules.ts'),
  path.join(ROOT, 'src', 'components', 'business', 'ops-signal-panel.tsx'),
  path.join(ROOT, 'src', 'utils', 'format.ts'),
  path.join(ROOT, 'src', 'services', 'api-client.ts'),
  path.join(ROOT, 'src', 'stores', 'settings-store.ts'),
];

const options = {
  target: ts.ScriptTarget.ES2020,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  outDir,
  rootDir: ROOT,
  noEmitOnError: false,
  skipLibCheck: true,
  strict: true,
  jsx: ts.JsxEmit.ReactJSX,
  baseUrl: ROOT,
  paths: {
    '@app-types/*': ['types/*'],
    '@types/*': ['types/*'],
    '@config/*': ['src/config/*'],
    '@services/*': ['src/services/*'],
    '@stores/*': ['src/stores/*'],
    '@utils/*': ['src/utils/*'],
    '@hooks/*': ['src/hooks/*'],
  },
};
ts.createProgram(entryFiles, options).emit();

const linkDir = path.join(workDir, 'node_modules');
if (!fs.existsSync(linkDir)) fs.symlinkSync(path.join(ROOT, 'node_modules'), linkDir, 'dir');

const stuckPath = path.join(outDir, 'src', 'services', 'stuck-clock.js');
const rulesPath = path.join(outDir, 'src', 'config', 'stuck-task-rules.js');
const svcPath = path.join(outDir, 'src', 'services', 'ops-signal.js');
const panelPath = path.join(outDir, 'src', 'components', 'business', 'ops-signal-panel.js');

if (!fs.existsSync(stuckPath) || !fs.existsSync(rulesPath)) {
  console.error('❌ 编译真实实现失败：未产出目标模块，验收无法进行（不是通过）');
  process.exit(1);
}


// ---- 加载器钩子：还原路径别名 + import.meta.env 垫片 ----
const OUT = pathToFileURL(outDir).href;
const { register } = await import('node:module');
register(
  `data:text/javascript,${encodeURIComponent(`
    const OUT = ${JSON.stringify(OUT)};
    const ALIAS = { '@config/': '/src/config/', '@services/': '/src/services/', '@stores/': '/src/stores/', '@utils/': '/src/utils/', '@hooks/': '/src/hooks/', '@app-types/': '/types/', '@types/': '/types/' };
    export async function resolve(spec, ctx, next) {
      for (const [prefix, target] of Object.entries(ALIAS)) {
        if (spec.startsWith(prefix)) {
          const rest = spec.slice(prefix.length);
          return { url: OUT + target + rest + '.js', shortCircuit: true };
        }
      }
      if (!spec.endsWith('.js') && (spec.startsWith('./') || spec.startsWith('../'))) {
        try { return await next(spec, ctx); }
        catch { try { return await next(spec + '.js', ctx); } catch { return next(spec + '.tsx', ctx); } }
      }
      // 裸模块（如 dayjs/plugin/utc 无扩展名）先原样，失败补 .js（CASEBOOK 同类环境坑）
      try { return await next(spec, ctx); }
      catch (e) {
        if (!spec.startsWith('.') && !spec.endsWith('.js') && !spec.endsWith('.json')) {
          return next(spec + '.js', ctx);
        }
        throw e;
      }
    }
    export async function load(url, ctx, next) {
      if (url.endsWith('.json')) {
        const { readFileSync } = await import('node:fs');
        const text = readFileSync(new URL(url), 'utf8');
        return { format: 'module', shortCircuit: true, source: 'export default ' + text + ';' };
      }
      if (url.startsWith('file:') && url.includes('/out/')) {
        const { readFileSync } = await import('node:fs');
        let src = readFileSync(new URL(url), 'utf8');
        if (src.includes('import.meta.env')) {
          src = 'const __VITE_ENV__ = globalThis.__IMPORT_META_ENV__;\\n' + src.split('import.meta.env').join('__VITE_ENV__');
        }
        return { format: 'module', shortCircuit: true, source: src };
      }
      return next(url, ctx);
    }
  `)}`,
);

if (!globalThis.__IMPORT_META_ENV__) {
  globalThis.__IMPORT_META_ENV__ = { VITE_API_BASE: '', VITE_API_SECRET: '', VITE_ORCHESTRATOR_BASE: '' };
}
if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}
if (!globalThis.window) globalThis.window = globalThis;

const panelSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'business', 'ops-signal-panel.tsx'), 'utf8');
const stuckSrc = fs.readFileSync(path.join(ROOT, 'src', 'services', 'stuck-clock.ts'), 'utf8');

const stuck = await import(pathToFileURL(stuckPath).href);
const rules = await import(pathToFileURL(rulesPath).href);
const svc = await import(pathToFileURL(svcPath).href);

// "现在"基准 —— Issue #8 接单实测（时弊测试修复）：
//   原实现把 NOW 固定为 2026-09-12T12:00:00Z，夹具 created_at 亦写死绝对日期。
//   判据 ⑧ 的 DOM 数据态断言走真实 `fetchOpsSignalScan({ hours: 24 })`，
//   内部按 `Date.now()` 做窗口过滤；真实时间一旦越过「固定日期 + 24h」，
//   夹具行被窗口剔除、卡点计数由 1 变 0 —— 测试随真实时间腐烂（time-rotted test）。
//   故：NOW 锚定真实当前时刻，夹具时间戳统一用「N 分钟前」相对量表达
//   （等时长断言用 N 的精确值，仍逐条可复核，不因真实时钟漂移）。
const NOW = Date.now();
/** N 分钟前的 ISO 时间（相对 NOW，窗口内/外可控） */
const n = (minutesAgo) => new Date(NOW - minutesAgo * 60000).toISOString();

console.log('\n══ H4 卡点时钟（超时识别 · 只读）· 对抗式验收 ══\n');

// ------------------------------------------------------------
// 判据 ①：四类卡点逐类可识别（真实审计行形态 + 超时）
// ------------------------------------------------------------
console.log('判据 ① 四类卡点可识别（阻塞签名 + 超时判据）');

const CASES = [
  {
    name: 'relay_channel_down（通知通道故障 · 等派发 ≥30min）',
    expect: 'relay_channel_down',
    row: {
      _id: 'stuck-relay-1', action: 'issue-comment', result: 'reject',
      reason: 'relay not configured: CNB_API_TOKEN missing',
      from: 'qingyan', issue: 8, created_at: n(1140), // 19h 前 > 30min
    },
  },
  {
    name: 'permission_blocked（权限受阻 · 等人工 ≥4h）',
    expect: 'permission_blocked',
    row: {
      _id: 'stuck-perm-1', action: 'journal', result: 'reject',
      reason: 'not in registry', from: 'CodeBuddy', issue: 23,
      created_at: n(480), // 8h 前 > 4h
    },
  },
  {
    name: 'build_blocked（构建失败未接续 · 等评审 ≥24h）',
    expect: 'build_blocked',
    row: {
      _id: 'stuck-build-1', action: 'build', result: 'error',
      reason: 'stage 1 build failed: npm run build rc=1', from: '工部',
      target: 'cnb-abc-1k29it117', created_at: n(1860), // 31h 前 > 24h
    },
  },
  {
    name: 'unclaimed_orphan（投递后无接续 · 等派发 ≥30min）',
    expect: 'unclaimed_orphan',
    row: {
      _id: 'stuck-orphan-1', action: 'dm', result: 'reject',
      reason: 'delivered no follow-up after 3h', from: 'mochi', target: 'qingyan',
      created_at: n(240), // 4h 前 > 30min
    },
  },
];

for (const c of CASES) {
  const hits = stuck.evaluateStuck([c.row], NOW);
  check(`卡点「${c.name}」可被识别`, hits.some((h) => h.ruleId === c.expect), `实际命中 ${hits.map((h) => h.ruleId).join(',') || '无'}`);
}

check('卡点清单条目数 = 4（四类阻塞签名逐条对齐）', rules.STUCK_RULES.length === 4, `实际 ${rules.STUCK_RULES.length}`);
check('每条规则都有 label/waitingOn/reason/patterns/suggestion（无装饰性空条目）',
  rules.STUCK_RULES.every((r) => r.label && r.waitingOn && r.reason && r.patterns.length > 0 && r.suggestion));

// ------------------------------------------------------------
// 判据 ②：SLA 阈值逐条对齐提案（#29 H4 原文）
// ------------------------------------------------------------
console.log('\n判据 ② SLA 阈值对齐提案（等派发 30min / 等人工 240min / 等评审 1440min）');
check('SLA：等派发 = 30 分钟', rules.STUCK_SLA_MINUTES.dispatch === 30, `实际 ${rules.STUCK_SLA_MINUTES.dispatch}`);
check('SLA：等人工 = 240 分钟（4 小时）', rules.STUCK_SLA_MINUTES.human === 240, `实际 ${rules.STUCK_SLA_MINUTES.human}`);
check('SLA：等评审 = 1440 分钟（24 小时）', rules.STUCK_SLA_MINUTES.review === 1440, `实际 ${rules.STUCK_SLA_MINUTES.review}`);
check('SLA 判据为二进制：达阈值即 true', stuck.isOverdue('dispatch', 30) === true && stuck.isOverdue('dispatch', 29) === false);
check('SLA 判据：等人工 239min 不报、240min 报', stuck.isOverdue('human', 239) === false && stuck.isOverdue('human', 240) === true);

// ------------------------------------------------------------
// 判据 ③：误报防线（已接续 / 未超时 / 正常行 一律不报）
// ------------------------------------------------------------
console.log('\n判据 ③ 误报防线（狼来了比漏报更伤信任）');

// ① 已接续：同一 issue 的失败行**之后**有更新的成功行 → 不构成"无接续"
const resumed = stuck.evaluateStuck([
  { _id: 'r1', action: 'journal', result: 'reject', reason: 'not in registry', from: 'CodeBuddy', issue: 23, created_at: n(600) },
  { _id: 'r2', action: 'journal', result: 'success', reason: '', from: 'CodeBuddy', issue: 23, created_at: n(10) },
], NOW);
check('已接续（失败后有更新行）不报卡点', resumed.length === 0, `误报 ${resumed.map((o) => o.ruleId).join(',')}`);

// ② 未达 SLA：权限受阻只等了 1h（< 4h）
const notYet = stuck.evaluateStuck([
  { _id: 'y1', action: 'journal', result: 'reject', reason: 'not in registry', from: 'CodeBuddy', issue: 23, created_at: n(60) },
], NOW);
check('未达 SLA 的等待不报卡点（等 1h < 4h）', notYet.length === 0, `误报 ${notYet.map((o) => o.ruleId).join(',')}`);

// ③ 正常行：成功行 / 无阻塞签名
const normal = stuck.evaluateStuck([
  { _id: 'ok1', action: 'journal', result: 'success', from: 'qingyan', issue: 26, created_at: n(6000) },
  { _id: 'ok2', action: 'dm', result: 'success', from: 'qingyan', target: 'mochi', created_at: n(6000) },
  { _id: 'ok3', action: 'issue-comment', result: 'success', from: 'mochi', issue: 8, created_at: n(6000) },
], NOW);
check('正常成功行不报卡点', normal.length === 0, `误报 ${normal.map((o) => o.ruleId).join(',')}`);

// ④ 失败但无阻塞签名：失败的 reason 不在卡点清单里（不猜测）
const unknownFail = stuck.evaluateStuck([
  { _id: 'u1', action: 'build', result: 'error', reason: 'flake8 lint warning: unused import', from: '工部', created_at: n(6000) },
], NOW);
check('失败但无阻塞签名 → 不报卡点（白名单式，不猜）', unknownFail.length === 0, `误报 ${unknownFail.map((o) => o.ruleId).join(',')}`);

// ⑤ 单独出现 403 不判（误报压线，与 ops-signal 同口径）
check('误报防线：单独 403 不作为卡点签名', stuck.matchStuckRules({ reason: 'upstream returned 403' }).length === 0);

// ------------------------------------------------------------
// 判据 ④：等时长计算正确（时钟的第一性产物）
// ------------------------------------------------------------
console.log('\n判据 ④ 等时长计算（时钟可复核）');
const perm = stuck.evaluateStuck([CASES[1].row], NOW)[0];
check('等时长：8 小时前起的权限受阻 → waitedMinutes = 480', perm && perm.waitedMinutes === 480, `实际 ${perm && perm.waitedMinutes}`);
const build = stuck.evaluateStuck([CASES[2].row], NOW)[0];
check('等时长：31 小时前的构建失败 → waitedMinutes = 1860', build && build.waitedMinutes === 1860, `实际 ${build && build.waitedMinutes}`);
check('卡点按等时降序排列（等最久的排最前）',
  (() => { const list = stuck.evaluateStuck(CASES.map((c) => c.row), NOW); return list.every((o, i) => i === 0 || list[i - 1].waitedMinutes >= o.waitedMinutes); })());
check('每条卡点带 slaLabel / slaMinutes（阈值可复核）', perm.slaLabel.includes('4 小时') && perm.slaMinutes === 240, `${perm.slaLabel}/${perm.slaMinutes}`);

// ------------------------------------------------------------
// 判据 ⑤：零写动作（只计时，绝不催办/升级）
// ------------------------------------------------------------
console.log('\n判据 ⑤ 零写动作（不自动催办、不自动升级）');
const forbidden = ["method: 'POST'", 'method: "POST"', 'method: \'PATCH\'', 'retry', 'post_issue_comment', 'inbox-patch', 'escalate('];
for (const token of forbidden) {
  check(`服务层不含写/催办/升级动作：\`${token}\``, !stuckSrc.includes(token), `发现 ${token} —— 违反"只计时"红线`);
}
check('服务层无 fetch / 无网络调用（纯函数内核）', !stuckSrc.includes('fetch('));

// ------------------------------------------------------------
// 判据 ⑥：不可用 ≠ 0 条卡点（防假绿）+ 共享只读拉取
// ------------------------------------------------------------
console.log('\n判据 ⑥ 计时不可用 ≠ 0 条卡点（防假绿）');
const clockDown = stuck.buildStuckClock({ available: false, rows: [], scannedRows: 0, totalRows: 0, hours: 24, error: 'relay 不可用：HTTP 502' });
check('不可用态：available=false', clockDown.available === false);
check('不可用态：observations 为空数组（不伪造卡点）', Array.isArray(clockDown.observations) && clockDown.observations.length === 0);
check('不可用态：带明确 error 文案（不静默）', typeof clockDown.error === 'string' && clockDown.error.includes('502'));
const clockOk0 = stuck.buildStuckClock({ available: true, rows: [], scannedRows: 0, totalRows: 0, hours: 24 });
check('可用且 0 条：available=true 且 observations 为空（与不可用态语义可区分）', clockOk0.available === true && clockOk0.observations.length === 0);
check('不可用态与 0 条在数据结构上可区分（available 是唯一判据）', clockDown.available !== clockOk0.available);

// 共享只读拉取：fetchOpsSignalScan 一次请求同时产出缺口信号与卡点时钟
const realFetch = globalThis.fetch;
const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), method: init?.method || 'GET' });
  return { ok: true, status: 200, json: async () => ({ ok: true, data: [CASES[1].row, { _id: 'n1', action: 'journal', result: 'success' }], total: 2 }), text: async () => '' };
};
const scan = await svc.fetchOpsSignalScan({ hours: 24 });
check('一次只读拉取同时产出缺口信号与卡点时钟（零额外请求）', scan.stuck !== undefined && calls.length === 1, `请求数 ${calls.length}`);
check('拉取全程只发 GET（零写请求）', calls.every((c) => c.method === 'GET'), JSON.stringify(calls));
check('卡点时钟随扫描携带（同一快照口径）', scan.stuck.hours === 24 && scan.stuck.available === true);
globalThis.fetch = realFetch;

// ------------------------------------------------------------
// 判据 ⑦：锚点齐全（无锚点的告警 = 新的考古）
// ------------------------------------------------------------
console.log('\n判据 ⑦ 可复核锚点');
check('权限受阻卡点带 issueNo 锚点', perm.anchors.issueNo === 23, `实际 ${perm.anchors.issueNo}`);
check('权限受阻卡点带 logId 锚点', perm.anchors.logId === 'stuck-perm-1');
check('构建失败卡点带 buildSn 锚点', build.anchors.buildSn === 'cnb-abc-1k29it117', `实际 ${build.anchors.buildSn}`);
check('每条卡点带原文摘录（≤160 字）', perm.anchors.excerpt.length > 0 && perm.anchors.excerpt.length <= 160);
check(
  '每条卡点带 sinceAt（等待起点可回溯）',
  typeof perm.sinceAt === 'string' && !Number.isNaN(Date.parse(perm.sinceAt)),
  `实际 ${perm.sinceAt}`,
);
// 行为级锚点完备性：全部卡点至少有一个锚点
const allObs = stuck.evaluateStuck(CASES.map((c) => c.row), NOW);
check('全部卡点至少有一个锚点（issueNo/logId/buildSn/excerpt 至少一项）',
  allObs.every((o) => o.anchors.issueNo !== undefined || o.anchors.logId || o.anchors.buildSn || o.anchors.excerpt));

// ------------------------------------------------------------
// 判据 ⑧：计数口径 + DOM 契约
// ------------------------------------------------------------
console.log('\n判据 ⑧ 计数口径与 DOM 契约');
const byKind = stuck.countByWaitKind(allObs);
check('按等待类型计数键齐全（dispatch/human/review）', Object.keys(byKind).length === 3, JSON.stringify(byKind));
check('计数一致性：三型合计 == 卡点总数',
  Object.values(byKind).reduce((a, b) => a + b, 0) === allObs.length, JSON.stringify({ byKind, total: allObs.length }));
check('等派发型卡点计数 = 2（relay_channel_down + unclaimed_orphan）', byKind.dispatch === 2, `实际 ${byKind.dispatch}`);

const DOM_CONTRACT = {
  '卡点条数锚点 stuck-count': 'data-testid="stuck-count"',
  '计时可用性锚点 stuck-available': 'data-testid="stuck-available"',
  '只计时不催办声明 stuck-waiting-only': 'data-testid="stuck-waiting-only"',
  '只读声明锚点 stuck-manual-only': 'data-testid="stuck-manual-only"',
  '行锚点 stuck-row-': 'stuck-row-',
  '规则锚点 stuck-rule-': 'stuck-rule-',
  '等时长锚点 stuck-waited-': 'stuck-waited-',
  '建议动作锚点 stuck-suggestion-': 'stuck-suggestion-',
  '唯一真源引用 STUCK_RULES': 'STUCK_RULES',
  'SLA 文案引用 STUCK_SLA_LABEL': 'STUCK_SLA_LABEL',
};
for (const [name, token] of Object.entries(DOM_CONTRACT)) {
  check(`DOM 契约存在于视图源码：${name}`, panelSrc.includes(token), `缺 ${token}`);
}
check('界面显式声明「0 条卡点 ≠ 没人在等」（防假绿口径可见）', panelSrc.includes('没人在等') || panelSrc.includes('而非'));

// ------------------------------------------------------------
// 判据 ⑨：零新依赖（无新增 package 依赖）
// ------------------------------------------------------------
console.log('\n判据 ⑨ 零新依赖');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
check('零新依赖：未引入新网络/时间库', !deps['node-fetch'] && !deps['got'] && !deps['ky'] && !deps['luxon'] && !deps['date-fns']);
check('复用既有 dayjs（未新增时间库，仅消费既有依赖）', Boolean(deps['dayjs']));

// ------------------------------------------------------------
// 判据 ⑪：本 PR 不新增任何 TS 错误（`@types/index` 别名类断言 · 回归护栏）
// ------------------------------------------------------------
// 为什么单列一条（PR #33 CI 未通过复盘）：
//   本仓 `npm run ts:compare` 因**基线文件已过期**（tools/ts/ts-baseline.json = 47，
//   而干净 main 上即为 49）暂不可作为绿门，`@types/index` 触发 TS6137 的写法因此
//   **失去自动守卫**（writers 只能靠人肉记忆避免）。本条用**本 PR 新增文件**
//   做白名单式断言，把「不新增同类错误」这条判据在**本任务交付面内**重新锁住：
//   基线是否重设属高危项（Ask-First），不阻塞本任务，但不得因此留下无守卫的裸奔面。
const NEW_FILES = [
  'src/config/stuck-task-rules.ts',
  'src/services/stuck-clock.ts',
  'src/components/business/ops-signal-panel.tsx',
];
const aliasOffenders = NEW_FILES.filter((f) => {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  return /from\s+'@types\/index'/.test(src);
});
check(
  '本 PR 新增/改动文件未引入 `@types/index` 别名（不新增 TS6137）',
  aliasOffenders.length === 0,
  aliasOffenders.join(','),
);
// 结构性断言：跨模块共享类型一律走 `@app-types/*`（当前已生效的合规路径）
check(
  '新文件共享类型走 `@app-types/*`（合规路径，与全仓既有写法一致）',
  fs.readFileSync(path.join(ROOT, 'src', 'services', 'stuck-clock.ts'), 'utf8').includes("from '@app-types/index'"),
);

// ------------------------------------------------------------
// 判据 ⑩：真实组件渲染（卡点区在数据态真的出得来，非仅源码级 token）
// ------------------------------------------------------------
console.log('\n判据 ⑩ 真实组件渲染（react-dom/server，真实组件非副本）');
let dataHtml = '';
let renderErr = null;
try {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
  const { OpsSignalPanel } = await import(pathToFileURL(panelPath).href);

  // 数据态：直接写入缓存，避免 fetch 垫片（渲染走真实组件）
  const seeded = svc.buildStuckClock
    ? undefined
    : undefined;
  const scanData = await (async () => {
    const realF = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: true, status: 200,
      json: async () => ({ ok: true, data: [CASES[1].row, { _id: 'ok', action: 'journal', result: 'success' }], total: 2 }),
      text: async () => '',
    });
    const r = await svc.fetchOpsSignalScan({ hours: 24 });
    globalThis.fetch = realF;
    return r;
  })();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['ops-signal', 24], scanData);
  dataHtml = renderToStaticMarkup(
    createElement(QueryClientProvider, { client: qc }, createElement(OpsSignalPanel, { height: '50vh' })),
  );
} catch (e) {
  renderErr = e;
}
check('卡点区真实渲染成功（非仅源码 token）', dataHtml.length > 0 && !renderErr, renderErr ? String(renderErr.message).slice(0, 200) : 'empty');
check('数据态：卡点条数锚点渲染为 1（一条超时卡点）', /data-testid="stuck-count"[^>]*>1</.test(dataHtml), '未渲染出卡点计数');
check('数据态：卡点规则标签出现在 DOM（权限受阻未接续）', dataHtml.includes('权限受阻未接续'), '缺卡点行');
// 等时长用真实时钟计算（dataHtml 经真实 fetch，now 为真实当前时间），故断言"时长形态"而非定值
check('数据态：已等时长按人可读时长渲染（分钟/小时/天）', /(\d+ 分钟|\d+\.\d 小时|\d+\.\d 天)/.test(dataHtml), '缺等时长');
check('数据态：SLA 文案渲染（等人工 ≥4 小时）', dataHtml.includes('≥4 小时') || dataHtml.includes('4 小时'));
check('数据态：只计时不催办声明在 DOM', dataHtml.includes('只计时') && dataHtml.includes('不催办'));

console.log(`\n══ 结果：通过 ${pass} / 失败 ${fail} ══`);
if (fail > 0) {
  console.log('\n失败项：');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
process.exit(0);
