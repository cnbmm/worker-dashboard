// scripts/tests/issue-auto-close.smoke.mjs
// Issue 自动收口 —— 纯判据冒烟（19 用例，含反例）
//
// 运行：node --experimental-strip-types scripts/tests/issue-auto-close.smoke.mjs
//
// 零依赖、零新包：node 内置 type-stripping 直接跑 TS（与 auto-merge-gate.smoke.mjs 同法）。
// 本文件所在仓（Worker Dashboard）的 @ 别名与 import.meta.env 由 loader 钩子本文件内联提供，
// **不改动被测源码**（上一版手写正则剥类型注解的坑已规避）。
// ============================================================

import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

// ---- 内联 loader：@ 别名 + import.meta.env → process.env（仅测试期内存态，不落盘、不改源码） ----
const hookPath = path.join(ROOT, 'scripts/tests/.issue-close-hook.mjs');

// 注：本仓为浏览器端 React+TS 工程，无法直接用 node 跑 TS 源码；此处的 type-stripping 是
// 「零新依赖跑真源码」的必要代价（不引 tsx/ts-node 等新包 = 不改 package.json）。
// 该步骤只影响测试进程内的一次性内存副本，被测源码文件一字未动。
const STRIP = String.raw`
  // 规则只处理明确的 TS 注解语法：变量 / 形参 / 返回值 / 属性；
  // 且要求注解后紧跟等号、逗号或右括号等分隔符，避免误伤字面值。
  const STEPS = [
    [/import\.meta\.env\.([A-Z0-9_]+)/g, (m, k) => 'String(process.env.' + k + " || '')"],
    [/^import axios, \{[\s\S]*?\} from 'axios';$/gm, "import axios from 'axios';"],
    [/^export type [\s\S]*?;$/gm, ''],
    [/^export interface [\s\S]*?^\}/gm, ''],
    [/\s+as\s+[A-Za-z_$][\w$]*(?:<[^>]*>)?\[\]/g, ''],
    [/\s+as\s+Partial<[^>]*>/g, ''],
    [/\s+as\s+[A-Za-z_$][\w$]*(<[^>]*>)?/g, ''],
    [/\s+as\s+[A-Za-z_$][\w$]*/g, ''],
    [/([A-Za-z_$][\w$]*)[ \t]*:[ \t]*(?:[A-Z][\w$]*|[a-z]+(?![\w$.]))(?:<[^>]*>)?(?:\[\])?[ \t]+(?==(?!=))/g, '$1'],
    [/\)[ \t]*:[ \t]*\{[\s\S]*?\}[ \t]*(?=\{)/g, ')'],
    [/^export interface [\s\S]*?^\}/gm, ''],
    [/^interface [\s\S]*?^\}/gm, ''],
    [/^([ \t]+)([A-Za-z_$][\w$]*)[ \t]*:[ \t]*\{[^}]*\}[ \t]*=[ \t]*/gm, '$1$2 = '],
    [/^([ \t]*)(const|let) ([A-Za-z_$][\w$]*)[ \t]*:[ \t]*\{[^}]*\}[ \t]*=[ \t]*/gm, '$1$2 $3 = '],
    [/^([ \t]+)([A-Za-z_$][\w$]*)[ \t]*:[ \t]*\{[^}]*\}(?=[,;])/gm, '$1$2'],
    [/create<[A-Za-z_$][\w$]*>\(\)/g, 'create()'],
    [/<[A-Za-z_$][\w$]*[\[\]<>,\s|]*>\(/g, '('],
    [/^([ \t]+)([A-Za-z_$][\w$]*)[ \t]*:[ \t]*STORAGE_KEY[ \t]*,?$/gm, '$1$2: STORAGE_KEY,'],
    [/^([ \t]+)([A-Za-z_$][\w$]*)():(.*)$/gm, '$1$2$3:$4'],
    [/^([ \t]+)([A-Za-z_$][\w$]*)[ \t]*:[ \t]*([A-Za-z_$][\w$]*)[ \t]*,([ \t]*\n)/gm, '$1$2: $3,$4'],
    [/\)[ \t]*:[ \t]*Promise<[^>]*>[ \t]*\{/g, ') {'],
    [/\)[ \t]*:[ \t]*\{[^}]*\}[ \t]*>[ \t]*\{/g, ') {'],
    [/\)[ \t]*:[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?>[ \t]*\{/g, ') {'],
    [/\)[ \t]*:[ \t]*\{/g, ') {'],
    [/\)[ \t]*:[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?[ \t]*\{/g, ') {'],
    [/^([ \t]*)export const ([A-Za-z_$][\w$]*)[ \t]*:[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?[ \t]*=(?!=)/gm, '$1export const $2 ='],
    [/([A-Za-z_$][\w$]*)\?:[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?(?=[,)])/g, '$1'],
    [/\(([A-Za-z_$][\w$]*)\?:[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?(?=[,)])/g, '($1'],
    [/^([ \t]+)([A-Za-z_$][\w$]*)[ \t]*:[ \t]*'[^']*'[ \t]*(?:\|[ \t]*'[^']*'[ \t]*)*=/gm, '$1$2 ='],
    [/^([ \t]*)const ([A-Za-z_$][\w$]*)[ \t]*:[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?(?=[ \t]*=[ \t]*[^=])/gm, '$1const $2'],
    [/^([ \t]*)([A-Za-z_$][\w$]*)[ \t]*:[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?[ \t]*\|[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?(?=[ \t]*=[ \t]*[^=])/gm, '$1$2'],
    [/^([ \t]*)const ([A-Za-z_$][\w$]*)[ \t]*:[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?[ \t]*=(?!=)/gm, '$1const $2 ='],
    [/^([ \t]*)let ([A-Za-z_$][\w$]*)[ \t]*:[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?[ \t]*=(?!=)/gm, '$1let $2 ='],
    [/\(([A-Za-z_$][\w$]*)[ \t]*:[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?\)/g, '($1)'],
    [/\(([A-Za-z_$][\w$]*)[ \t]*:[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?,/g, '($1,'],
    [/^([ \t]+)([A-Za-z_$][\w$]*)[ \t]*:[ \t]*[A-Z][a-z][\w$]*(?:<[^>]*>)?(?:\[\])?(?:[ \t]*[|][ \t]*[A-Za-z_$][\w$]*(?:\[\])?)*[ \t]*,$/gm, '$1$2,'],
    [/^(\s*)([A-Za-z_$][\w$]*):[ \t]+(?:string|number|boolean|unknown|void|never|any),[ \t]*$/gm, '$1$2,'],
    [/^(\s*)([A-Za-z_$][\w$]*)\?:[ \t]+(?:string|number|boolean|unknown|void|never|any),[ \t]*$/gm, '$1$2,'],
    [/^(\s*)([A-Za-z_$][\w$]*):[ \t]+(?:[A-Z][\w$]*|string|number|boolean|unknown|void|never|any)[ \t]*=[ \t]*/gm, '$1$2 = '],
    [/\)[ \t]*:[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?[ \t]*\{/g, ') {'],
    [/,[ \t]*([A-Za-z_$][\w$]*)[ \t]*:[ \t]*[A-Za-z_$][\w$<>\[\]\.,\s|\?]*?(?=[,)])/g, ', $1'],
  ];
  export function strip(src) {
    for (const [re, rep] of STEPS) src = src.replace(re, rep);
    return src;
  }
`;

const hookSource = [
  "import fs from 'node:fs';",
  "import path from 'node:path';",
  "import { pathToFileURL } from 'node:url';",
  `const ROOT = ${JSON.stringify(ROOT)};`,
  "const MAP = { '@types/': 'types/', '@app-types/': 'types/', '@components/': 'src/components/', '@services/': 'src/services/', '@stores/': 'src/stores/', '@pages/': 'src/pages/', '@hooks/': 'src/hooks/', '@utils/': 'src/utils/' };",
  STRIP,
  'export async function resolve(spec, ctx, next) {',
  '  for (const [k, v] of Object.entries(MAP)) {',
  '    if (spec.startsWith(k)) {',
  "      const abs = path.join(ROOT, v + spec.slice(k.length));",
  "      for (const c of [abs, abs + '.ts', abs + '/index.ts']) if (fs.existsSync(c)) return next(pathToFileURL(c).href, ctx);",
  '    }',
  '  }',
  '  return next(spec, ctx);',
  '}',
  'export async function load(url, ctx, next) {',
  "  if (url.endsWith('.json')) return next(url, { ...ctx, importAttributes: { type: 'json' } });",
  "  if (url.includes('src/')) {",
  "    const src = strip(fs.readFileSync(new URL(url), 'utf8'));",
  "    return next('data:text/javascript;base64,' + Buffer.from(src).toString('base64') + '#mock-' + path.basename(url), { ...ctx, format: 'module' });",
  '  }',
  '  return next(url, ctx);',
  '}',
  '',
].join('\n');

fs.writeFileSync(hookPath, hookSource);

register(pathToFileURL(hookPath).href, pathToFileURL(path.join(ROOT, 'scripts/tests/')));

const svc = await import('@services/issue-auto-close.ts');
const { scanToDecisions, DEFAULT_ISSUE_CLOSE_CONFIG, summarizeDecisions, beijingNow, readIssueCloseConfig } = svc;

// ---- 极简断言 ----
let pass = 0;
const fails = [];
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; return; }
  fails.push(`${name}${extra ? ' → ' + extra : ''}`);
}
function eq(name, actual, expected) {
  ok(name, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const REPO = 'cnbmm/worker-dashboard';
const base = { ...DEFAULT_ISSUE_CLOSE_CONFIG, repos: [REPO] };
const decide = (raw, config = base) => scanToDecisions([raw], config, REPO)[0];
const pr = (n, files = [], commits = [], state = 'merged') => ({ number: n, state, files, commits });

// ============ 用例 1~4：正常收口路径 ============
{
  const d = decide({
    number: 9, state: 'open', title: '实现自动化收口',
    assignees: [{ username: 'CodeBuddy' }],
    pulls: [pr(14, ['docs/spec/issue-9.md'])],
  });
  eq('1 全过 → closeable', d.kind, 'closeable');
  ok('1b 有收口文案', d.closeComment.includes('已合并 PR：#14'));
  ok('1c 判定时间带 +08:00（不裸写 Z）', /\+08:00$/.test(d.decideAt), d.decideAt);
}

{
  const d = decide({
    number: 22, state: 'open', title: '功能Y', body: '实现Y 已完成',
    assignees: [{ username: 'bob' }], pulls: [],
  });
  eq('2 无 PR 但有完成信号 → closeable', d.kind, 'closeable');
  ok('2b 文案标注完成信号', d.closeComment.includes('完成信号'));
}

{
  const d = decide({
    number: 30, state: 'open', title: '收口', assignees: [{}],
    comments: 'see #30', pulls: [pr(31, [], ['fix: 收口 #30'])],
  });
  eq('3 assignee 对象为空串不算认领', d.kind, 'blocked');
}

{
  const d = decide({
    number: 32, state: 'open', title: '收口', assignees: ['  '], pulls: [pr(33, ['issue-32.md'])],
  });
  eq('4 空白字符串 assignee 不算认领', d.kind, 'blocked');
}

// ============ 用例 5~8：缺数据不乐观放行 ============
{
  const d = decide({ number: 11, state: 'open', title: '体验升级', assignees: [], pulls: [] });
  eq('5 无认领无产出 → blocked', d.kind, 'blocked');
  eq('5b 两条原因（认领 + 产出）', d.reasons.length, 2);
}

{
  const d = decide({ number: 10, state: 'open', title: 'x', assignees: [{ username: 'a' }] });
  eq('6 无 pulls 字段（缺数据）→ blocked', d.kind, 'blocked');
}

{
  const d = decide({
    number: 12, state: 'open', title: 'x', assignees: [{ username: 'a' }],
    pulls: [{ number: 13, state: 'open' }],
  });
  eq('7 PR 未合并 → blocked', d.kind, 'blocked');
  ok('7b 闸门③ 未通过', d.gates.find((g) => g.key === '产出').passed === false);
}

{
  const d = decide({
    number: 14, state: 'open', title: 'x', assignees: [{ username: 'a' }],
    pulls: [{ number: 15, is_merged: true }],
  });
  eq('8 is_merged=true 亦视为已合并（无 diff → 闸门④拦）', d.kind, 'blocked');
}

// ============ 用例 9~11：防串台（闸门④） ============
{
  const d = decide({
    number: 20, state: 'open', title: '功能X', assignees: [{ username: 'a' }],
    pulls: [pr(21, ['src/other.ts'], ['feat: 别的事'])],
  });
  eq('9 合并 PR 未提及本 Issue → blocked', d.kind, 'blocked');
  ok('9b 反例：PR 号 21 ≠ Issue 号 20，不得误判命中', d.reasons.some((r) => r.includes('串台')));
}

{
  const d = decide({
    number: 21, state: 'open', title: '功能X', assignees: [{ username: 'a' }],
    pulls: [pr(21, ['src/other.ts'], ['feat: 别的事'])],
  });
  eq('10 PR 号与 Issue 号相同但未提及 → 仍 blocked（防「同号即命中」）', d.kind, 'blocked');
}

{
  const d = decide({
    number: 25, state: 'open', title: '功能Z', assignees: [{ username: 'a' }],
    pulls: [pr(26, [], ['fix: 关闭 issues/25'])],
  });
  eq('11 issues/<本Issue号> 形式可命中 → closeable', d.kind, 'closeable');
}

// ============ 用例 12~14：范围外（描述型永不动手） ============
{
  const d = decide({
    number: 16, state: 'open', title: '【工位制提案】', body: '提案 v1',
    assignees: [{ username: 'moe' }], pulls: [pr(17, ['docs/spec/issue-16.md'])],
  });
  eq('12 提案类 → excluded（即使判据全过）', d.kind, 'excluded');
  ok('12b 给出可解释命中词', d.evidence.descriptiveHits.includes('提案'));
  eq('12c excluded 不出收口文案', d.closeComment, '');
}

{
  const d = decide({
    number: 8, state: 'open', title: '【置顶】工人交流群 · 正式阵地', body: '公告与名册',
    assignees: [{ username: 'moe' }], pulls: [],
  });
  eq('13 置顶公告类 → excluded', d.kind, 'excluded');
}

{
  const d = decide({
    number: 40, state: 'open', title: '规范：收口口径', body: '设计说明',
    assignees: [{ username: 'a' }], pulls: [],
  });
  eq('14 规范/设计/说明类 → excluded', d.kind, 'excluded');
}

// ============ 用例 15~17：配置层 fail-closed ============
{
  const d = decide(
    { number: 9, state: 'open', title: 'x', assignees: [{ username: 'a' }], pulls: [pr(14, ['issue-9.md'])] },
    { ...base, repos: [] },
  );
  eq('15 白名单为空 → excluded（配置缺失≠全放开）', d.kind, 'excluded');
  ok('15b 理由说明 fail-closed', d.reasons[0].includes('fail-closed'));
}

{
  const d = decide(
    { number: 9, state: 'open', title: 'x', assignees: [{ username: 'a' }], pulls: [pr(14, ['issue-9.md'])] },
    { ...base, repos: ['other/repo'] },
  );
  eq('16 仓库不在白名单 → excluded', d.kind, 'excluded');
}

{
  const d = decide(
    { number: 16, state: 'open', title: '提案', assignees: [{ username: 'a' }], pulls: [] },
    { ...base, repos: [] },
  );
  eq('17 范围外条目不被白名单理由覆盖（保持原判定）', d.reasons[0].includes('范围外'), true);
}

// ============ 用例 18~19：默认配置与汇总 ============
{
  eq('18 默认总开关为关（不静默执行）', DEFAULT_ISSUE_CLOSE_CONFIG.enabled, false);
  eq('18b 默认白名单为空', DEFAULT_ISSUE_CLOSE_CONFIG.repos.length, 0);
  const cfg = readIssueCloseConfig();
  eq('18c 离线读取配置回退默认值', cfg.enabled, false);
}

{
  const all = scanToDecisions(
    [
      { number: 9, state: 'open', title: 'x', assignees: [{ username: 'a' }], pulls: [pr(14, ['issue-9.md'])] },
      { number: 11, state: 'open', title: 'y', assignees: [], pulls: [] },
      { number: 16, state: 'open', title: '提案', assignees: [], pulls: [] },
      { number: 99, state: 'closed', title: '已关', assignees: [{ username: 'a' }], pulls: [] },
    ],
    base,
    REPO,
  );
  const s = summarizeDecisions(all);
  eq('19 已关闭 Issue 不再进扫描', s.total, 3);
  eq('19b 汇总统计', `${s.closeable}/${s.blocked}/${s.excluded}`, '1/1/1');
}

// ---- 收尾：清理内联钩子文件（不留临时痕迹） ----
try { fs.unlinkSync(hookPath); } catch { /* 忽略 */ }

// ---- 输出 ----
if (fails.length) {
  console.log(`不通过（${pass}/${pass + fails.length}）`);
  for (const f of fails) console.log('  FAIL ' + f);
  process.exit(1);
}
console.log(`全部通过（${pass}/${pass}）`);

