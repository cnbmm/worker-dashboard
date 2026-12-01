#!/usr/bin/env node
// ============================================================
// Worker Dashboard — TypeScript 诊断器（无外部依赖）
// ============================================================
// 为什么需要它（F-G1 开工卡点实录）：
//   本仓 `npm run typecheck`（tsc -b）在裸环境必然失败，且失败原因是**环境型**的、
//   与被检查代码无关，导致「tsc 不新增错误」这条验收判据无法取证：
//     ① tsconfig.node.json `types: ["node"]` 需要 node_modules/@types/node，
//        但它不是依赖树产物（仅由 @types/react 等间接带来的 types 子包）；
//     ② tsconfig.app.json `types: ["vite/client"]` 在 tsc -b（project references）
//        路径下解析失败：`Cannot find type definition file for 'vite/client'`
//        （vite 6 不把 client.d.ts 暴露为 root 级 @types 包）。
//   → tsc -b 连程序都没建起来就退出，「错误计数」根本拿不到。
//
// 本脚本用 TypeScript 编译器 API 做「显式合并覆盖」：把 types 与 typeRoots 指到
// 真实可解析的位置后建程序，从而拿到**可复核、可比较、可复现**的错误计数。
// 它只读数、不改任何被检查代码；仅 node_modules 内已有 typescript 即可运行。
//
// 用法:
//   node tools/ts/ts-check.cjs                  # 打印汇总 + 明细
//   node tools/ts/ts-check.cjs --json           # 机读输出（CI 比对用）
//   node tools/ts/ts-check.cjs --baseline       # 把当前计数写入基线文件
//   node tools/ts/ts-check.cjs --compare        # 与基线比对，新增错误则 rc=1
//   node tools/ts/ts-check.cjs -p tsconfig.app.json
//
// 退出码: 0 = 未新增错误；1 = 新增错误 / 基线缺失 / 无法运行
// ============================================================

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
// 覆盖式基线：文件/行号会随编辑漂移，按「文件 × TS 错误码」计数做对比才稳定
const BASELINE_FILE = path.join(ROOT, 'tools', 'ts', 'ts-baseline.json');

// ---- 参数解析 ----
const args = process.argv.slice(2);
const wantJson = args.includes('--json');
const wantBaseline = args.includes('--baseline');
const wantCompare = args.includes('--compare');
const pIdx = args.indexOf('-p');
const cfgRel = pIdx !== -1 ? args[pIdx + 1] : 'tsconfig.app.json';

// ---- 加载 typescript（只从本仓 node_modules 取，绝不联网/不装包）----
function loadTypeScript() {
  const candidates = [
    path.join(ROOT, 'node_modules', 'typescript', 'lib', 'typescript.js'),
    path.join(ROOT, 'node_modules', 'typescript', 'lib', 'typescript.d.ts'),
  ];
  const js = candidates[0];
  if (!fs.existsSync(js)) {
    console.error('[ts-check] 未找到本仓 node_modules/typescript —— 请先执行 npm ci');
    process.exit(1);
  }
  return require(js);
}

const ts = loadTypeScript();

// ---- 建程序（显式覆盖 types/typeRoots，绕开环境型解析失败）----
function buildDiagnostics(cfgFile) {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    cfgFile,
    {
      noEmit: true,
      // 关键覆盖：把 typeRoots 指到 node_modules（原配置指向缺失的 ./types 语义），
      // 并把 types 收敛为可解析集合，避免 TS2688 污染计数
      typeRoots: [path.join(ROOT, 'node_modules')],
      types: ['vite/client'],
    },
    ts.sys,
  );

  if (!parsed) {
    console.error(`[ts-check] 无法解析配置: ${cfgFile}`);
    process.exit(1);
  }

  const program = ts.createProgram(parsed.fileNames, parsed.options, ts.createCompilerHost(parsed.options));
  const diags = ts.getPreEmitDiagnostics(program);

  return diags.map((d) => {
    const fileName = d.file ? path.relative(ROOT, d.file.fileName).split(path.sep).join('/') : '(global)';
    let line = 0;
    if (d.file && typeof d.start === 'number') {
      line = d.file.getLineAndCharacterOfPosition(d.start).line + 1;
    }
    return {
      code: `TS${d.code}`,
      file: fileName,
      line,
      message: ts.flattenDiagnosticMessageText(d.messageText, ' '),
    };
  });
}

// ---- 计数（两条口径，互为交叉验证）----
// exact  : 文件:行:列:错误码 —— 最细，但行号随编辑漂移
// bucket : 文件 × 错误码     —— 比对用，稳定且能区分「新增错误」与「行位移」
function countExact(list) {
  return new Set(list.map((d) => `${d.file}:${d.line}:${d.code}`)).size;
}

function countBucket(list) {
  const map = {};
  for (const d of list) {
    const key = `${d.file}\t${d.code}`;
    map[key] = (map[key] || 0) + 1;
  }
  return map;
}

function bucketTotal(map) {
  return Object.values(map).reduce((a, b) => a + b, 0);
}

const diags = buildDiagnostics(path.resolve(ROOT, cfgRel));
const exact = countExact(diags);
const bucket = countBucket(diags);

if (wantBaseline) {
  const payload = {
    _comment: 'ts-check.cjs 基线：文件 × 错误码 计数。新增错误即失败（--compare）。',
    generatedAt: new Date().toISOString(),
    config: cfgRel,
    exact,
    bucketTotal: bucketTotal(bucket),
    bucket,
  };
  fs.writeFileSync(BASELINE_FILE, JSON.stringify(payload, null, 2) + '\n');
  console.log(`[ts-check] 基线已写入 ${path.relative(ROOT, BASELINE_FILE)}（exact=${exact}）`);
  process.exit(0);
}

if (wantCompare) {
  if (!fs.existsSync(BASELINE_FILE)) {
    console.error('[ts-check] 基线缺失，请先 --baseline');
    process.exit(1);
  }
  const base = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
  const added = [];
  const removed = [];
  const grown = [];
  const shrunk = [];
  for (const [key, n] of Object.entries(bucket)) {
    const before = base.bucket[key] || 0;
    if (before === 0) added.push(`${key} (${n})`);
    else if (n > before) grown.push(`${key}: ${before} → ${n}`);
  }
  for (const [key, n] of Object.entries(base.bucket)) {
    if (!bucket[key]) removed.push(`${key} (${n})`);
    else if (bucket[key] < n) shrunk.push(`${key}: ${n} → ${bucket[key]}`);
  }
  console.log(`[ts-check] baseline=${base.exact}  current=${exact}`);
  if (removed.length) console.log(`  已消除 ${removed.length} 项:\n    ${removed.join('\n    ')}`);
  if (shrunk.length) console.log(`  减少 ${shrunk.length} 项:\n    ${shrunk.join('\n    ')}`);
  if (grown.length) console.log(`  增多 ${grown.length} 项:\n    ${grown.join('\n    ')}`);
  if (added.length) {
    console.error(`[ts-check] ❌ 新增 ${added.length} 项错误:\n    ${added.join('\n    ')}`);
    process.exit(1);
  }
  console.log('[ts-check] ✅ 无新增 TS 错误');
  process.exit(0);
}

const summary = {
  config: cfgRel,
  exact,
  bucketTotal: bucketTotal(bucket),
  byCode: Object.entries(
    diags.reduce((acc, d) => {
      acc[d.code] = (acc[d.code] || 0) + 1;
      return acc;
    }, {}),
  ).sort((a, b) => b[1] - a[1]),
  byFile: Object.entries(
    diags.reduce((acc, d) => {
      acc[d.file] = (acc[d.file] || 0) + 1;
      return acc;
    }, {}),
  ).sort((a, b) => b[1] - a[1]),
};

if (wantJson) {
  console.log(JSON.stringify({ summary, diagnostics: diags }, null, 2));
} else {
  console.log(`[ts-check] ${cfgRel}  exact=${summary.exact}  bucketTotal=${summary.bucketTotal}`);
  console.log('[ts-check] 按错误码:');
  for (const [code, n] of summary.byCode) console.log(`  ${code}\t${n}`);
  console.log('[ts-check] 按文件:');
  for (const [file, n] of summary.byFile) console.log(`  ${n}\t${file}`);
  console.log('[ts-check] 明细:');
  for (const d of diags) console.log(`  ${d.code}\t${d.file}:${d.line}\t${d.message}`);
}
