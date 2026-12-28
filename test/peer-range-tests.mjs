#!/usr/bin/env node
/**
 * 兼容声明契约测试 —— 防止“改了版本范围但没测/没同步”的静默回归。
 *
 * 背景：DSH 0.2.x 的启动期预检会读 `@deepseek-ai/dsh` 的 peer 范围；
 * 不匹配时整行 `disabled`（0.1.x 只告警）。`engines.dsh` 是给人/npm 看的，
 * 内核**不看**它 —— 两处必须同时改。
 *
 * 跑：node test/peer-range-tests.mjs
 * 有 semver 时额外做语义检查；没有就 SKIP（发版自检可设 DSH_REQUIRE_SEMVER=1 让 SKIP 变红）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require_ = createRequire(import.meta.url);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const client = fs.readFileSync(path.join(root, 'client', 'client.js'), 'utf8');

let pass = 0;
let fail = 0;
function check(name, cond, detail = '') {
  if (cond) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const peerRange = pkg.peerDependencies?.['@deepseek-ai/dsh'];
const enginesRange = pkg.engines?.dsh;

check('声明了 @deepseek-ai/dsh 的 peer', typeof peerRange === 'string' && peerRange.length > 0);
check('engines.dsh 存在（给人/npm 看）', typeof enginesRange === 'string' && enginesRange.length > 0);
check('engines.dsh 与 peer 范围一致', peerRange === enginesRange, `peer=${peerRange} engines=${enginesRange}`);
check('承诺线从 0.2.3 起（该版起 DSH 路由默认要准入）', String(peerRange).includes('>=0.2.3'), String(peerRange));
check('只抬下限、不带预发布子句', peerRange === '>=0.2.3', String(peerRange));
check('开放上界：不写上界（内核抬 minor 时不必跟着改）', !String(peerRange).includes('<'), String(peerRange));
check('没有把未验证的 0.1.7 写进承诺', !String(peerRange).includes('0.1.'), String(peerRange));
check('@deepseek-ai/dsh 标为 optional peer（不进安装依赖）', pkg.peerDependenciesMeta?.['@deepseek-ai/dsh']?.optional === true);

check('客户端模块 id 与包名一致', client.includes(`id: '${pkg.name}'`), `pkg=${pkg.name}`);
check('页签显示名是「产品进度」', client.includes("title: '产品进度'"));
check('测试脚本包含 peer-range-tests', String(pkg.scripts?.test).includes('peer-range-tests.mjs'));

const semver = await (async () => {
  const dir = process.env.DSH_SEMVER_DIR;
  if (dir) {
    for (const candidate of [path.join(dir, 'semver'), path.join(dir, 'node_modules', 'semver'), dir]) {
      try {
        return require_(candidate);
      } catch {
        /* 继续试下一个候选 */
      }
    }
  }
  try {
    return (await import('semver')).default;
  } catch {
    return null;
  }
})();

if (!semver) {
  if (process.env.DSH_REQUIRE_SEMVER) {
    check('DSH_REQUIRE_SEMVER=1 时必须能 import semver', false, '没找到 semver');
  } else {
    console.log('\nSKIP 语义检查：没找到 semver（设 DSH_REQUIRE_SEMVER=1 可让 SKIP 变红）');
  }
} else {
  const okHosts = ['0.2.3', '0.2.4', '0.3.0-rc.1', '0.3.0-rc.4', '0.4.0-rc.1', '0.4.0'];
  const badHosts = ['0.1.7-rc.2', '0.2.0-rc.2', '0.2.2-rc.5', '0.2.3-alpha.2'];
  for (const host of okHosts) {
    check(`覆盖 ${host}`, semver.satisfies(host, peerRange, { includePrerelease: true }), `${peerRange} !~ ${host}`);
  }
  for (const host of badHosts) {
    check(`不误收 ${host}`, !semver.satisfies(host, peerRange, { includePrerelease: true }), `${peerRange} 误收 ${host}`);
  }
}

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
