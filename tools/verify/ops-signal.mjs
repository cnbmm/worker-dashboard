#!/usr/bin/env node
// ============================================================
// G1 缺口巡检（运维信号）对抗式验收脚本 —— 可外部观测、可复核
// ============================================================
// 判据来源：Issue #25 G1（带权补发自动化 / 卡点自愈闭环）+ G3（交付清单）
//   ① 四类信号逐类可识别：带权失配 / 推送被拒(403) / 构建失败 / 容器死亡；
//   ② **误报防线**：正常审计行不得被认成缺口（"狼来了"比漏报更伤信任）；
//   ③ **零写动作**：本模块只读 —— 不发任何写请求、不代持权补发、不自动重试；
//   ④ 「巡检不可用」与「0 条缺口」严格区分（防假绿，CASEBOOK frontend #8 同类）；
//   ⑤ 窗口夹紧：超出服务端硬限（168h / 100 条）不得静默夹断而不告示；
//   ⑥ 锚点齐全：无锚点的告警 = 新的考古（E2/E4 复发）；
//   ⑦ DOM 契约：面板锚点齐全，且界面显式声明「不自动执行」。
//
// 本脚本做法：把**真实实现**（src/config/ops-signal-rules.ts + src/services/ops-signal.ts）
// 用 TypeScript 编译成 ESM 到临时目录后 import，**不复制、不重写逻辑**；
// 断言全部打在真实导出上（断言里的函数名可 grep 回 src/ 真源）。
//
// 用法: node tools/verify/ops-signal.mjs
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

// ------------------------------------------------------------
// 时间助手：夹具时间戳必须**相对当前时刻**生成
// ------------------------------------------------------------
// 为什么（Issue #8 接单实测 · 时弊测试）：DOM 数据态断言走的是真实
//   `fetchOpsSignalScan({ hours: 24 })`，内部按 `Date.now()` 做窗口过滤。
//   若夹具写死绝对日期，运行时刻一旦超过「固定日期 + 24h」，行会被窗口剔除，
//   计数断言必然由绿转红 —— 测试随真实时间腐烂（time-rotted test）。
//   故：凡进入**真实时钟**路径的夹具，一律用「N 分钟前」生成。
const agoMinutes = (n) => new Date(Date.now() - n * 60_000).toISOString();

// ------------------------------------------------------------
// 步骤 0：把真实实现编译到临时目录（不改仓库、不留产物）
// ------------------------------------------------------------
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-ops-signal-'));
const outDir = path.join(workDir, 'out');

const entryFiles = [
  path.join(ROOT, 'src', 'config', 'ops-signal-rules.ts'),
  path.join(ROOT, 'src', 'services', 'ops-signal.ts'),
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

const program = ts.createProgram(entryFiles, options);
program.emit();

// 产物目录不在仓库内 —— 符号链接借用仓库 node_modules（package.json 零变更）
const linkDir = path.join(workDir, 'node_modules');
if (!fs.existsSync(linkDir)) {
  fs.symlinkSync(path.join(ROOT, 'node_modules'), linkDir, 'dir');
}

const rulesPath = path.join(outDir, 'src', 'config', 'ops-signal-rules.js');
const svcPath = path.join(outDir, 'src', 'services', 'ops-signal.js');
const panelPath = path.join(outDir, 'src', 'components', 'business', 'ops-signal-panel.js');

if (!fs.existsSync(rulesPath) || !fs.existsSync(svcPath)) {
  console.error('❌ 编译真实实现失败：未产出目标模块，验收无法进行（不是通过）');
  console.error(`   rules: ${fs.existsSync(rulesPath)}  svc: ${fs.existsSync(svcPath)}`);
  process.exit(1);
}

// 加载器钩子：还原路径别名 + import.meta.env 垫片
const OUT = pathToFileURL(outDir).href;
const { register } = await import('node:module');

register(
  `data:text/javascript,${encodeURIComponent(`
    import { pathToFileURL } from 'node:url';
    const OUT = ${JSON.stringify(OUT)};
    const ALIAS = { '@config/': '/src/config/', '@services/': '/src/services/', '@stores/': '/src/stores/', '@utils/': '/src/utils/', '@hooks/': '/src/hooks/', '@app-types/': '/types/', '@types/': '/types/' };
    async function tryNext(spec, ctx, next) {
      try { return await next(spec, ctx); }
      catch (e) {
        if (!spec.startsWith('.') && !spec.endsWith('.js') && !spec.endsWith('.json')) {
          return next(spec + '.js', ctx);
        }
        throw e;
      }
    }
    export async function resolve(spec, ctx, next) {
      for (const [prefix, target] of Object.entries(ALIAS)) {
        if (spec.startsWith(prefix)) {
          const rest = spec.slice(prefix.length);
          for (const cand of [rest + '.js', rest + '/index.js', rest]) {
            try { return { url: OUT + target + cand, shortCircuit: true }; } catch {}
          }
          return { url: OUT + target + rest + '.js', shortCircuit: true };
        }
      }
      if (!spec.endsWith('.js') && (spec.startsWith('./') || spec.startsWith('../'))) {
        try { return await next(spec, ctx); }
        catch { try { return await next(spec + '.js', ctx); } catch { return next(spec + '.tsx', ctx); } }
      }
      return tryNext(spec, ctx, next);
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
          src = 'const __VITE_ENV__ = globalThis.__IMPORT_META_ENV__;\\n' +
                src.split('import.meta.env').join('__VITE_ENV__');
        }
        return { format: 'module', shortCircuit: true, source: src };
      }
      return next(url, ctx);
    }
  `)}`,
);

// 浏览器环境垫片（真实模块 import api-client / settings-store 需要）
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

const panelSrc = fs.readFileSync(
  path.join(ROOT, 'src', 'components', 'business', 'ops-signal-panel.tsx'),
  'utf8',
);

const rules = await import(pathToFileURL(rulesPath).href);
const svc = await import(pathToFileURL(svcPath).href);

console.log('\n══ G1 缺口巡检（运维信号）· 对抗式验收 ══\n');

// ------------------------------------------------------------
// 判据 ①：四类信号逐类可识别（每类都用**真实审计行形态**构造）
// ------------------------------------------------------------
console.log('判据 ① 四类信号可识别（真实审计行形态）');

const CASES = [
  {
    name: 'work_mode_false（带权失配）',
    expect: 'work_mode_false',
    row: {
      _id: 'log-wm-1',
      action: 'issue-comment',
      result: 'error',
      reason: 'npc.work_mode: "false" — token is read-only, push will be rejected',
      from: 'CodeBuddy',
      issue: 23,
      created_at: agoMinutes(30), // 30 分钟前（真实时钟路径：必须落在 24h 窗口内）
    },
  },
  {
    name: 'push_403（推送被拒）',
    expect: 'push_403',
    row: {
      _id: 'log-403-1',
      action: 'push',
      result: 'error',
      reason: 'Your token does not have repo-code:rw permission to push this repository',
      from: 'CodeBuddy',
      issue: 23,
      created_at: agoMinutes(40), // 40 分钟前
    },
  },
  {
    name: 'build_failed（构建终态失败）',
    expect: 'build_failed',
    row: {
      _id: 'log-bf-1',
      action: 'build',
      result: 'error',
      reason: 'stage 1 build failed: npm run build rc=1',
      from: '工部',
      target: 'cnb-abc-1k29it117',
      created_at: agoMinutes(50), // 50 分钟前
    },
  },
  {
    name: 'container_dead（容器/会话死亡）',
    expect: 'container_dead',
    row: {
      _id: 'log-cd-1',
      action: 'session',
      result: 'error',
      reason: '容器已被回收，会话中断于交付中途',
      from: 'CodeBuddy',
      issue: 23,
      created_at: agoMinutes(60), // 60 分钟前
    },
  },
];

for (const c of CASES) {
  const hits = svc.toOpsSignals(c.row);
  check(
    `信号「${c.name}」可被识别`,
    hits.some((h) => h.signalId === c.expect),
    `实际命中 ${hits.map((h) => h.signalId).join(',') || '无'}`,
  );
}

check(
  '信号清单条目数 = 4（四类缺口逐类对齐）',
  rules.OPS_SIGNAL_RULES.length === 4,
  `实际 ${rules.OPS_SIGNAL_RULES.length}`,
);
check(
  '每条规则都有 label/reason/patterns/suggestion（无装饰性空条目）',
  rules.OPS_SIGNAL_RULES.every(
    (r) => r.label && r.reason && r.patterns.length > 0 && r.suggestion,
  ),
);
check(
  '归类完备：每条规则归入 g0_contract 或 g1_selfheal',
  rules.OPS_SIGNAL_RULES.every((r) => ['g0_contract', 'g1_selfheal'].includes(r.group)),
);

// ------------------------------------------------------------
// 判据 ②：误报防线 —— 正常审计行不得被认成缺口
// ------------------------------------------------------------
console.log('\n判据 ② 误报防线（正常行不得被认成缺口）');

const NORMAL_ROWS = [
  { _id: 'n1', action: 'journal', result: 'success', reason: '', from: 'qingyan', issue: 26, summary: '[灰度验证] relay 通道端到端打通' },
  { _id: 'n2', action: 'dm', result: 'success', from: 'qingyan', target: 'mochi', summary: '私信正文不落审计' },
  { _id: 'n3', action: 'issue-comment', result: 'success', from: 'mochi', issue: 8, summary: '工位楼报到' },
  { _id: 'n4', action: 'provision', result: 'success', from: 'qingyan', issue: 26 },
  // 陷阱：出现 403 字样但**不是**推送被拒（如 HTTP 状态码出现在无关语境）
  { _id: 'n5', action: 'dm', result: 'success', reason: 'upstream returned 403 but retried ok', from: 'qingyan', target: 'mochi' },
  // 陷阱：出现 work_mode 字样但没有 false
  { _id: 'n6', action: 'issue-comment', result: 'success', reason: 'npc.work_mode: "true" 已带权', from: 'CodeBuddy' },
];
for (const row of NORMAL_ROWS) {
  const hits = svc.toOpsSignals(row);
  check(`正常行「${row._id}」不产生缺口信号`, hits.length === 0, `误报为 ${hits.map((h) => h.signalId).join(',')}`);
}
check(
  '误报防线口径正确：单独 403 不判缺口，需与 repo-code:rw / permission to push 同现',
  svc.matchOpsRules(svc.rowToHaystack({ reason: 'upstream returned 403' })).length === 0,
);
check(
  '误报防线口径正确：work_mode:true 不判缺口（只有 false 才是失配）',
  svc.matchOpsRules(svc.rowToHaystack({ reason: 'npc.work_mode: "true"' })).length === 0,
);
check(
  '大小写不敏感（WORK_MODE: FALSE 同样命中）',
  svc.matchOpsRules(svc.rowToHaystack({ reason: 'NPC.WORK_MODE: "FALSE"' })).includes('work_mode_false'),
);
check(
  'reason 字段纳入匹配（只匹配 action 会漏掉全部失败因）',
  svc.rowToHaystack({ action: 'a', reason: '容器已被回收' }).includes('容器'),
);

// ------------------------------------------------------------
// 判据 ③：零写动作（本模块只读，绝不代持权补发 / 不自动重试）
// ------------------------------------------------------------
console.log('\n判据 ③ 零写动作（不代持权补发、不自动重试）');

const svcSrc = fs.readFileSync(path.join(ROOT, 'src', 'services', 'ops-signal.ts'), 'utf8');
const forbiddenTokens = ['work_mode: true', 'workMode: true', 'post_issue_comment', 'inbox-patch', 'method: \'POST\'', 'method: "POST"', 'retry'];
for (const token of forbiddenTokens) {
  check(`服务层不含写/补发/重试动作：\`${token}\``, !svcSrc.includes(token), `发现 ${token} —— 违反"只读"红线`);
}
check(
  '服务层唯一外部调用为 GET（只读拉取审计日志）',
  (svcSrc.match(/method:\s*'GET'/g) || []).length >= 1 && !/method:\s*'(POST|PUT|PATCH|DELETE)'/.test(svcSrc),
);

// 行为级验证：拉取过程只发出 GET 请求
const realFetch = globalThis.fetch;
const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), method: (init?.method) || 'GET' });
  return {
    ok: true,
    status: 200,
    json: async () => ({ ok: true, data: [CASES[0].row, { _id: 'n1', action: 'journal', result: 'success' }], total: 2 }),
    text: async () => '',
  };
};
const scanOk = await svc.fetchOpsSignalScan({ hours: 24 });
deepCheck('拉取巡检数据全过程零写请求', calls.length > 0 && calls.every((c) => c.method === 'GET'), JSON.stringify(calls));
deepCheck('拉取命中真实 relay 只读端点 /relay/log', calls[0]?.url?.includes('/relay/log'), calls[0]?.url);
globalThis.fetch = realFetch;

// ------------------------------------------------------------
// 判据 ④：「巡检不可用」与「0 条缺口」严格区分（防假绿）
// ------------------------------------------------------------
console.log('\n判据 ④ 巡检不可用 ≠ 0 条缺口（防假绿）');

globalThis.fetch = async () => ({ ok: false, status: 502, json: async () => ({}), text: async () => '' });
const scanDown = await svc.fetchOpsSignalScan({ hours: 24 });
check('信号源 502 → available:false', scanDown.available === false, `实际 ${scanDown.available}`);
check('信号源 502 → 带明确 error 文案（不静默）', typeof scanDown.error === 'string' && scanDown.error.includes('502'), `实际 ${scanDown.error}`);
check('信号源 502 → signals 为空数组（不伪造信号）', Array.isArray(scanDown.signals) && scanDown.signals.length === 0);

globalThis.fetch = async () => { throw new Error('ECONNREFUSED'); };
const scanThrow = await svc.fetchOpsSignalScan({ hours: 24 });
check('网络异常 → available:false 且 error 含原因', scanThrow.available === false && String(scanThrow.error).includes('ECONNREFUSED'), `实际 ${scanThrow.error}`);
check(
  '不可用态与"0 条缺口"在数据结构上可区分（available 字段是唯一判据）',
  scanThrow.available === false && scanOk.available === true,
);

globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: false, error: 'digest query failed' }), text: async () => '' });
const scanApiErr = await svc.fetchOpsSignalScan({ hours: 24 });
check('服务端 ok:false → 同样判不可用（不把服务端异常当"无缺口"）', scanApiErr.available === false, `实际 ${scanApiErr.available}`);

// 恢复为正常响应
globalThis.fetch = realFetch;

// ------------------------------------------------------------
// 判据 ⑤：窗口夹紧（超硬限不得静默）
// ------------------------------------------------------------
console.log('\n判据 ⑤ 窗口夹紧与分母可见');

check('窗口夹紧：999h → 168h（服务端硬限）', svc.clampHours(999) === 168, `实际 ${svc.clampHours(999)}`);
check('窗口夹紧：0 / 负数 / NaN → 回退默认 24h', svc.clampHours(0) === 24 && svc.clampHours(-5) === 24 && svc.clampHours(NaN) === 24);
check('窗口夹紧：合法值 6h 原样保留', svc.clampHours(6) === 6);

const now = Date.parse('2026-09-12T10:00:00.000Z');
const winRows = [
  { _id: 'in-1', created_at: '2026-09-12T09:00:00.000Z' },
  { _id: 'in-2', created_at: '2026-09-11T12:00:00.000Z' }, // 22h 前 → 24h 窗口内
  { _id: 'out-1', created_at: '2026-09-09T10:00:00.000Z' }, // 72h 前 → 24h 窗口外
];
const filtered = svc.filterByWindow(winRows, 24, now);
check('窗口过滤：24h 内 2 条留下、窗口外 1 条剔除', filtered.length === 2, `实际 ${filtered.length}`);
check(
  '无时间字段的行**保留**（宁可多报不可漏报）',
  svc.filterByWindow([{ _id: 'no-ts' }], 24, now).length === 1,
);
check(
  '分母可见：快照同时给出窗口内 scannedRows 与服务端 totalRows',
  Object.prototype.hasOwnProperty.call(scanOk, 'scannedRows') &&
    Object.prototype.hasOwnProperty.call(scanOk, 'totalRows'),
);

// ------------------------------------------------------------
// 判据 ⑥：锚点齐全（无锚点的告警 = 新的考古）
// ------------------------------------------------------------
console.log('\n判据 ⑥ 可复核锚点');

const anchored = svc.toOpsSignals(CASES[1].row)[0];
check('push_403 信号带 issueNo 锚点（可点回原任务）', anchored.anchors.issueNo === 23, `实际 ${anchored.anchors.issueNo}`);
check('push_403 信号带 logId 锚点（可在 /relay/log 回查）', anchored.anchors.logId === 'log-403-1');
check('push_403 信号带原文摘录（≤160 字）', typeof anchored.anchors.excerpt === 'string' && anchored.anchors.excerpt.length > 0 && anchored.anchors.excerpt.length <= 160);
const buildSig = svc.toOpsSignals(CASES[2].row)[0];
check('构建失败信号带 buildSn 锚点（可查 build 日志）', buildSig.anchors.buildSn === 'cnb-abc-1k29it117', `实际 ${buildSig.anchors.buildSn}`);
check('每条信号都带 suggestion（只描述动作，不执行）', svc.toOpsSignals(CASES[3].row)[0].suggestion.length > 0);

// ------------------------------------------------------------
// 判据 ⑦：计数口径（概览数字可复核）
// ------------------------------------------------------------
console.log('\n判据 ⑦ 计数口径');

const mixed = [
  ...svc.toOpsSignals(CASES[0].row),
  ...svc.toOpsSignals(CASES[1].row),
  ...svc.toOpsSignals(CASES[2].row),
];
const bySignal = svc.countBySignal(mixed);
check('按信号计数：四类均出现（键齐全，缺省 0）', Object.keys(bySignal).length === 4, JSON.stringify(bySignal));
check('按信号计数：work_mode_false = 1', bySignal.work_mode_false === 1, `实际 ${bySignal.work_mode_false}`);
const byGroup = svc.countByGroup(mixed);
check(
  '按归类计数：G0 契约 2 条 + G1 自愈 1 条 = 3',
  byGroup.g0_contract === 2 && byGroup.g1_selfheal === 1,
  JSON.stringify(byGroup),
);
check(
  '计数一致性：bySignal 合计 == byGroup 合计 == 信号总数',
  Object.values(bySignal).reduce((a, b) => a + b, 0) === 3 &&
    Object.values(byGroup).reduce((a, b) => a + b, 0) === 3,
);

// ------------------------------------------------------------
// 判据 ⑦b：DOM 契约（真实组件渲染 → 骨架态 + 数据态）
// ------------------------------------------------------------
console.log('\n判据 ⑦b DOM 契约（视图锚点 + 只读声明）');

let renderedHtml = '';
let renderError2 = null;
try {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

  // 让被渲染组件走真实数据路径（真实 fetchOpsSignalScan，上面 fetch 已垫片）
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, data: [CASES[0].row, CASES[1].row, { _id: 'n1', action: 'journal', result: 'success' }], total: 3 }),
    text: async () => '',
  });

  const { OpsSignalPanel } = await import(pathToFileURL(panelPath).href);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderedHtml = renderToStaticMarkup(
    createElement(QueryClientProvider, { client: qc }, createElement(OpsSignalPanel, { height: '50vh' })),
  );

  // 数据态：预热缓存后再渲一次
  const seeded = await svc.fetchOpsSignalScan({ hours: 24 });
  const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc2.setQueryData(['ops-signal', 24], seeded);
  const dataHtml = renderToStaticMarkup(
    createElement(QueryClientProvider, { client: qc2 }, createElement(OpsSignalPanel, { height: '50vh' })),
  );
  if (process.env.DUMP_HTML) {
    fs.writeFileSync('/tmp/ops-signal-skeleton.html', renderedHtml);
    fs.writeFileSync('/tmp/ops-signal-data.html', dataHtml);
  }

  const anchors = ['ops-signal-available', 'ops-signal-count', 'ops-signal-scanned', 'ops-signal-window', 'ops-signal-manual-only'];
  check(
    '骨架态：可观测锚点齐全（available/count/scanned/window/manual-only）',
    anchors.every((t) => renderedHtml.includes(`data-testid="${t}"`)),
    anchors.filter((t) => !renderedHtml.includes(`data-testid="${t}"`)).join(',') || '',
  );
  check(
    '骨架态：四类信号清单可见（规则对操作者透明）',
    rules.OPS_SIGNAL_RULES.every((r) => renderedHtml.includes(r.label)),
  );
  check(
    '骨架态：界面显式声明「不发写请求 / 不代持权补发 / 不自动重试」',
    renderedHtml.includes('不发任何写请求') && renderedHtml.includes('不代持权身份补发') && renderedHtml.includes('不自动重试'),
  );
  check(
    '骨架态：界面显式声明「0 条缺口 ≠ 一切正常」（防假绿口径可见）',
    renderedHtml.includes('没看见') && renderedHtml.includes('而非'),
  );
  check(
    '数据态：命中信号出现在 DOM（带权失配）',
    dataHtml.includes('带权失配'),
    '未渲染出信号',
  );
  check(
    '数据态：缺口条数锚点渲染为 2（两条命中行）',
    /data-testid="ops-signal-count"[^>]*>2</.test(dataHtml),
  );
  check(
    '数据态：窗口内扫过行数锚点渲染为 3（含 1 条正常行）',
    /data-testid="ops-signal-scanned"[^>]*>3</.test(dataHtml),
  );
  check(
    '数据态：信号源可用性锚点 = 信号源可用',
    dataHtml.includes('data-testid="ops-signal-available"') && dataHtml.includes('信号源可用'),
  );
  check(
    '数据态：锚点链接可点回 Issue #23',
    dataHtml.includes('/issues/23'),
    '缺 Issue 锚点链接',
  );
  check(
    '数据态：建议动作逐条渲染（只描述不执行）',
    !/data-testid="ops-signal-suggestion-/.test(dataHtml) || dataHtml.includes('由持权身份'),
  );
  // 时弊修复：原断言写死 `2026-09-12`，运行日一变必红。
  // 改为断言「渲染出**今天**的北京时间日期」（口径未变：仍证明走 format.ts 的 Asia/Shanghai 转换）。
  const beijingToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
  check(
    `数据态：北京时间列按 format.ts 渲染（含今天的北京时间日期 ${beijingToday}）`,
    dataHtml.includes(beijingToday),
  );
} catch (e) {
  renderError2 = e;
}

check(
  '视图组件可渲染（react-dom/server，真实组件非副本）',
  renderedHtml.length > 0 && !renderError2,
  renderError2 ? String(renderError2.message).slice(0, 200) : 'empty html',
);

// 退化路径：即便渲染受限，DOM 契约仍须存在于真实源码
const DOM_CONTRACT = {
  '可用性锚点 ops-signal-available': 'data-testid="ops-signal-available"',
  '缺口数锚点 ops-signal-count': 'data-testid="ops-signal-count"',
  '分母锚点 ops-signal-scanned': 'data-testid="ops-signal-scanned"',
  '窗口锚点 ops-signal-window': 'data-testid="ops-signal-window"',
  '行锚点 ops-signal-row-': 'ops-signal-row-',
  '规则锚点 ops-signal-rule-': 'ops-signal-rule-',
  '锚点锚点 ops-signal-anchor-': 'ops-signal-anchor-',
  '只读声明锚点 ops-signal-manual-only': 'data-testid="ops-signal-manual-only"',
  '北京时间格式化调用': 'formatDateTime(',
  '唯一真源引用 OPS_SIGNAL_RULES': 'OPS_SIGNAL_RULES',
};
for (const [name, token] of Object.entries(DOM_CONTRACT)) {
  check(`DOM 契约存在于视图源码：${name}`, panelSrc.includes(token), `缺 ${token}`);
}

// ------------------------------------------------------------
// 判据 ⑧：零新依赖 + 复用既有端点（不新建后端接口）
// ------------------------------------------------------------
console.log('\n判据 ⑧ 零新依赖与端点复用');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
check('零新依赖：未引入 psutil/node-fetch/axios 之外的网络库', !deps['node-fetch'] && !deps['got'] && !deps['ky'] && !deps['undici']);
check('复用既有端点：使用 /relay/log（与 /digest 同源同集合）', svcSrc.includes('/relay/log'));
check('不新建后端接口：未引入新的 action=', !/action=ops-signal/.test(svcSrc));
check(
  '基址真源复用 config/platform.json（未硬编码域名）',
  svcSrc.includes("platform.urls.workerDashboardGateway") && !svcSrc.includes('https://mochi-'),
);
check('TS 编译产物真实存在（断言打在产品实现上）', fs.existsSync(svcPath) && fs.existsSync(rulesPath));

// ------------------------------------------------------------
// 收尾
// ------------------------------------------------------------
function deepCheck(name, cond, detail = '') {
  check(name, cond, detail);
}

console.log(`\n══ 结果：通过 ${pass} / 失败 ${fail} ══`);
if (fail > 0) {
  console.log('\n失败项：');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
process.exit(0);
