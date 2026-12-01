#!/usr/bin/env node
// ============================================================
// G0 · `work_mode: boolean` 派发侧一等支持 · 对抗式验收脚本
// ============================================================
// 判据来源：Issue #36 §2.1（评论接口 work_mode 形态）/ §2.2（补发开工指令）/ §五 红线 1
//   ① 三通道「真实样本必生效」：/journal、/dm、/social 缺省即 false，显式 true 才置位
//      —— 防「装饰性字段」（CASEBOOK frontend #11：规则存在但永不命中）；
//   ② 缺省/非布尔 != true：字符串 "true" / 1 / 缺省 一律按 false（防越权推导）；
//   ③ 零外溢：work_mode 非 true 时**出 CNB 的请求体不得出现该字段**（源码级断言）；
//   ④ 评论即凭证：布尔位随 cnb_relay_log 落档，消费侧 ops-signal 可复核；
//   ⑤ 消费侧口径正确：只有「失败行 work_mode:false」才构成带权失配证据，
//      正常只读行（result=success + work_mode:false）**必须不判缺口**（防误报风暴·frontend #12）；
//   ⑥ 社交足迹不透传：/social 在自己工位楼留的足迹恒为只读。
//
// 本脚本做法（承 frontend #10「验收脚本必须打在真实实现上」）：
//   - 派发侧：以模块桩加载**真实** functions/relay-gateway/index.js，垫片 fetch 记录出网请求，
//     逐条断言请求体与审计行；断言字符串可 grep 回真源。
//   - 消费侧：用 TypeScript 编译器 API 把**真实** src/services/ops-signal.ts 编译到临时目录后 import。
//
// 用法: node tools/verify/work-mode-g0.mjs
// 退出码: 0 = 全部通过；1 = 有失败
// ============================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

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

const RELAY_SRC = fs.readFileSync(path.join(ROOT, 'functions', 'relay-gateway', 'index.js'), 'utf8');

// ------------------------------------------------------------
// 步骤 1：以模块桩加载真实的 relay-gateway，垫片 fetch / DB
// ------------------------------------------------------------
const registered = {};      // 注册工人（loadRegistry 两源都命中这里）
const auditRows = [];       // 审计行（_id 由 cnb_relay_log.add 落进这里）
const netCalls = [];        // 出网请求（CNB 评论代发）

function makeQuery(getData) {
  const q = {
    where: () => q,
    limit: () => q,
    orderBy: () => q,
    count: async () => ({ total: 0 }),
    get: async () => ({ data: getData() }),
  };
  return q;
}
const dbStub = {
  command: { gte: () => ({}), eq: (v) => v },
  collection: (name) => ({
    where: () => makeQuery(() => (name === 'skill_registry'
      ? Object.values(registered).map((r) => ({ ...r, deletedAt: null }))
      : [])),
    orderBy: () => makeQuery(() => (name === 'cnb_relay_log' ? auditRows.slice().reverse() : [])),
    limit: () => makeQuery(() => (name === 'cnb_relay_log' ? auditRows.slice().reverse() : [])),
    add: async (doc) => { if (name === 'cnb_relay_log') auditRows.push(doc); return { _id: 'id' }; },
    doc: () => ({ update: async () => ({}), get: async () => ({ data: [] }) }),
  }),
};
const cloudbaseStub = {
  init: () => ({ database: () => dbStub }),
  SYMBOL_OR_ENV_ID: 'test-env',
};

// 垫片 fetch：只截获 CNB 评论接口，返回可控响应
let fetchStatus = 200;
let fetchBody = '{"id":12345}';
globalThis.fetch = async (url, init) => {
  netCalls.push({ url: String(url), init });
  return {
    status: fetchStatus,
    ok: fetchStatus >= 200 && fetchStatus < 300,
    text: async () => fetchBody,
    json: async () => JSON.parse(fetchBody),
  };
};

const Module = require('node:module');
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@cloudbase/node-sdk') return cloudbaseStub;
  return origLoad.apply(this, arguments);
};
process.env.CNB_API_TOKEN = 'test-token';
process.env.CNB_RELAY_REPO = 'cnbmm/worker-dashboard';
process.env.CNB_RELAY_ISSUE = '8';

const gateway = require(path.join(ROOT, 'functions', 'relay-gateway', 'index.js'));

// 注册一名 relay 级工人（social 通道需要 relay/direct）
registered['tester'] = {
  worker_id: 'tester', display_name: '测试工', employee_id: 'E-999',
  speak_channel: 'relay', workbench_issue: 8,
};
registered['tester2'] = {
  worker_id: 'tester2', display_name: '测试工乙', employee_id: 'E-998',
  speak_channel: 'relay', workbench_issue: 9,
};

function invoke({ method = 'POST', p, body = {}, admin = false }) {
  return gateway.main({
    path: p, httpMethod: method, admin,
    queryStringParameters: {},
    body: JSON.stringify(body),
  });
}
function lastCnbPayload(issueNo) {
  const calls = [...netCalls].reverse().filter((c) => c.url.includes('/comments'));
  const call = issueNo === undefined
    ? calls.find((c) => !c.url.includes('/issues/') || true)
    : calls.find((c) => c.url.endsWith(`/issues/${issueNo}/comments`));
  const picked = issueNo === undefined
    ? calls.find((c) => !c.body || true)
    : call;
  if (!picked) return null;
  try { return JSON.parse(picked.init.body); } catch { return null; }
}

/** 主派发调用（排除 own-workbench 社交足迹）——足迹恒发往 workbench_issue，主发往 target_issue */
function dispatchPayload(targetIssue) {
  const call = [...netCalls].reverse().find((c) => c.url.endsWith(`/issues/${targetIssue}/comments`));
  if (!call) return null;
  try { return JSON.parse(call.init.body); } catch { return null; }
}
function reset() { netCalls.length = 0; auditRows.length = 0; fetchStatus = 200; fetchBody = '{"id":12345}'; }

console.log('\n══ G0 · work_mode 派发侧一等支持 · 对抗式验收 ══\n');

// ------------------------------------------------------------
// 判据 ①：三通道真实样本 —— 显式 true 必生效 / 缺省即 false
// ------------------------------------------------------------
console.log('判据 ① 三通道 work_mode 显式 true 必生效（防装饰性字段）');

reset();
await invoke({ p: '/relay/journal', body: { from: 'tester', body: '完工：#36 已交付', work_mode: true } });
let p1 = lastCnbPayload();
check('journal + work_mode:true → 评论请求体带 work_mode:true', p1 && p1.work_mode === true, JSON.stringify(p1));

reset();
await invoke({ p: '/relay/social', body: { from: 'tester', target_issue: 36, body: '@CodeBuddy 接单', work_mode: true } });
p1 = dispatchPayload(36);
check('social + work_mode:true → 主派发评论请求体带 work_mode:true', p1 && p1.work_mode === true, JSON.stringify(p1));
check('social 的社交足迹（发往自己工位楼）恒只读、不带 work_mode',
  (lastCnbPayload(8) || {}).work_mode === undefined, JSON.stringify(lastCnbPayload(8)));

reset();
const dmRes = await invoke({ p: '/relay/dm', body: { from: 'tester', to: 'tester2', body: '开工', work_mode: true } });
const dmDoc = JSON.parse(dmRes.body);
check('dm + work_mode:true → 收件 inbox 消息落 work_mode:true（dm 不碰 CNB）',
  dmDoc.ok === true && dmDoc.work_mode === true && netCalls.length === 0,
  `res=${dmRes.body} netCalls=${netCalls.length}`);
{
  const dmRes2 = await invoke({ p: '/relay/dm', body: { from: 'tester', to: 'tester2', body: '只读消息' } });
  const r = JSON.parse(dmRes2.body);
  check('dm 缺省 → 收件 inbox 消息落 work_mode:false（零外溢）', r.ok === true && r.work_mode === false, dmRes2.body);
}

// ------------------------------------------------------------
// 判据 ② + ③：缺省 / 非布尔 != true（零外溢，不发该字段）
// ------------------------------------------------------------
console.log('判据 ② / ③ 缺省与非布尔一律 false，出网请求体不得出现 work_mode');

for (const [label, wm] of [
  ['缺省（不带 work_mode）', undefined],
  ['work_mode:false', false],
  ['work_mode:"true"（字符串不算）', 'true'],
  ['work_mode:1（数字不算）', 1],
]) {
  reset();
  const body = { from: 'tester', body: '只读简报' };
  if (wm !== undefined) body.work_mode = wm;
  await invoke({ p: '/relay/journal', body });
  const payload = lastCnbPayload();
  check(`journal ${label} → 请求体不含 work_mode 字段`, payload && !('work_mode' in payload), JSON.stringify(payload));
}

// ------------------------------------------------------------
// 判据 ④：评论即凭证 —— 布尔位随审计行落档
// ------------------------------------------------------------
console.log('判据 ④ 评论即凭证：work_mode 随 cnb_relay_log 落档');

reset();
await invoke({ p: '/relay/social', body: { from: 'tester', target_issue: 36, body: '派发', work_mode: true } });
let audit = [...auditRows].reverse().find((r) => r.action === 'social');
check('social 成功行审计含 work_mode:true', audit && audit.work_mode === true, JSON.stringify(audit));

reset();
await invoke({ p: '/relay/social', body: { from: 'tester', target_issue: 36, body: '只读' } });
audit = [...auditRows].reverse().find((r) => r.action === 'social');
check('social 缺省行审计含 work_mode:false', audit && audit.work_mode === false, JSON.stringify(audit));

// 失败行：模拟 CNB 403（带权失配现场）
reset();
fetchStatus = 403;
fetchBody = '{"errmsg":"permission to push denied (repo-code:rw required)"}';
await invoke({ p: '/relay/social', body: { from: 'tester', target_issue: 36, body: '补发', work_mode: false } });
const failRow = [...auditRows].reverse().find((r) => r.result === 'error');
check('CNB 403 且 work_mode:false → 审计失败行同时带 result:error 与 work_mode:false',
  failRow && failRow.result === 'error' && failRow.work_mode === false, JSON.stringify(failRow));

// ------------------------------------------------------------
// 判据 ⑤：消费侧口径 —— 只有失败行的 work_mode:false 才算带权失配
// ------------------------------------------------------------
console.log('判据 ⑤ 消费侧（ops-signal）口径：防误报风暴');

const ts = require(path.join(ROOT, 'node_modules', 'typescript', 'lib', 'typescript.js'));
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-work-mode-g0-'));
const outDir = path.join(workDir, 'out');
const options = {
  target: ts.ScriptTarget.ES2020,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  outDir, rootDir: ROOT, noEmitOnError: false, skipLibCheck: true, strict: true,
  baseUrl: ROOT,
  paths: {
    '@app-types/*': ['types/*'],
    '@config/*': ['src/config/*'],
    '@services/*': ['src/services/*'],
  },
};
// 显式列出被 import 的真实模块（与 social-noise 同款：不复制逻辑，编译真源）
const consumerEntries = [
  'src/services/ops-signal.ts',
  'src/services/api-client.ts',
  'src/services/stuck-clock.ts',
  'src/stores/settings-store.ts',
].map((rel) => path.join(ROOT, rel));
const program = ts.createProgram(consumerEntries, options);
program.emit();
const svcPath = path.join(outDir, 'src', 'services', 'ops-signal.js');
if (!fs.existsSync(svcPath)) {
  console.error('❌ 编译真实 ops-signal 失败：验收无法进行（不是通过）');
  process.exit(1);
}
// 让编译产物解析到真实依赖（ops-signal → api-client → axios 等）
try {
  const depV = path.join(ROOT, 'node_modules');
  const depL = path.join(outDir, 'node_modules');
  if (fs.existsSync(depV) && !fs.existsSync(depL)) fs.symlinkSync(depV, depL, 'dir');
} catch (e) {
  console.error('❌ 依赖链接失败：', e.message);
  process.exit(1);
}
const OUT = pathToFileURL(outDir).href;
const { register } = await import('node:module');
// 与 workflow-crud.mjs 同款加载钩子：路径别名 + JSON（json 模块属性）+ import.meta.env 垫片
register(`data:text/javascript,${encodeURIComponent(`
  const OUT = ${JSON.stringify(OUT)};
  const ALIAS = {
    '@config/': '/src/config/', '@services/': '/src/services/', '@stores/': '/src/stores/',
    '@components/': '/src/components/', '@pages/': '/src/pages/', '@hooks/': '/src/hooks/',
    '@utils/': '/src/utils/', '@app-types/': '/types/', '@types/': '/types/',
  };
  export async function resolve(spec, ctx, next) {
    for (const [prefix, target] of Object.entries(ALIAS)) {
      if (spec.startsWith(prefix)) {
        const rest = spec.slice(prefix.length);
        return { url: OUT + target + rest + '.js', shortCircuit: true };
      }
    }
    if (!spec.endsWith('.js') && (spec.startsWith('./') || spec.startsWith('../'))) {
      try { return await next(spec, ctx); } catch { return next(spec + '.js', ctx); }
    }
    return next(spec, ctx);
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
`)}`);
globalThis.__IMPORT_META_ENV__ = {};

const svc = await import(pathToFileURL(svcPath).href);

// 正例：失败行 + work_mode:false → 命中带权失配
const hit = svc.matchOpsRules(svc.rowToHaystack(
  { action: 'social', result: 'error', reason: 'CNB 403: permission denied', work_mode: false }));
check('失败行 + work_mode:false → 命中 work_mode_false', hit.includes('work_mode_false'), JSON.stringify(hit));

// 反例：正常只读行 + work_mode:false → 不得判缺口（防误报风暴）
const quiet = svc.matchOpsRules(svc.rowToHaystack(
  { action: 'journal', result: 'success', reason: '', summary: '巡更 disk 84%', work_mode: false }));
check('正常只读行（success + work_mode:false）→ 不判缺口', !quiet.includes('work_mode_false'), JSON.stringify(quiet));

// 反例：失败行但 work_mode:true → 不是带权失配（是别的问题）
const other = svc.matchOpsRules(svc.rowToHaystack(
  { action: 'social', result: 'error', reason: 'rate limited', work_mode: true }));
check('失败行 + work_mode:true → 不判带权失配', !other.includes('work_mode_false'), JSON.stringify(other));

// 回归：真实形态 reason 文本仍能命中（既有规则不被本次改动破坏）
const legacy = svc.matchOpsRules(svc.rowToHaystack(
  { action: 'comment', result: 'reject', reason: 'npc.work_mode: "false" — token is read-only' }));
check('既有真实形态（reason 文本 work_mode:"false"）仍命中', legacy.includes('work_mode_false'), JSON.stringify(legacy));

// ------------------------------------------------------------
// 判据 ⑥：源码级 —— 社交足迹不透传 work_mode（恒只读）
// ------------------------------------------------------------
console.log('判据 ⑥ 源码级核对（可 grep 回真源）');
check('postCnbComment 仅在 workMode === true 时带 work_mode（源码级）',
  /workMode === true \? \{ body, work_mode: true \} : \{ body \}/.test(RELAY_SRC));
check('三通道均有 work_mode 判定（journal/dm/social 各一处 = 至少 3 处 body.work_mode === true）',
  (RELAY_SRC.match(/body\.work_mode === true/g) || []).length >= 3);
const fpIdx = RELAY_SRC.indexOf('【社交足迹】已在');
// 从足迹模板串向前找「同一语句的 postCnbComment(」：足迹串起于调用实参，故往前回溯到最近的 postCnbComment(
const fpCall = fpIdx < 0 ? null : RELAY_SRC.slice(RELAY_SRC.lastIndexOf('postCnbComment', fpIdx), RELAY_SRC.indexOf(');', fpIdx) + 2);
check('社交足迹 postCnbComment 调用未传 workMode（恒只读）',
  fpCall !== null && fpCall.includes('postCnbComment') && !/,\s*workMode\s*\);$/.test(fpCall.trim()),
  fpCall ? fpCall.replace(/\s+/g, ' ').slice(0, 160) : '未找到足迹调用');

// ------------------------------------------------------------
console.log(`\n══ 结果：${pass} 通过 / ${fail} 失败 ══`);
if (fail > 0) {
  console.log('\n失败项：');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
console.log('✅ G0 work_mode 派发侧一等支持验收全绿\n');
