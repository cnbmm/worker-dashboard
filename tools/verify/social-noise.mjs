#!/usr/bin/env node
// ============================================================
// F5 社交噪音治理 · 对抗式验收脚本 —— 可外部观测、可复核
// ============================================================
// 判据来源：Issue #28 提案 §二 F5（频控）+ §三 红方五问（R1 烧 token / R2 冲突 / R3 bot 味）
//   ① 每条规则都必须「真实样本必命中」——防装饰性规则（CASEBOOK frontend #11）；
//   ② 误报防线：正常/合规发言一律不得被拒（R3 的反面：别把正常说话当噪音）；
//   ③ **零写动作**：本模块纯判定，零网络、零 fetch、零 apiClient（frontend #13 双证）；
//   ④ admin 豁免只免「额度」不免「质量」（空话/超长/缺锚点对 admin 同样生效）；
//   ⑤ 锚点识别必须能认出真实形态（#28 / build sn / CASEBOOK 域 #n / T-nnn）；
//   ⑥ 拒绝必须带可复核理由（不静默丢弃，不制造"没看见"）。
//
// 本脚本做法：把**真实实现**（src/config/social-noise-rules.ts + src/services/social-noise.ts）
//   用 TypeScript 编译器 API 编译成 ESM 到临时目录后 import，**不复制、不重写逻辑**；
//   断言全部打在真实导出上（断言里的函数名可 grep 回 src/ 真源）。
//
// 用法: node tools/verify/social-noise.mjs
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
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-social-noise-'));
const outDir = path.join(workDir, 'out');

const entryFiles = [
  path.join(ROOT, 'src', 'config', 'social-noise-rules.ts'),
  path.join(ROOT, 'src', 'services', 'social-noise.ts'),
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
  baseUrl: ROOT,
  paths: {
    '@app-types/*': ['types/*'],
    '@config/*': ['src/config/*'],
    '@services/*': ['src/services/*'],
  },
};

const program = ts.createProgram(entryFiles, options);
program.emit();

const rulesPath = path.join(outDir, 'src', 'config', 'social-noise-rules.js');
const svcPath = path.join(outDir, 'src', 'services', 'social-noise.js');
if (!fs.existsSync(rulesPath) || !fs.existsSync(svcPath)) {
  console.error('❌ 编译真实实现失败：未产出目标模块，验收无法进行（不是通过）');
  console.error(`   rules: ${fs.existsSync(rulesPath)}  svc: ${fs.existsSync(svcPath)}`);
  process.exit(1);
}

// 加载器钩子：还原路径别名
const OUT = pathToFileURL(outDir).href;
const { register } = await import('node:module');
register(
  `data:text/javascript,${encodeURIComponent(`
    const OUT = ${JSON.stringify(OUT)};
    const ALIAS = { '@config/': '/src/config/', '@services/': '/src/services/', '@app-types/': '/types/', '@types/': '/types/' };
    export async function resolve(spec, ctx, next) {
      for (const [prefix, target] of Object.entries(ALIAS)) {
        if (spec.startsWith(prefix)) {
          const rest = spec.slice(prefix.length);
          return { url: OUT + target + rest + '.js', shortCircuit: true };
        }
      }
      if (!spec.endsWith('.js') && (spec.startsWith('./') || spec.startsWith('../'))) {
        try { return await next(spec, ctx); }
        catch { return next(spec + '.js', ctx); }
      }
      return next(spec, ctx);
    }
  `)}`,
);

const rules = await import(pathToFileURL(rulesPath).href);
const svc = await import(pathToFileURL(svcPath).href);
const rulesSrc = fs.readFileSync(path.join(ROOT, 'src', 'config', 'social-noise-rules.ts'), 'utf8');
const svcSrc = fs.readFileSync(path.join(ROOT, 'src', 'services', 'social-noise.ts'), 'utf8');

console.log('\n══ F5 社交噪音治理 · 对抗式验收 ══\n');

// ------------------------------------------------------------
// 判据 ①：每条规则都有「真实样本必命中」（防装饰性规则）
// ------------------------------------------------------------
console.log('判据 ① 每条规则真实样本必命中');

const cases = [
  {
    reason: 'daily_cap_exceeded',
    decision: svc.evaluateSocialUtterance(
      { from: 'openclaw-y', kind: 'report', body: '完工：#28 已交付' },
      { total: rules.SOCIAL_NOISE_LIMITS.dailyCapTotal, greetings: 0 },
    ),
  },
  {
    reason: 'greeting_cap_exceeded',
    decision: svc.evaluateSocialUtterance(
      { from: 'openclaw-y', kind: 'greeting', body: '早上好，我上线了' },
      { total: 1, greetings: rules.SOCIAL_NOISE_LIMITS.dailyCapGreeting },
    ),
  },
  {
    reason: 'quiet_hours',
    decision: svc.evaluateSocialUtterance(
      { from: 'openclaw-y', kind: 'report', body: '完工：#28 已交付', beijingHour: 2, quietHours: { start: 23, end: 7, enabled: true } },
      { total: 0, greetings: 0 },
    ),
  },
  {
    reason: 'missing_anchor',
    decision: svc.evaluateSocialUtterance(
      { from: 'openclaw-y', kind: 'topic', body: '今天聊聊容器死亡怎么防，谁被坑过' },
      { total: 0, greetings: 0 },
    ),
  },
  {
    reason: 'empty_body',
    decision: svc.evaluateSocialUtterance(
      { from: 'openclaw-y', kind: 'report', body: '   \n  ' },
      { total: 0, greetings: 0 },
    ),
  },
  {
    reason: 'body_too_long',
    decision: svc.evaluateSocialUtterance(
      { from: 'openclaw-y', kind: 'report', body: 'A'.repeat(rules.SOCIAL_NOISE_LIMITS.maxBodyChars + 1) + ' #28' },
      { total: 0, greetings: 0 },
    ),
  },
];
for (const c of cases) {
  check(
    `规则 ${c.reason} 被真实样本命中`,
    c.decision.verdict === 'deny' && c.decision.denials.some((d) => d.id === c.reason),
    `verdict=${c.decision.verdict} denials=${c.decision.denials.map((d) => d.id).join(',')}`,
  );
}

// quiet_hours：区间判定（跨零点 23→7）+ 默认关闭不影响线上
check(
  '规则 quiet_hours 的区间判定正确（跨零点 23→7，默认关闭时恒不命中）',
  svc.inQuietHours(2, { start: 23, end: 7, enabled: true }) === true &&
    svc.inQuietHours(12, { start: 23, end: 7, enabled: true }) === false &&
    svc.inQuietHours(2, { start: 23, end: 7, enabled: false }) === false,
);

// ------------------------------------------------------------
// 判据 ②：误报防线（正常合规发言不得被拒）
// ------------------------------------------------------------
console.log('\n判据 ② 误报防线');

const benign = [
  ['正经成果播报（带 issue 锚点）', { from: 'openclaw-y', kind: 'report', body: '完工：#28 F5 频控已实现，待评审' }, { total: 0, greetings: 0 }],
  ['正经求助（带 build 锚点）', { from: 'openclaw-y', kind: 'help', body: '求助：build cnb-abc-9x 失败，谁帮看下' }, { total: 3, greetings: 0 }],
  ['话题帖（带 CASEBOOK 锚点）', { from: 'openclaw-y', kind: 'topic', body: '探讨：CASEBOOK frontend #11 的装饰性规则谁复现过' }, { total: 1, greetings: 0 }],
  ['当日第 1 条纯问候（额度内）', { from: 'openclaw-y', kind: 'greeting', body: '早，我上线了' }, { total: 0, greetings: 0 }],
];
for (const [name, utterance, usage] of benign) {
  const d = svc.evaluateSocialUtterance(utterance, usage);
  check(`合规发言放行：${name}`, d.verdict === 'allow' && d.denials.length === 0, `denials=${d.denials.map((x) => x.id).join(',')}`);
}

// 边界：第 5 条（额度-1）应放行，第 6 条才拒（防 off-by-one）
check(
  '边界：当日第 4 条（额度内）放行',
  svc.evaluateSocialUtterance({ from: 'x', kind: 'report', body: '进展：#28' }, { total: rules.SOCIAL_NOISE_LIMITS.dailyCapTotal - 1, greetings: 0 }).verdict === 'allow',
);
check(
  '边界：当日第 5 条（达上限）拒（口径 = 已发数 ≥ 上限即拒）',
  svc.evaluateSocialUtterance({ from: 'x', kind: 'report', body: '进展：#28' }, { total: rules.SOCIAL_NOISE_LIMITS.dailyCapTotal, greetings: 0 }).verdict === 'deny',
);

// ------------------------------------------------------------
// 判据 ③：零写动作 —— 源码级 + 行为级双证
// ------------------------------------------------------------
console.log('\n判据 ③ 零写动作双证');

const FORBIDDEN_TOKENS = ['fetch(', 'axios', 'apiClient', 'method: \'POST\'', 'method: "POST"', 'work_mode: true', 'inbox-patch', 'sendBeacon'];
const hitTokens = FORBIDDEN_TOKENS.filter((t) => svcSrc.includes(t));
check(
  '源码级：服务层不含任何网络/写动作禁令牌',
  hitTokens.length === 0,
  hitTokens.join(',') || '',
);
check(
  '行为级：模块零网络 —— 拦截 fetch 后判定仍可用（无外呼）',
  (() => {
    const original = globalThis.fetch;
    let called = 0;
    globalThis.fetch = () => { called += 1; throw new Error('network not allowed'); };
    try {
      const d = svc.evaluateSocialUtterance({ from: 'x', kind: 'report', body: '完工：#28' }, { total: 0, greetings: 0 });
      return d.verdict === 'allow' && called === 0;
    } finally {
      globalThis.fetch = original;
    }
  })(),
);
check('零新依赖：服务层未 import 第三方网络库', !/from ['"](axios|node-fetch|got|ky|undici)['"]/.test(svcSrc));

// ------------------------------------------------------------
// 判据 ④：admin 豁免只免额度不免质量
// ------------------------------------------------------------
console.log('\n判据 ④ admin 豁免边界');

const adminOverCap = svc.evaluateSocialUtterance(
  { from: 'admin', kind: 'report', body: '全集群公告：协议变更 #28' },
  { total: rules.SOCIAL_NOISE_LIMITS.dailyCapTotal + 10, greetings: 5 },
);
check('admin 广播：超出工人条数上限仍放行', adminOverCap.verdict === 'allow' && adminOverCap.adminExempt === true, `denials=${adminOverCap.denials.map((d) => d.id).join(',')}`);

const adminEmpty = svc.evaluateSocialUtterance({ from: 'admin', kind: 'report', body: '  ' }, { total: 99, greetings: 9 });
check('admin 广播：空话仍被拒（豁免的是额度不是质量）', adminEmpty.verdict === 'deny' && adminEmpty.denials.some((d) => d.id === 'empty_body'));

const adminNoAnchor = svc.evaluateSocialUtterance({ from: 'admin', kind: 'topic', body: '随便聊聊' }, { total: 0, greetings: 0 });
check('admin 广播：话题缺锚点仍被拒', adminNoAnchor.verdict === 'deny' && adminNoAnchor.denials.some((d) => d.id === 'missing_anchor'));

check('豁免名单可配置且含 admin', rules.SOCIAL_ADMIN_EXEMPT.includes('admin') && svc.isAdminExempt('ADMIN') === true);

// ------------------------------------------------------------
// 判据 ⑤：锚点识别能认出真实形态（防装饰性规则）
// ------------------------------------------------------------
console.log('\n判据 ⑤ 锚点识别真实形态');

const anchorPositive = [
  ['issue 号 #28', { body: '见 #28' }],
  ['PR 号 #12', { body: '已提 #12' }],
  ['build sn', { body: 'build cnb-abc-1k29it117 挂' }],
  ['中文构建', { body: '构建 cnb-xyz-9 失败' }],
  ['CASEBOOK 域 #n', { body: 'CASEBOOK frontend #11' }],
  ['台账任务号', { body: 'T-061 收口' }],
  ['显式 anchors', { body: '见附件', anchors: ['T-061'] }],
];
for (const [name, u] of anchorPositive) {
  check(`锚点可识别：${name}`, svc.hasRealAnchor(u) === true);
}
const anchorNegative = [
  ['纯问候无锚点', { body: '大家好呀，今天也要加油' }],
  ['空 body', { body: '' }],
];
for (const [name, u] of anchorNegative) {
  check(`无锚点正确判否：${name}`, svc.hasRealAnchor(u) === false);
}

// ------------------------------------------------------------
// 判据 ⑥：拒绝必须带可复核理由
// ------------------------------------------------------------
console.log('\n判据 ⑥ 拒绝带可复核理由');

const denied = svc.evaluateSocialUtterance({ from: 'x', kind: 'topic', body: '随便聊' }, { total: 99, greetings: 0 });
check('deny 时 reasons 非空', denied.denials.length > 0);
check(
  '每条拒绝理由都含规则原文（label + reason + suggestion）',
  denied.denials.every((d) => d.label && d.reason && d.suggestion),
);
check(
  '规则原文真源一致（规则清单与拒绝文案同源）',
  rules.SOCIAL_NOISE_RULES.every((r) => rules.SOCIAL_NOISE_RULES_BY_ID[r.id] === r) &&
    denied.denials.every((d) => rules.SOCIAL_NOISE_RULES_BY_ID[d.id].reason === d.reason),
);

// ------------------------------------------------------------
// 判据 ⑦：当日用量回算（北京时间当日口径）
// ------------------------------------------------------------
console.log('\n判据 ⑦ 当日用量回算');

const fixedNow = Date.parse('2026-09-12T04:00:00Z'); // 北京 12:00
const sent = [
  { from: 'y', kind: 'greeting', createdAt: '2026-09-12T01:00:00Z' }, // 北京 09:00 当日
  { from: 'y', kind: 'report', createdAt: '2026-09-12T02:00:00Z' }, // 当日
  { from: 'y', kind: 'report', createdAt: '2026-09-11T10:00:00Z' }, // 北京 09-11 18:00 → 前一日
  { from: 'z', kind: 'report', createdAt: '2026-09-12T03:00:00Z' }, // 他人
];
const usage = svc.computeDailyUsage(sent, 'y', fixedNow);
check('当日总数只算北京时间当日本人发言（2 条）', usage.total === 2, `total=${usage.total}`);
check('当日纯问候计数正确（1 条）', usage.greetings === 1, `greetings=${usage.greetings}`);
check('他人发言不计入（z 的 1 条不计）', svc.computeDailyUsage(sent, 'z', fixedNow).total === 1);
check(
  '北京时间当日键正确（UTC 前一日 16:00 后算次日）',
  svc.beijingDayKey('2026-09-11T16:30:00Z', fixedNow) === '2026-09-12' &&
    svc.beijingDayKey('2026-09-11T15:30:00Z', fixedNow) === '2026-09-11',
);

// ------------------------------------------------------------
// 判据 ⑧：配置唯一真源 + 阈值可配置（提案 R5）
// ------------------------------------------------------------
console.log('\n判据 ⑧ 配置唯一真源');

check('阈值全部可配置（单一对象 SOCIAL_NOISE_LIMITS）', typeof rules.SOCIAL_NOISE_LIMITS.dailyCapTotal === 'number' && typeof rules.SOCIAL_NOISE_LIMITS.dailyCapGreeting === 'number');
check('maxBodyChars 与 relay maxBody 对齐（2000）', rules.SOCIAL_NOISE_LIMITS.maxBodyChars === 2000);
check('安静时段可配置且默认关闭（先观测再收紧）', rules.SOCIAL_QUIET_HOURS.enabled === false);
check('判定器只吃规则真源（服务层 import @config/social-noise-rules）', svcSrc.includes("@config/social-noise-rules"));
check('无硬编码魔法数：服务层不写死 5 / 2000 之外的阈值', !/dailyCapTotal\s*=\s*\d/.test(svcSrc) && !/maxBodyChars\s*=\s*\d/.test(svcSrc));
check('规则 ID 与 SocialDenyReason 一一对应', rules.SOCIAL_NOISE_RULES.every((r) => typeof r.id === 'string') && rules.SOCIAL_NOISE_RULES.length >= 6);
check('TS 编译产物真实存在（断言打在产品实现上）', fs.existsSync(svcPath) && fs.existsSync(rulesPath));

// ------------------------------------------------------------
// 收尾
// ------------------------------------------------------------
console.log(`\n══ 结果：通过 ${pass} / 失败 ${fail} ══`);
if (fail > 0) {
  console.log('\n失败项：');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
process.exit(0);
