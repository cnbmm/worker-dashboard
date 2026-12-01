#!/usr/bin/env node
// ============================================================
// 自动合并 PR 闸门 · 纯逻辑冒烟（node 直跑，零依赖、零网络）
// ------------------------------------------------------------
// 为什么要有它：闸门判据是「能不能把 Agent 产出写进主干」的唯一防线，
// 属于不可用肉眼验证的逻辑，必须有可复跑的机械判据（Issue #9 验收项）。
//
// 运行：node scripts/tests/auto-merge-gate.smoke.mjs
// 退出码：0 = 全部用例通过；1 = 有失败（终端逐条打印 FAIL）
//
// 覆盖范围（每条用例对应一个已踩/可预见的坑）：
//   1. 四闸门全过 → auto-merge
//   2. 缺评审（写的人不审自己）→ blocked
//   3. 作者自审不算独立评审 → blocked
//   4. 评审只评论、无「准」结论 → blocked
//   5. 有「准」但有「驳」→ blocked（从严）
//   6. CI pending / failure / 无检查 → blocked
//   7. 状态检查或评审拉取失败（null）→ blocked（缺数据不乐观放行）
//   8. 分支冲突 → blocked
//   9. 白名单外分支 → excluded；白名单为空 → fail-closed
//  10. 已合并 PR 不重复处理
//  11. 总开关关闭时决策仍算「可合并」，但 autoMerge=false（不执行）
//  12. 关闭 CI 门禁后仍要求至少存在状态检查
// ============================================================

import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

// —— 载入被测纯逻辑模块 ——
// 做法：把 src/services/auto-merge.ts 复制为临时 .mts，用 node 内置
// type-stripping（--experimental-strip-types，Node 22.6+）直接跑 TS 类型注解，
// 零构建依赖、零新依赖（守「零新依赖」红线），也避免手写正则剥类型的脆弱实现。
const srcTs = path.join(repoRoot, 'src/services/auto-merge.ts');
const tmpMts = path.join(os.tmpdir(), `auto-merge-under-test-${process.pid}.mts`);
// 源文件 import 的是前端别名 @stores/*，冒烟里替换为本地桩（本模块纯逻辑段不依赖它）
writeFileSync(
  tmpMts,
  readFileSync(srcTs, 'utf8').replace(
    /import \{[^}]*\} from '@stores\/settings-store';/,
    "const getStoredCnbToken = () => '';\nconst getStoredCnBRepo = () => '';",
  ),
  'utf8',
);
const mod = await import(pathToFileURL(tmpMts).href);

// —— 测试基架 ——
let passed = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    passed += 1;
    console.log(`PASS  ${name}`);
  } else {
    failures.push(`${name}${detail ? ` —— ${detail}` : ''}`);
    console.log(`FAIL  ${name}${detail ? ` —— ${detail}` : ''}`);
  }
}

// —— 构造快照的小工具 ——
const baseCfg = { ...mod.DEFAULT_MERGE_CONFIG, enabled: true };

function pull(over = {}) {
  return {
    number: 100,
    title: 'feat(x): 示例',
    state: 'open',
    author: { username: 'CodeBuddy' },
    head: { ref: 'auto/demo' },
    base: { ref: 'main' },
    mergeable_state: 'mergeable',
    ...over,
  };
}
const checksOk = [{ state: 'success', context: 'cnb/pull_request/pipeline-1' }];
const reviewOk = [{ author: { username: '刑部' }, conclusion: 'approved', body: '【判词】过' }];

const decide = (snapshot, cfg = baseCfg) => mod.decidePull(snapshot, cfg);
const gateOf = (d, key) => d.gates.find((g) => g.key === key);

// 1. 全过 → auto-merge
{
  const d = decide({ pull: pull(), statuses: checksOk, reviews: reviewOk });
  check('四闸门全过 → auto-merge', d.kind === 'auto-merge' && d.autoMerge === true, d.summary);
}

// 2. 缺评审
{
  const d = decide({ pull: pull(), statuses: checksOk, reviews: [] });
  check('无评审记录 → blocked', d.kind === 'blocked' && !gateOf(d, 'approval').pass);
}

// 3. 作者自审不算
{
  const d = decide({
    pull: pull(),
    statuses: checksOk,
    reviews: [{ author: { username: 'CodeBuddy' }, conclusion: 'approved', body: '自审通过' }],
  });
  check('作者自审不算独立评审 → blocked', !gateOf(d, 'approval').pass, gateOf(d, 'approval').reason);
}

// 4. 只评论无「准」
{
  const d = decide({
    pull: pull(),
    statuses: checksOk,
    reviews: [{ author: { username: '门下省' }, body: '看过了，格式还行' }],
  });
  check('评审只评论、无准结论 → blocked', !gateOf(d, 'approval').pass, gateOf(d, 'approval').reason);
}

// 5. 准 + 驳 并存 → 从严拦
{
  const d = decide({
    pull: pull(),
    statuses: checksOk,
    reviews: [
      { author: { username: '刑部' }, conclusion: 'approved', body: '【判词】过' },
      { author: { username: '门下省' }, body: '【封驳】验收清单条目与证据不对应，改动越出白名单' },
    ],
  });
  check('准与驳并存 → 从严拦', !gateOf(d, 'approval').pass, gateOf(d, 'approval').reason);
}

// 6. CI 未通过 / 无检查
{
  const pending = decide({ pull: pull(), statuses: [{ state: 'pending', context: 'pipeline-2' }], reviews: reviewOk });
  const failed = decide({ pull: pull(), statuses: [{ state: 'failure', context: 'pipeline-2' }], reviews: reviewOk });
  const none = decide({ pull: pull(), statuses: [], reviews: reviewOk });
  check('CI pending → blocked', !gateOf(pending, 'checks').pass, gateOf(pending, 'checks').reason);
  check('CI failure → blocked', !gateOf(failed, 'checks').pass, gateOf(failed, 'checks').reason);
  check('无任何状态检查 → blocked', !gateOf(none, 'checks').pass, gateOf(none, 'checks').reason);
}

// 7. 缺数据（null）不乐观放行
{
  const noChecks = decide({ pull: pull(), statuses: null, reviews: reviewOk });
  const noReviews = decide({ pull: pull(), statuses: checksOk, reviews: null });
  check('状态检查拉取失败 → blocked', !gateOf(noChecks, 'checks').pass, gateOf(noChecks, 'checks').reason);
  check('评审拉取失败 → blocked', !gateOf(noReviews, 'approval').pass, gateOf(noReviews, 'approval').reason);
}

// 8. 冲突
{
  const d = decide({ pull: pull({ mergeable_state: 'conflict' }), statuses: checksOk, reviews: reviewOk });
  check('分支冲突 → blocked', !gateOf(d, 'mergeable').pass, gateOf(d, 'mergeable').reason);
}

// 9. 白名单
{
  const outside = decide({
    pull: pull({ head: { ref: 'feat/manual-branch' } }),
    statuses: checksOk,
    reviews: reviewOk,
  });
  const empty = decide(
    { pull: pull(), statuses: checksOk, reviews: reviewOk },
    { ...baseCfg, branchPrefixes: [] },
  );
  const baseOutside = decide({
    pull: pull({ base: { ref: 'release/1.0' } }),
    statuses: checksOk,
    reviews: reviewOk,
  });
  check('白名单外 head 分支 → excluded', outside.kind === 'excluded' && !gateOf(outside, 'whitelist').pass);
  check('白名单为空 → fail-closed（禁止一切自动合并）', !gateOf(empty, 'whitelist').pass, gateOf(empty, 'whitelist').reason);
  check('目标分支不在白名单 → excluded', baseOutside.kind === 'excluded' && !gateOf(baseOutside, 'whitelist').pass);
}

// 10. 已合并不重复处理
{
  const d = decide({ pull: pull({ is_merged: true }), statuses: checksOk, reviews: reviewOk });
  check('已合并 PR → blocked（不重复执行）', d.kind === 'blocked' && !gateOf(d, 'mergeable').pass);
}

// 11. 总开关关闭：算得出「可合并」，但不执行
{
  const d = decide({ pull: pull(), statuses: checksOk, reviews: reviewOk }, { ...baseCfg, enabled: false });
  check('总开关关闭 → kind=auto-merge 但 autoMerge=false（不执行）', d.kind === 'auto-merge' && d.autoMerge === false);
}

// 12. 关闭 CI 门禁后仍要求至少存在状态检查
{
  const d = decide(
    { pull: pull(), statuses: [], reviews: reviewOk },
    { ...baseCfg, requireChecks: false },
  );
  check('关闭 CI 门禁后无检查 → blocked', !gateOf(d, 'checks').pass, gateOf(d, 'checks').reason);
}

// 13. 批量汇总
{
  const all = mod.decideAll(
    [
      { pull: pull({ number: 1 }), statuses: checksOk, reviews: reviewOk },
      { pull: pull({ number: 2 }), statuses: null, reviews: reviewOk },
      { pull: pull({ number: 3, head: { ref: 'feat/x' } }), statuses: checksOk, reviews: reviewOk },
    ],
    baseCfg,
  );
  const s = mod.summarize(all);
  check('批量决策与汇总计数自洽', all.length === 3 && s.total === 3 && s.autoMergeable === 1 && s.blocked === 2, JSON.stringify(s));
}

// 14. 前缀解析（面板输入 → 白名单）
{
  const parsed = mod.DEFAULT_BRANCH_PREFIXES;
  check('默认白名单前缀为 auto/', Array.isArray(parsed) && parsed.includes('auto/'));
}

// 清理临时产物（用完即删，不留痕）
try {
  rmSync(tmpMts, { force: true });
} catch {
  /* 清理失败不影响结论 */
}

console.log('');
if (failures.length === 0) {
  console.log(`==== 自动合并闸门冒烟：全部通过（${passed}/${passed}）====`);
  process.exit(0);
} else {
  console.log(`==== 自动合并闸门冒烟：不通过（${passed} 通过 / ${failures.length} 失败）====`);
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
