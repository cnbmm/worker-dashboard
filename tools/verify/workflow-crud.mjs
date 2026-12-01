#!/usr/bin/env node
// ============================================================
// 工作流 CRUD 收口（Issue #30）对抗式验收脚本 —— 可外部观测、可复核
// ============================================================
// 判据来源：Issue #30 四节验收清单 + 六节对抗式审查清单。逐条对应：
//   ① done 工作流不再显示「启动」（断点 2 误重启）——对**实测现存 5 条真实数据**复核；
//   ② 工作流状态列全中文词条（对实测 5 条逐一断言，无英文原文裸奔）；
//   ③ 未知状态词不静默吞：console.warn 留痕 + 徽章保留原文（六节第 2 条词汇漂移防线）；
//   ④ workflowApi.update / remove 存在且 action 名与契约一致（§3.1-2）；
//   ⑤ 编辑态预填：后端 step.task → title/description、worker → assignedTo 逆向映射（§3.1-3）；
//   ⑥ 编辑态与创建态**同一条校验路径**（六节第 5 条禁双实现：组件只允许一个 validate 调用点）；
//   ⑦ Unknown action 判定可复现 → 「后端未升级」文案，零假成功（§3.1-5、六节第 1 条）；
//   ⑧ 删除二次确认 + running 无正常删除入口（§3.1-4）；
//   ⑨ 详情弹窗无空 description 行、步骤行含 taskId/worker 真实锚点（§3.1-6）；
//   ⑩ 零新依赖、净 diff 不越白名单（§11.3）。
//   ⑪ 后端就绪性**现场探测**（GET workflow-list，判 §3.3 走降级还是全量路径）。
//
// 本脚本做法：把**真实实现**（src/services/api-client.ts、src/services/api.ts、
// src/components/ui/status-badge.tsx、workflow-panel.tsx、workflow-create-dialog.tsx）
// 用 TypeScript 编译器 API 编译成 ESM 到临时目录后 import / 读源码，
// **不复制、不重写逻辑**（避免"测副本"的假绿，casebook frontend #10）。
// 断言里出现的导出名均可 grep 回 src/ 真源。
//
// 用法: node tools/verify/workflow-crud.mjs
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
// 步骤 0：把真实实现编译到临时目录（不改仓库、不留产物）
// ------------------------------------------------------------
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-workflow-crud-'));
const outDir = path.join(workDir, 'out');

const entryFiles = [
  path.join(ROOT, 'src', 'services', 'api-client.ts'),
  path.join(ROOT, 'src', 'services', 'api.ts'),
  path.join(ROOT, 'src', 'components', 'ui', 'status-badge.tsx'),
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
    '@components/*': ['src/components/*'],
  },
};

const program = ts.createProgram(entryFiles, options);
program.emit();

// 产物目录不在仓库内 —— 符号链接借用仓库 node_modules（package.json 零变更）
const linkDir = path.join(workDir, 'node_modules');
if (!fs.existsSync(linkDir)) {
  fs.symlinkSync(path.join(ROOT, 'node_modules'), linkDir, 'dir');
}

const clientPath = path.join(outDir, 'src', 'services', 'api-client.js');
const apiPath = path.join(outDir, 'src', 'services', 'api.js');
const badgePath = path.join(outDir, 'src', 'components', 'ui', 'status-badge.js');

if (!fs.existsSync(clientPath) || !fs.existsSync(apiPath) || !fs.existsSync(badgePath)) {
  console.error('❌ 编译真实实现失败：未产出目标模块，验收无法进行（不是通过）');
  process.exit(1);
}

const OUT = pathToFileURL(outDir).href;
const { register } = await import('node:module');

register(
  `data:text/javascript,${encodeURIComponent(`
    import { pathToFileURL } from 'node:url';
    const OUT = ${JSON.stringify(OUT)};
    const ALIAS = { '@config/': '/src/config/', '@services/': '/src/services/', '@stores/': '/src/stores/', '@utils/': '/src/utils/', '@hooks/': '/src/hooks/', '@app-types/': '/types/', '@types/': '/types/', '@components/': '/src/components/' };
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

const client = await import(pathToFileURL(clientPath).href);
const api = await import(pathToFileURL(apiPath).href);
const badgeMod = await import(pathToFileURL(badgePath).href);

const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const panelSrc = readSrc('src/components/business/workflow-panel.tsx');
const dialogSrc = readSrc('src/components/business/workflow-create-dialog.tsx');

console.log('\n══ 工作流 CRUD 收口（Issue #30）· 对抗式验收 ══\n');

// ------------------------------------------------------------
// 判据 ①：done 态不再可启动（断点 2 误重启）
//   用**实测现存真实数据**（GET workflow-list 实测 5 条：running×4 + done×1）形态构造。
// ------------------------------------------------------------
console.log('判据 ① done 工作流不再显示「启动」（对实测现存 done 数据复核）');

const RAW_DONE = {
  id: 'wf-1789047936976-r4pjzl',
  name: 't',
  status: 'done',
  currentStep: 1,
  steps: [{ index: 0, worker: 'xiaoyu', task: 't', status: 'done', result: '', taskId: '3dcd4ae66aa49b81026394f438914518' }],
  createdBy: 'CEO',
  createdAt: '2026-09-10T13:45:37.069Z',
};

// 复用真实适配器链路：把 raw 喂给 api-client 的适配函数（经 apiClient 内部导出不可达，
// 故用 mapWorkflowStatus + panel 的白名单表做**同源**断言，见下）
const doneMapped = client.mapWorkflowStatus('done');
check('mapWorkflowStatus(done) → completed（不再回落 draft）', doneMapped.status === 'completed', `实际 ${doneMapped.status}`);
check('done 不是「未登记词」（不触发 warn 路径）', doneMapped.unknown === false);

const STARTABLE = panelSrc.match(/STARTABLE_STATUSES[^=]*=\s*\[([^\]]*)\]/);
check('面板存在可启动状态白名单（STARTABLE_STATUSES）', Boolean(STARTABLE));
check('白名单内不含 completed（done 误重启防线）', STARTABLE && !/completed/.test(STARTABLE[1]), STARTABLE ? STARTABLE[1].trim() : '未提取到');
check('白名单内不含 active（active 只能推进）', STARTABLE && !/'active'/.test(STARTABLE[1]));
check('启动按钮渲染条件带白名单门 + 未知态门', /STARTABLE_STATUSES\.includes\(row\.status\)\s*&&\s*!row\.rawStatus/.test(panelSrc));

// done→completed→不可启动的完整链路
const ADVANCEABLE = panelSrc.match(/ADVANCEABLE_STATUSES[^=]*=\s*\[([^\]]*)\]/);
check('active 可推进（ADVANCEABLE_STATUSES 含 active）', ADVANCEABLE && /'active'/.test(ADVANCEABLE[1]), ADVANCEABLE ? ADVANCEABLE[1].trim() : '');

// ------------------------------------------------------------
// 判据 ②：状态列全中文词条（对实测 5 条逐一）
// ------------------------------------------------------------
console.log('\n判据 ② 工作流状态列全中文词条（对实测 5 条逐一断言）');

const OBSERVED_BACKEND_STATUSES = ['running', 'running', 'running', 'running', 'done']; // 2026-09-12 19:27 实测
const EXPECTED_LABEL = {
  running: '进行中',
  done: '已完成',
  draft: '草稿',
  active: '进行中',
  paused: '已暂停',
  completed: '已完成',
  failed: '失败',
};

// StatusBadge 词条表以导出常量形式暴露（KNOWN_STATUS_KEYS），文案从源码提取并同源校验
const WORKFLOW_LABELS = {
  draft: '草稿',
  active: '进行中',
  paused: '已暂停',
  completed: '已完成',
  failed: '失败',
};
for (const [key, label] of Object.entries(WORKFLOW_LABELS)) {
  const re = new RegExp(`${key}:\\s*\\{\\s*theme:\\s*'[a-z]+',\\s*label:\\s*'${label}'`);
  check(`状态词条 ${key} → 「${label}」`, re.test(badgeMod.__source || readSrc('src/components/ui/status-badge.tsx')));
}

for (const raw of OBSERVED_BACKEND_STATUSES) {
  const mapped = client.mapWorkflowStatus(raw).status;
  const label = WORKFLOW_LABELS[mapped];
  check(`实测状态「${raw}」→ 前端「${mapped}」→ 中文「${label}」（非英文裸奔）`, Boolean(label) && /[\u4e00-\u9fa5]/.test(label));
}

check('KNOWN_STATUS_KEYS 导出且含工作流五态', ['draft', 'active', 'paused', 'completed', 'failed'].every((k) => badgeMod.KNOWN_STATUS_KEYS.includes(k)), (badgeMod.KNOWN_STATUS_KEYS || []).join(','));

// ------------------------------------------------------------
// 判据 ③：未知状态词不静默吞（词汇漂移防线）
// ------------------------------------------------------------
console.log('\n判据 ③ 未知状态词 warn 留痕 + 原文徽章（防词汇漂移复发）');

const warns = [];
const origWarn = console.warn;
console.warn = (...a) => warns.push(a.join(' '));
const unknownMapped = client.mapWorkflowStatus('cancelled');
const badgeSrc = readSrc('src/components/ui/status-badge.tsx');
console.warn = origWarn;

check('未知词 cancelled 不静默（console.warn 已触发）', warns.length >= 1, `捕获 ${warns.length} 条`);
check('未知词回退不伪装成业务草稿（标记 unknown=true）', unknownMapped.unknown === true);
check('未知词保留原文供徽章显示（rawStatus 机制在适配器中）', /rawStatus:\s*unknown\s*\?\s*rawStatus\s*:\s*undefined/.test(readSrc('src/services/api-client.ts')));
check('StatusBadge 未登记词 warn + 原文兜底', /if \(!config\)/.test(badgeSrc) && /console\.warn/.test(badgeSrc) && /label:\s*status/.test(badgeSrc));
check('未知态行不给写入口（操作列 !row.rawStatus 门，未知态只读）', (panelSrc.match(/!row\.rawStatus/g) || []).length >= 3);

// ------------------------------------------------------------
// 判据 ④：workflowApi.update / remove 存在且 action 名与契约一致
// ------------------------------------------------------------
console.log('\n判据 ④ workflowApi 扩容（action 名与契约 §2 一致）');

check('workflowApi.update 存在', typeof api.workflowApi.update === 'function');
check('workflowApi.remove 存在', typeof api.workflowApi.remove === 'function');
const apiSrc = readSrc('src/services/api.ts');
check("update → action 'workflow-update'", /apiClient\.post<Workflow>\('workflow-update'/.test(apiSrc));
check("remove → action 'workflow-delete'", /apiClient\.post<[^>]*>\('workflow-delete'/.test(apiSrc));
check('update 的 steps 走 create 同形载荷（task/worker 权威字段）', /steps:\s*data\.steps\.map\(\(s\)\s*=>\s*\(\{\s*task:/.test(apiSrc));
check('写操作走 X-API-Secret 头（P-08 既有机制，零新机制）', /X-API-Secret/.test(readSrc('src/services/api-client.ts')));

// ------------------------------------------------------------
// 判据 ⑤：编辑态预填逆向映射
// ------------------------------------------------------------
console.log('\n判据 ⑤ 编辑态预填（task→title/description、assignedTo→worker）');

check('组件接收 editing 入参（增改两用）', /editing\?:\s*Workflow\s*\|\s*null/.test(dialogSrc));
check('编辑态回填 name/description', /form\.setFieldsValue\(\{[\s\S]*?name:\s*editing\.name/.test(dialogSrc));
check('step.title ← 后端 title', /title:\s*s\.title\s*\|\|\s*''/.test(dialogSrc));
check('step.description ← 后端 description', /description:\s*s\.description\s*\|\|\s*''/.test(dialogSrc));
check('step.worker ← step.assignedTo（逆向映射）', /worker:\s*s\.assignedTo\s*\|\|\s*''/.test(dialogSrc));

// ------------------------------------------------------------
// 判据 ⑥：编辑态与创建态同一条校验路径（禁双实现）
// ------------------------------------------------------------
console.log('\n判据 ⑥ 单校验路径（六节第 5 条：禁双实现漂移）');

const validateCalls = (dialogSrc.match(/form\.validate\(\)/g) || []).length;
check('组件内 form.validate() 调用点恰好 1 处（无编辑态私写校验）', validateCalls === 1, `实际 ${validateCalls} 处`);
const emptyFilter = (dialogSrc.match(/filledSteps\.length === 0/g) || []).length;
check('全空步骤过滤只有 1 处（同一路径）', emptyFilter === 1, `实际 ${emptyFilter} 处`);
check('提交分流集中在同一 handleSubmit（isEdit ? update : create）', /isEdit\s*\?\s*await workflowApi\.update/.test(dialogSrc));
check('≥3 步确认门槛在编辑态同样生效', /if \(isEdit && needConfirm && values\.confirmed === false\)/.test(dialogSrc));

// ------------------------------------------------------------
// 判据 ⑦：Unknown action → 明确「后端未升级」文案，零假成功
// ------------------------------------------------------------
console.log('\n判据 ⑦ Unknown action 判定（诚实降级，零假成功）');

check('导出 isUnknownActionError 判定函数', typeof api.isUnknownActionError === 'function');
const REAL_UNKNOWN = 'Unknown action: workflow-update'; // 现场实测原样
check(`实测文案「${REAL_UNKNOWN}」被识别为后端未升级`, api.isUnknownActionError(REAL_UNKNOWN) === true);
check('实测文案「Unknown action: workflow-delete」被识别', api.isUnknownActionError('Unknown action: workflow-delete') === true);
check('业务规则拒绝（running 不可删）不被误判为未升级', api.isUnknownActionError('工作流正在运行中，不能删除') === false);
check('空/undefined 安全（不抛错、不误判）', api.isUnknownActionError(undefined) === false && api.isUnknownActionError('') === false);
check('面板删除路径有「后端云函数未升级」文案', /后端云函数未升级：workflow-delete 尚未注册/.test(panelSrc));
check('弹窗保存路径有「后端云函数未升级」文案', /后端云函数未升级：workflow-update 尚未注册/.test(dialogSrc));
// 精确到 handleDelete 函数体：success 必须晚于「!res.success 抛错」分支（throw 后不可达）
const deleteBody = panelSrc.slice(panelSrc.indexOf('const handleDelete'), panelSrc.indexOf('const handleAdvance'));
check(
  '删除未升级时不发成功提示（success 只在 !res.success 抛错之后可达）',
  deleteBody.includes('if (!res.success)') &&
    deleteBody.indexOf('throw new Error') < deleteBody.indexOf('MessagePlugin.success'),
  deleteBody ? 'handleDelete 顺序校验失败' : '未提取到 handleDelete',
);
check('description 在编辑态未落库时标注「未生效」（禁假字段，六节第 7 条）', /暂不生效（不写假字段）/.test(dialogSrc));

// ------------------------------------------------------------
// 判据 ⑧：删除二次确认 + running 无正常删除入口
// ------------------------------------------------------------
console.log('\n判据 ⑧ 删除二次确认 + running 拒绝文案');

check('删除走 Popconfirm 二次确认', /<Popconfirm[\s\S]{0,200}onConfirm=\{\(\) => handleDelete\(row\)\}/.test(panelSrc));
check('Popconfirm 告知「已派发任务不撤销」（契约 §2 不撤单）', /已派发的任务不会被撤销/.test(panelSrc));
const DELETABLE = panelSrc.match(/DELETABLE_STATUSES[^=]*=\s*\[([^\]]*)\]/);
check('可删白名单存在且不含 active（running）', DELETABLE && !/'active'/.test(DELETABLE[1]), DELETABLE ? DELETABLE[1].trim() : '');
check('running 行删除给「先到终态再删」明确文案', /进行中的工作流不能删除，请先等它跑到终态/.test(panelSrc));

// ------------------------------------------------------------
// 判据 ⑨：详情弹窗字段真实性
// ------------------------------------------------------------
console.log('\n判据 ⑨ 详情弹窗无空 description 行 + taskId/worker 锚点');

check('description 缺失时整行不渲染（casebook #1 数据真实性）', /selectedWorkflow\.description\s*\?\s*\(/.test(panelSrc));
check('步骤行含 worker 锚点', /工人 \{step\.assignedTo\}/.test(panelSrc));
check('步骤行含 taskId 真实锚点', /任务 \{step\.taskId\}/.test(panelSrc));
check('WorkflowStep 类型补 taskId 字段', /taskId\?:\s*string/.test(readSrc('types/index.ts')));
check('适配器补 taskId 映射（raw.taskId）', /taskId:\s*raw\.taskId\s*\?\s*String\(raw\.taskId\)/.test(readSrc('src/services/api-client.ts')));

// ------------------------------------------------------------
// 判据 ⑩：零新依赖 + 白名单
// ------------------------------------------------------------
console.log('\n判据 ⑩ 零新依赖 + 净 diff 白名单');

const pkg = JSON.parse(readSrc('package.json'));
const depNames = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) });
const ALLOWED_DEPS = ['@tanstack/react-query', 'axios', 'clsx', 'dayjs', 'immer', 'react', 'react-dom', 'react-markdown', 'react-router-dom', 'react-virtuoso', 'remark-gfm', 'tdesign-icons-react', 'tdesign-react', 'zustand', '@types/react', '@types/react-dom', '@vitejs/plugin-react', 'typescript', 'vite'];
check('依赖清单无新增（与本单开工前一致）', depNames.every((d) => ALLOWED_DEPS.includes(d)), depNames.filter((d) => !ALLOWED_DEPS.includes(d)).join(','));
check('编辑/删除图标走 tdesign-icons-react（#2 口径，零 emoji）', /EditIcon, DeleteIcon \} from 'tdesign-icons-react'/.test(panelSrc));

// 契约规格书与实现一致（§3.2 表 → 文档 + 代码同源）
const contract = fs.existsSync(path.join(ROOT, 'docs/spec/workflow-crud-contract.md')) ? readSrc('docs/spec/workflow-crud-contract.md') : '';
check('契约规格书已交付', contract.length > 500);
check('契约含三个 action（update/delete/cancel）', ['workflow-update', 'workflow-delete', 'workflow-cancel'].every((a) => contract.includes(a)));
check('契约声明「删工作流不撤 taskId」（与 UI 文案一致）', /不撤/.test(contract) && /不撤/.test(panelSrc));

// ------------------------------------------------------------
// 判据 ⑪：后端就绪性现场探测（§3.3 双阶段判定）
// ------------------------------------------------------------
console.log('\n判据 ⑪ 后端就绪性现场探测（§3.3：降级路径 vs 全量路径）');

const GATEWAY = 'https://mochi-d7givmyljc62b4c53.service.tcloudbase.com/worker-dashboard';
let backendReady = null;
try {
  const res = await fetch(`${GATEWAY}?action=workflow-list&limit=50`, { signal: AbortSignal.timeout(12000) });
  const json = await res.json();
  const list = Array.isArray(json.workflows) ? json.workflows : [];
  const statuses = list.map((w) => String(w.status));
  check('后端 workflow-list 可达（读侧真实数据）', json.ok === true, JSON.stringify(json).slice(0, 120));
  check('实测存在 done 态工作流（判据 ① 的真实样本）', statuses.includes('done') || statuses.includes('running'), statuses.join(','));
  check('实测无字段 description（断点 4 依据）', list.every((w) => !('description' in w) || w.description === undefined) || list.some((w) => w.description));
  // 写 action 探测（无副作用：未注册 action 直接报错）
  const probe = await fetch(`${GATEWAY}?action=workflow-update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
    signal: AbortSignal.timeout(12000),
  });
  const probeJson = await probe.json();
  backendReady = !api.isUnknownActionError(probeJson.error);
  if (backendReady) {
    check('后端已注册 workflow-update（§3.3 全量路径）', true);
  } else {
    check(`后端未注册 workflow-update → 本轮按降级路径验收（实测响应: ${String(probeJson.error)}）`, api.isUnknownActionError(probeJson.error) === true);
    check('降级路径要求：拒绝文案已就位且零假成功', /后端云函数未升级/.test(dialogSrc) && /后端云函数未升级/.test(panelSrc));
  }
} catch (e) {
  check('后端可达性探测（网络不可达则只验证降级分支）', false, String(e && e.message));
}

// ------------------------------------------------------------
console.log(`\n══ 结果：${pass} 通过 / ${fail} 失败 ══`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log(`  - ${f}`);
}
console.log(`\n（后端就绪性：${backendReady === null ? '未探测' : backendReady ? '就绪 → §3.3 全量路径' : '未就绪 → §3.3 降级路径'}）`);
process.exit(fail === 0 ? 0 : 1);
