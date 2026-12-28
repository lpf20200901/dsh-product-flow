/**
 * dsh-product-flow 宿主侧聚合逻辑的测试（零依赖、不碰网络、不碰 DSH）。
 *
 * 覆盖的是"面板上会看见什么"这件事本身：发现项目、读流程状态、读指标曲线、
 * 以及那条只读路由的四个出口（403 / 405 / 400 / 200）与"意外不外泄"的兜底。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  buildProductState,
  buildVersions,
  createDocRoute,
  createStateRoute,
  discoverProjects,
  readFlow,
  readMetrics,
  snapshotToPoint,
  stageLabel,
  summarizeProject,
} from '../src/panel.mjs';

let passed = 0;
let failed = 0;
function ok(label, condition) {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.error('  ✗ ' + label);
  }
}
function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  ok(label + ' → ' + a, a === b);
}

/* ------------------------------------------------------------ 夹具 */

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-product-flow-test-'));
const metricsRoot = path.join(sandbox, 'metrics');
const memory = path.join(sandbox, 'dsh-memory-delta');
const broken = path.join(sandbox, 'broken-project');
const ignored = path.join(sandbox, 'node_modules', 'some-dep');

fs.mkdirSync(path.join(memory, 'docs', 'product', 'releases', 'v1.3.4'), { recursive: true });
fs.mkdirSync(path.join(broken, 'docs', 'product'), { recursive: true });
fs.mkdirSync(path.join(ignored, 'docs', 'product'), { recursive: true });
fs.mkdirSync(path.join(metricsRoot, 'dsh-memory-delta'), { recursive: true });

fs.writeFileSync(
  path.join(memory, 'docs', 'product', 'flow.json'),
  JSON.stringify({
    schema: 'product-flow/v0',
    project: 'dsh-memory-delta',
    current: null,
    stage: 'idle',
    gates: { propose: { passed: false, missing: ['用户明确：当前未启动任何新版本', '样例不是待执行计划'] } },
    updatedAt: '2026-10-15',
  }),
);
fs.writeFileSync(path.join(memory, 'docs', 'product', 'vision.md'), '# 立项\n');
fs.writeFileSync(path.join(memory, 'docs', 'product', 'backlog.md'), '# 需求池\n');
fs.writeFileSync(path.join(memory, 'docs', 'product', 'releases', 'v1.3.4', '05-复盘.md'), '# 复盘\n');
// ⚠️ 故意写坏：面板必须显示"这个项目的 flow.json 坏了"，而不是整块面板报错
fs.writeFileSync(path.join(broken, 'docs', 'product', 'flow.json'), '{ this is not json');
// 干扰项：node_modules 里的同名结构绝不能被当成项目
fs.writeFileSync(path.join(ignored, 'docs', 'product', 'flow.json'), '{}');

const snapshot1 = {
  ts: '2026-10-14T07:00:00.000Z',
  date: '2026-10-14',
  github: { stars: 0, forks: 0, watchers: 0, openIssues: 0 },
  releases: {
    'v1.0.0': { downloads: 100, size: 1, published: '2026-09-18T05:26:37Z' },
    'v1.1.0': { downloads: 900, size: 1, published: '2026-09-20T07:59:09Z' },
  },
  gitee: { stars: 0, forks: 0, watches: 1, openIssues: 4 },
  giteeReleases: { 'v1.0.0': 0, 'v1.1.0': 3 },
  npm: { version: '1.3.4', lastDay: 3, lastWeek: 8, lastMonth: 20 },
};
const snapshot2 = {
  ts: '2026-10-15T07:00:00.000Z',
  date: '2026-10-15',
  github: { stars: 1, forks: 0, watchers: 0, openIssues: 2 },
  releases: {
    'v1.0.0': { downloads: 170, size: 1, published: '2026-09-18T05:26:37Z' },
    'v1.1.0': { downloads: 1525, size: 1, published: '2026-09-20T07:59:09Z' },
    'v1.3.4': { downloads: 7, size: 190528, published: '2026-10-15T03:03:47Z' },
  },
  gitee: { stars: 1, forks: 2, watches: 3, openIssues: 5 },
  giteeReleases: { 'v1.1.0': 0 },
  npm: { version: '1.3.4', lastDay: 5, lastWeek: 12, lastMonth: 30 },
  errors: ['market.pin: fetch failed'],
};
// 同一天采了两次（09:00 定时 + 手动「立即采集」）—— 只认当天最后一条，别让环比变成 0
fs.writeFileSync(
  path.join(metricsRoot, 'dsh-memory-delta', 'history.jsonl'),
  [JSON.stringify(snapshot1), 'not-a-json-line', JSON.stringify(snapshot2), JSON.stringify(snapshot2), ''].join('\n'),
);

/* git 兜底夹具：项目自己的 `.git` 里有 v0.1.0，但 metrics 下**没有** dev-progress.json。
 * 市场用户装了这个插件、没有本机的 dev-progress.mjs，正是这个形态。 */
const taggedSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-product-flow-tagged-'));
const taggedRoot = path.join(taggedSandbox, 'tagged-only');
const taggedMetrics = path.join(taggedSandbox, 'tagged-metrics');
fs.mkdirSync(path.join(taggedRoot, 'docs', 'product', 'releases', 'v0.1.0'), { recursive: true });
fs.mkdirSync(path.join(taggedMetrics, 'tagged-only'), { recursive: true });
fs.writeFileSync(
  path.join(taggedRoot, 'docs', 'product', 'flow.json'),
  JSON.stringify({
    schema: 'product-flow/v0',
    project: 'tagged-only',
    current: 'v0.1.0',
    stage: 'release',
    gates: {},
    updatedAt: '2026-12-06',
  }),
);
fs.writeFileSync(path.join(taggedRoot, 'docs', 'product', 'releases', 'v0.1.0', '01-变更说明.md'), '# 变更\n');
const tagSha = 'cc'.repeat(20);
const tagBody = [
  `object ${'aa'.repeat(20)}`,
  'type commit',
  'tag v0.1.0',
  'tagger Li <li@example.com> 1764979200 +0800',
  '',
  'release v0.1.0',
  '',
].join('\n');
fs.mkdirSync(path.join(taggedRoot, '.git', 'objects', tagSha.slice(0, 2)), { recursive: true });
fs.writeFileSync(
  path.join(taggedRoot, '.git', 'objects', tagSha.slice(0, 2), tagSha.slice(2)),
  zlib.deflateSync(Buffer.from(`tag ${Buffer.byteLength(tagBody)}\0${tagBody}`, 'utf8')),
);
fs.mkdirSync(path.join(taggedRoot, '.git', 'refs', 'tags'), { recursive: true });
fs.writeFileSync(path.join(taggedRoot, '.git', 'refs', 'tags', 'v0.1.0'), tagSha + '\n');

/* ------------------------------------------------------------ 断言 */

eq('阶段 id → 人话', stageLabel('build'), '开发中');
eq('未知阶段 → 未知', stageLabel('whatever'), '未知');

const discovered = discoverProjects(sandbox).map((p) => p.slug);
eq('发现项目（跳过 node_modules、按名排序）', discovered, ['broken-project', 'dsh-memory-delta']);

const flowOk = readFlow(memory);
ok('好 flow.json 能读', flowOk.ok === true);
eq('坏 flow.json 不抛、只报错', readFlow(broken).ok, false);
ok('坏 flow.json 的错误可读', /解析失败/.test(readFlow(broken).error));

const point = snapshotToPoint(snapshot2);
eq('累计取包 = GitHub + Gitee', point.downloadsTotal, 170 + 1525 + 7);
eq('最新版按 published 时间取', point.latestVersion, 'v1.3.4');
eq('最新版取包数', point.downloadsLatest, 7);
eq('star / issue 透传', [point.stars, point.issues], [1, 2]);
eq('npm 日/周/月下载透传', [point.npmLastDay, point.npmLastWeek, point.npmLastMonth], [5, 12, 30]);
eq('分版本按发布时间倒序', point.downloadsByVersion.map((v) => v.version), ['v1.3.4', 'v1.1.0', 'v1.0.0']);
eq('分版本下载数', point.downloadsByVersion[1].downloads, 1525);
eq('Gitee 统计透传', [point.gitee.stars, point.gitee.forks, point.gitee.watches, point.gitee.openIssues], [1, 2, 3, 5]);
eq('采集错误透传', point.errors, ['market.pin: fetch failed']);

const metrics = readMetrics(metricsRoot, 'dsh-memory-delta');
ok('指标可用', metrics.available === true);
eq('坏行只丢那一行', metrics.points, 2);
eq('曲线按日期升序', metrics.series.map((p) => p.date), ['2026-10-14', '2026-10-15']);
eq('最近一次快照的值', metrics.latest.downloadsTotal, 170 + 1525 + 7);
eq('上一条快照', metrics.previous.date, '2026-10-14');
eq('累计取包环比', metrics.delta.downloadsTotal, 699);
eq('npm 周下载环比', metrics.delta.npmLastWeek, 4);
eq('同版本分项环比', metrics.latest.downloadsByVersion.find((v) => v.version === 'v1.1.0').delta, 625);
const missingMetrics = readMetrics(metricsRoot, 'nope');
eq('没有采集记录 → available=false', missingMetrics.available, false);
ok('没有采集记录时给的是人话原因', /采集记录/.test(missingMetrics.reason));
ok('缺数据时指向可执行的两条路（装 insight / 自备快照）', /insight/.test(missingMetrics.reason) && /history\.jsonl/.test(missingMetrics.reason));
ok('缺数据时不再指向已退役的工作区脚本', !/product-metrics/.test(missingMetrics.reason));

const summary = summarizeProject({ slug: 'dsh-memory-delta', root: memory, metricsRoot });
eq('摘要里的阶段（原样 + 人话）', [summary.stage, summary.stageLabel], ['idle', '未启动']);
eq('未通过的闸门', summary.openGates.map((g) => g.stage), ['propose']);
eq('闸门缺项原样带出', summary.openGates[0].missing.length, 2);
eq('文档齐备度', [summary.docs.vision, summary.docs.backlog, summary.docs.decisions], [true, true, false]);
eq('版本目录 + 只数 .md', summary.docs.releases, [{ version: 'v1.3.4', files: ['05-复盘.md'] }]);

const brokenSummary = summarizeProject({ slug: 'broken-project', root: broken, metricsRoot });
eq('坏项目仍然出现在列表里', brokenSummary.flowOk, false);
eq('坏项目的阶段退回 unknown', brokenSummary.stage, 'unknown');

/* 没有 dev-progress.json，但项目自己的 .git 里有 tag → 面板说"已发布"，而不是"计划中" */
const tagged = summarizeProject({ slug: 'tagged-only', root: taggedRoot, metricsRoot: taggedMetrics });
eq('git 兜底：版本行只有一条且为 released', tagged.versions.map((v) => [v.version, v.state]), [['0.1.0', 'released']]);
eq('git 兜底：发布日取 annotated tag 的 tagger 日期', tagged.versions[0].publishedAt, '2025-12-06');
eq('git 兜底：gitTags 暴露出来（可用）', tagged.gitTags.available, true);
eq('git 兜底：tag 列表', tagged.gitTags.tags, ['v0.1.0']);
ok('git 兜底：devProgress 的提示改成按 .git 显示', /\.git tag/.test(tagged.devProgress.reason));

const state = buildProductState({ root: sandbox });
eq('聚合：项目数', state.projectCount, 2);
eq('聚合：metricsRoot 默认 = <root>/metrics', state.metricsRoot, path.join(sandbox, 'metrics'));
eq('聚合：ok 标记', state.ok, true);
const filtered = buildProductState({ root: sandbox, slugs: ['dsh-memory-delta'] });
eq('聚合：可按 slug 过滤', filtered.projects.map((p) => p.slug), ['dsh-memory-delta']);
eq('聚合：目录不存在 → 空列表而不是抛', buildProductState({ root: path.join(sandbox, 'nope') }).projectCount, 0);

/* ------------------------------------------------------------ 路由出口 */

function fakeReq({ method = 'POST', body = '', remoteAddress = '127.0.0.1' } = {}) {
  const chunks = body ? [Buffer.from(body, 'utf8')] : [];
  return {
    method,
    socket: { remoteAddress },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk;
    },
  };
}
function fakeRes() {
  const res = { status: null, headers: null, text: null };
  res.writeHead = (status, headers) => {
    res.status = status;
    res.headers = headers;
  };
  res.end = (text) => {
    res.text = text;
  };
  return res;
}
async function callRoute(route, options) {
  const res = fakeRes();
  await route.handler(fakeReq(options), res);
  let json = null;
  try {
    json = JSON.parse(res.text);
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

const route = createStateRoute((input) => buildProductState({ root: input.workspace || sandbox }));
eq('路由路径', route.path, '/dsh-product-flow/state');
ok('路由是 exact 匹配', route.kind === 'exact');
eq('state 路由声明了宿主路由准入 auth: required', route.auth, 'required');

const docRoute = createDocRoute(() => ({ ok: true }));
ok('doc 路由也是 exact 匹配', docRoute.kind === 'exact');
eq('doc 路由声明了宿主路由准入 auth: required', docRoute.auth, 'required');

const forbidden = await callRoute(route, { remoteAddress: '10.0.0.8' });
eq('非本机来源 → 403', forbidden.status, 403);
const wrongMethod = await callRoute(route, { method: 'GET' });
eq('非 POST → 405', wrongMethod.status, 405);
const badBody = await callRoute(route, { body: '{oops' });
eq('body 不是 JSON → 400', badBody.status, 400);
const emptyBody = await callRoute(route, { body: '' });
eq('空 body 当作 {}（用进程 cwd）→ 200', emptyBody.status, 200);
const withWorkspace = await callRoute(route, { body: JSON.stringify({ workspace: sandbox }) });
eq('带 workspace → 200', withWorkspace.status, 200);
eq('带 workspace 时用的就是它', withWorkspace.json.projectsRoot, sandbox);
eq('响应里有项目', withWorkspace.json.projectCount, 2);

const throwing = createStateRoute(() => {
  throw new Error('故意炸');
});
const contained = await callRoute(throwing, { body: '{}' });
eq('聚合意外 → 500 且仍是 JSON', contained.status, 500);
ok('意外信息可读', /内部错误/.test(contained.json.error));

/* ------------------------------------------------------------ 收尾 */

const versions = buildVersions({
  docs: { releases: [{ version: 'v1.3.5', files: [{}, {}] }, { version: 'v1.3.4', files: [{}] }] },
  tags: ['v1.3.4'],
  tagDates: { 'v1.3.4': '2026-10-15' },
  history: [{ version: 'v1.3.4', stage: 'released', note: '已发' }],
  devProgress: { available: true, version: '1.3.5', stage: 'implementing', dirtyFiles: ['?? docs/product/'], tags: ['v1.3.4'] },
  prStatus: { prs: [{ version: 'v1.3.4', label: '插件市场', number: 1, merged: true }] },
});
eq('版本表按新到旧排序', versions.map((v) => v.version), ['1.3.5', '1.3.4']);
eq('只有文档、没有 tag、当前在开发的版本是 developing', versions[0].state, 'developing');
eq('有 tag 的版本是 released', versions[1].state, 'released');
eq('PR 挂到对应版本', versions[1].prs[0].number, 1);
eq('版本表带 tag 的发布日期', versions[1].publishedAt, '2026-10-15');
const planned = buildVersions({ docs: { releases: [{ version: 'v9.9.9', files: [{}] }] } });
eq('只有文档、没有 tag、也不是当前开发版 → planned', planned[0].state, 'planned');

fs.rmSync(sandbox, { recursive: true, force: true });
fs.rmSync(taggedSandbox, { recursive: true, force: true });
console.log(`panel-tests: ${passed} 断言通过${failed ? `，${failed} 失败` : ''}`);
if (failed) process.exit(1);
