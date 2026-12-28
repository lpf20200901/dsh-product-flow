/**
 * dsh-product-flow 的**宿主侧半边**：把「每个项目的产品进度状态 + 市场指标」聚合成一份只读 JSON。
 *
 * 三个纪律写死在这里：
 *   1. **只读** —— 这个插件不改任何项目文件（v0.1 刻意如此：面板先让人看见状态，写动作等
 *      真被用过一轮再加，否则"流程工具"自己就成了要维护的负担）。
 *   2. **绝不抛到宿主** —— 路由 handler 里任何意外都变成一条可读的 JSON（没找到目录、坏行、
 *      flow.json 语法错……都只是"某一块数据没有"，不能让整块面板打不开）。
 *   3. **聚合逻辑是纯函数**（`buildProductState` 及其下游），面板只是它的渲染 —— 于是它能在
 *      没有 DSH 的环境里被测试覆盖（见 test/panel-tests.mjs）。
 *
 * 数据从哪来：
 *   · 流程状态：`<项目>/docs/product/flow.json`（真相源在**项目仓库里**，跟提交走；
 *     见 dsh-memory-delta 的 docs/product/DECISIONS.md 为什么这么定）
 *   · 市场指标：`<projectsRoot>/metrics/<slug>/history.jsonl`（由 tools/bin/product-metrics.mjs
 *     每天追加一条快照，同日覆盖）
 */

import fs from 'node:fs';
import path from 'node:path';

import { readGitTags } from './git-tags.mjs';
import { readProductDoc } from './doc-file.mjs';

export const STATE_PATH = '/dsh-product-flow/state';
/** 只读文档：POST `{workspace?, slug, file}`（file 是 docs/product 下的相对路径）。 */
export const DOC_PATH = '/dsh-product-flow/doc';
/** 流程文档在项目里的相对目录。 */
export const FLOW_RELDIR = path.join('docs', 'product');
/** 指标快照相对 projectsRoot 的位置（与 tools/bin/product-metrics.mjs 的默认产出一致）。 */
export const METRICS_RELDIR = 'metrics';
/** 曲线最多回看多少条快照（一天一条 → 90 条约一季度）。 */
export const METRICS_LIMIT = 90;
/** 发现项目时的目录黑名单：这些目录永远不是项目，也不往里钻。 */
export const SKIP_DIRS = new Set(['node_modules', '.git', '.dbg', '.tmp-registry', '.tmp-sidebar', 'dist', 'build', '__pycache__']);

/** 阶段 → 人话。面板与 CLI 共用这一份，别在两边各写一套。 */
export const STAGE_LABELS = {
  idle: '未启动',
  propose: '提案中',
  design: '设计中',
  build: '开发中',
  verify: '验收中',
  release: '发布中',
  retro: '复盘中',
  released: '已发布',
  unknown: '未知',
};

export function stageLabel(stage) {
  return STAGE_LABELS[stage] ?? STAGE_LABELS.unknown;
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function readFileText(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------ 发现项目 */

/** 一个目录算不算"受管理的项目"：只看有没有流程状态文件。 */
export function isProjectDir(dir) {
  return fs.existsSync(path.join(dir, FLOW_RELDIR, 'flow.json'));
}

/**
 * 在 `root` 下发现项目（默认两层：`<root>/docs/product/flow.json` 与 `<root>/<name>/docs/product/flow.json`）。
 *
 * 找到了就不再往下钻（项目内部的子目录不会是新项目）；跳过黑名单与隐藏目录，避免把
 * node_modules 或克隆出来的 .tmp-* 当项目列表渲染出来。
 */
export function discoverProjects(root, { depth = 2 } = {}) {
  const found = [];
  if (!root || !isDir(root)) return found;

  const visit = (dir, level) => {
    if (level > depth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      const child = path.join(dir, entry.name);
      if (isProjectDir(child)) {
        found.push({ slug: entry.name, root: child });
        continue;
      }
      visit(child, level + 1);
    }
  };

  if (isProjectDir(root)) found.push({ slug: path.basename(root), root });
  else visit(root, 1);

  found.sort((a, b) => a.slug.localeCompare(b.slug));
  return found;
}

/* ------------------------------------------------------------ 流程状态 */

export function readFlow(root) {
  const file = path.join(root, FLOW_RELDIR, 'flow.json');
  const text = readFileText(file);
  if (text === null) return { ok: false, error: 'flow.json 不存在', file };
  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('顶层不是对象');
    return { ok: true, raw, file };
  } catch (error) {
    return { ok: false, error: `flow.json 解析失败：${error?.message ?? String(error)}`, file };
  }
}

/** 流程文档齐备度 + 各版本的文档清单（只统计 `.md`）。 */
export function readDocs(root) {
  const dir = path.join(root, FLOW_RELDIR);
  const has = (name) => fs.existsSync(path.join(dir, name));
  const releases = [];
  try {
    for (const entry of fs.readdirSync(path.join(dir, 'releases'), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      let files = [];
      try {
        files = fs
          .readdirSync(path.join(dir, 'releases', entry.name))
          .filter((f) => f.toLowerCase().endsWith('.md'))
          .sort();
      } catch {
        files = [];
      }
      releases.push({ version: entry.name, files });
    }
  } catch {
    // 没有 releases 目录是正常状态（还没发过版本），不是错误
  }
  releases.sort((a, b) => b.version.localeCompare(a.version));
  return {
    vision: has('vision.md'),
    backlog: has('backlog.md'),
    decisions: has('DECISIONS.md'),
    releases,
  };
}

/* ------------------------------------------------------------ 市场指标 */

/**
 * 一条采集快照 → 一个曲线点。
 *
 * 采集器的快照形状（见 tools/bin/product-metrics.mjs）：`releases` 是
 * `{ tag: { downloads, size } }`，而**下载量才是"有多少人取过包"的口径** ——
 * 面板别把 star 当采用度（这个生态里 0 star 是常态，见 dsh-memory-delta 的 05-复盘.md）。
 */
export function snapshotToPoint(snapshot) {
  const s = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const releases = s.releases && typeof s.releases === 'object' ? s.releases : {};
  const giteeReleases = s.giteeReleases && typeof s.giteeReleases === 'object' ? s.giteeReleases : {};

  let giteeDownloads = 0;
  for (const value of Object.values(giteeReleases)) giteeDownloads += Number(value) || 0;

  let downloadsGithub = 0;
  let latestTag = null;
  let latestPublished = '';
  const downloadsByVersion = [];
  for (const [tag, info] of Object.entries(releases)) {
    const downloads = Number(info?.downloads) || 0;
    const published = typeof info?.published === 'string' ? info.published : '';
    downloadsGithub += downloads;
    downloadsByVersion.push({
      version: tag,
      downloads,
      published,
      size: Number(info?.size) || 0,
    });
    if (published >= latestPublished) {
      latestPublished = published;
      latestTag = tag;
    }
  }
  downloadsByVersion.sort((a, b) => b.published.localeCompare(a.published) || b.version.localeCompare(a.version));

  const errors = Array.isArray(s.errors) ? s.errors.filter((item) => typeof item === 'string' && item) : [];

  return {
    date: typeof s.date === 'string' ? s.date : null,
    ts: typeof s.ts === 'string' ? s.ts : null,
    stars: Number(s.github?.stars) || 0,
    forks: Number(s.github?.forks) || 0,
    issues: Number(s.github?.openIssues) || 0,
    watches: Number(s.github?.watchers) || 0,
    pushedAt: typeof s.github?.pushedAt === 'string' ? s.github.pushedAt : null,
    downloadsGithub,
    downloadsGitee: giteeDownloads,
    downloadsTotal: downloadsGithub + giteeDownloads,
    downloadsByVersion,
    releaseCount: downloadsByVersion.length,
    latestVersion: latestTag,
    downloadsLatest: latestTag ? Number(releases[latestTag]?.downloads) || 0 : 0,
    npmVersion: typeof s.npm?.version === 'string' ? s.npm.version : null,
    npmLastDay: Number.isFinite(s.npm?.lastDay) ? s.npm.lastDay : null,
    npmLastWeek: Number.isFinite(s.npm?.lastWeek) ? s.npm.lastWeek : null,
    npmLastMonth: Number.isFinite(s.npm?.lastMonth) ? s.npm.lastMonth : null,
    gitee: {
      stars: Number(s.gitee?.stars) || 0,
      forks: Number(s.gitee?.forks) || 0,
      watches: Number(s.gitee?.watches) || 0,
      openIssues: Number(s.gitee?.openIssues) || 0,
    },
    comparators: s.comparators && typeof s.comparators === 'object' && !Array.isArray(s.comparators) ? s.comparators : {},
    marketPin: typeof s.market?.pin === 'string' ? s.market.pin : null,
    errors,
  };
}

/**
 * 读某个项目的指标曲线。**一行坏数据只丢那一行**，不让整条曲线消失。
 */
export function readMetrics(metricsRoot, slug, { limit = METRICS_LIMIT } = {}) {
  const file = path.join(metricsRoot, slug, 'history.jsonl');
  const text = readFileText(file);
  if (text === null) {
    return { available: false, reason: '还没有采集记录（装 dsh-product-insight 自动采集，或自备同格式 history.jsonl）', points: 0, latest: null, series: [], file };
  }
  const snapshots = [];
  for (const line of text.split(/\r?\n/).slice(-limit)) {
    if (!line.trim()) continue;
    try {
      snapshots.push(JSON.parse(line));
    } catch {
      // 坏行跳过：宁可曲线少一天，也不能让面板整块报错
    }
  }
  if (snapshots.length === 0) {
    return { available: false, reason: '记录为空或全部无法解析', points: 0, latest: null, series: [], file };
  }
  // 同一天采了多次（09:00 定时 + 手动「立即采集」）只留最后一条：否则「较上次」拿到的
  // 是当天自己 → 环比恒为 0，跟产品洞察的「较上次」对不上（那边 read-snapshot 也是按日期去重）。
  const byDate = new Map();
  for (const item of snapshots) {
    const date = typeof item?.date === 'string' && item.date ? item.date : typeof item?.ts === 'string' ? item.ts.slice(0, 10) : '';
    byDate.set(date, item);
  }
  const series = Array.from(byDate.values()).map(snapshotToPoint).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const latest = series[series.length - 1];
  const previous = series.length > 1 ? series[series.length - 2] : null;

  const diff = (key) => {
    if (!previous) return null;
    const before = previous[key];
    const after = latest[key];
    return Number.isFinite(before) && Number.isFinite(after) ? after - before : null;
  };

  // 分版本环比：同版本才比较；新发布的版本没有可比的上一条，给 null 而不是编一个 0。
  for (const row of latest.downloadsByVersion) {
    const before = previous && previous.downloadsByVersion.find((item) => item.version === row.version);
    row.delta = before ? row.downloads - before.downloads : null;
  }

  const delta = {
    downloadsTotal: diff('downloadsTotal'),
    // 版本切换时把“最新版”跟旧版相减会误导，宁可不给 delta
    downloadsLatest: latest.latestVersion === previous?.latestVersion ? diff('downloadsLatest') : null,
    downloadsGitee: diff('downloadsGitee'),
    npmLastDay: diff('npmLastDay'),
    npmLastWeek: diff('npmLastWeek'),
    npmLastMonth: diff('npmLastMonth'),
    stars: diff('stars'),
    forks: diff('forks'),
    issues: diff('issues'),
  };

  return { available: true, points: series.length, latest, previous, delta, series, file, updatedAt: latest.ts };
}

/* ------------------------------------------------------------ 聚合 */

/**
 * 读本地开发进度（由 tools/bin/dev-progress.mjs 采集）。
 * 没有文件就是"还没扫描"，不是错误；坏 JSON 也只让这一块缺失。
 */
export function readDevProgress(metricsRoot, slug) {
  const file = path.join(metricsRoot, slug, 'dev-progress.json');
  const text = readFileText(file);
  if (text === null) {
    return { available: false, reason: '还没有本地开发进度（先跑 tools/bin/dev-progress.mjs）', file };
  }
  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object') throw new Error('不是对象');
    const steps = Array.isArray(raw.steps)
      ? raw.steps
          .filter((s) => s && typeof s === 'object' && typeof s.id === 'string')
          .map((s) => ({
            id: s.id,
            label: typeof s.label === 'string' ? s.label : s.id,
            status: typeof s.status === 'string' ? s.status : 'unknown',
          }))
      : [];
    const issues = Array.isArray(raw.issues)
      ? raw.issues
          .filter((i) => i && typeof i === 'object' && typeof i.text === 'string')
          .map((i) => ({
            text: i.text,
            severity: typeof i.severity === 'string' ? i.severity : 'warning',
            ref: typeof i.ref === 'string' ? i.ref : null,
          }))
      : [];
    return {
      available: true,
      version: typeof raw.version === 'string' ? raw.version : null,
      latestTag: typeof raw.latestTag === 'string' ? raw.latestTag : null,
      tags: Array.isArray(raw.tags) ? raw.tags.filter((t) => typeof t === 'string' && t) : [],
      tagDates: raw.tagDates && typeof raw.tagDates === 'object' && !Array.isArray(raw.tagDates) ? raw.tagDates : {},
      stage: typeof raw.stage === 'string' ? raw.stage : 'unknown',
      steps,
      issues,
      tests: raw.tests && typeof raw.tests === 'object' ? raw.tests : null,
      branch: typeof raw.branch === 'string' ? raw.branch : null,
      head: typeof raw.head === 'string' ? raw.head : null,
      lastCommit: raw.lastCommit && typeof raw.lastCommit === 'object' ? raw.lastCommit : null,
      dirtyFiles: Array.isArray(raw.dirtyFiles) ? raw.dirtyFiles.filter((f) => typeof f === 'string') : [],
      generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : null,
      file,
    };
  } catch (error) {
    return { available: false, reason: `本地开发进度读不了：${error?.message ?? String(error)}`, file };
  }
}

/** 单项目摘要：流程状态（可能是坏的）+ 文档 + 指标 + 本地开发进度。 */
export function readPrStatus(metricsRoot, slug) {
  const file = path.join(metricsRoot, slug, 'pr-status.json');
  const text = readFileText(file);
  if (text === null) return { available: false, reason: '没有 PR 状态快照', prs: [], release: null, file };
  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('顶层不是对象');
    return {
      available: true,
      generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : null,
      prs: Array.isArray(raw.prs) ? raw.prs : [],
      release: raw.release && typeof raw.release === 'object' ? raw.release : null,
      errors: Array.isArray(raw.errors) ? raw.errors.filter((e) => typeof e === 'string') : [],
      file,
    };
  } catch (error) {
    return { available: false, reason: `PR 状态解析失败：${error?.message ?? String(error)}`, prs: [], release: null, file };
  }
}

function versionParts(version) {
  return String(version || '')
    .replace(/^v/i, '')
    .split(/[.+-]/)
    .map((part) => (/^\d+$/.test(part) ? Number(part) : part));
}

function compareVersions(a, b) {
  const pa = versionParts(a);
  const pb = versionParts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    return String(x).localeCompare(String(y));
  }
  return 0;
}

export function buildVersions({ devProgress, docs, history, prStatus, tags, tagDates } = {}) {
  const map = new Map();
  const dateOf = (version) => {
    const key = String(version || '');
    return (
      (tagDates && typeof tagDates === 'object' ? tagDates[key] ?? tagDates[key.replace(/^v/i, '')] : null) ||
      null
    );
  };
  const add = (version, patch) => {
    const key = String(version || '').replace(/^v/i, '');
    if (!key) return;
    const row = map.get(key) || {
      version: key,
      docs: 0,
      tag: false,
      history: null,
      prs: [],
      developing: false,
      dirty: false,
      publishedAt: null,
    };
    Object.assign(row, patch);
    map.set(key, row);
  };

  for (const rel of (docs && Array.isArray(docs.releases) ? docs.releases : [])) {
    add(rel.version, { docs: Array.isArray(rel.files) ? rel.files.length : 0 });
  }
  for (const tag of (Array.isArray(tags) ? tags : [])) add(tag, { tag: true, publishedAt: dateOf(tag) });
  for (const item of (Array.isArray(history) ? history : [])) {
    if (!item || typeof item !== 'object' || !item.version) continue;
    add(item.version, {
      history: {
        stage: typeof item.stage === 'string' ? item.stage : null,
        note: typeof item.note === 'string' ? item.note : null,
      },
      publishedAt: dateOf(item.version) || (typeof item.date === 'string' ? item.date : null),
    });
  }
  const currentDev = devProgress && devProgress.available ? devProgress.version : null;
  const currentStage = devProgress && devProgress.stage ? devProgress.stage : null;
  if (currentDev) {
    add(currentDev, {
      developing: currentStage === 'implementing' || currentStage === 'designing',
      dirty: Array.isArray(devProgress.dirtyFiles) && devProgress.dirtyFiles.length > 0,
    });
  }
  for (const pr of (prStatus && Array.isArray(prStatus.prs) ? prStatus.prs : [])) {
    if (!pr || !pr.version) continue;
    const key = String(pr.version).replace(/^v/i, '');
    const row = map.get(key) || {
      version: key,
      docs: 0,
      tag: false,
      history: null,
      prs: [],
      developing: false,
      dirty: false,
      publishedAt: null,
    };
    row.prs.push({
      label: pr.label || null,
      number: pr.number ?? null,
      url: pr.url || null,
      state: pr.state || null,
      merged: Boolean(pr.merged),
      mergeable_state: pr.mergeable_state || 'unknown',
      checks: pr.checks || null,
    });
    map.set(key, row);
  }

  const rows = [...map.values()].map((row) => {
    const released = row.tag || row.history?.stage === 'released';
    return {
      ...row,
      state: released ? 'released' : row.developing ? 'developing' : 'planned',
      release: released,
    };
  });
  rows.sort((a, b) => compareVersions(b.version, a.version));
  return rows;
}

export function summarizeProject({ slug, root, metricsRoot }) {
  const flow = readFlow(root);
  const raw = flow.ok ? flow.raw : {};
  const gates = [];
  if (raw.gates && typeof raw.gates === 'object' && !Array.isArray(raw.gates)) {
    for (const [stage, value] of Object.entries(raw.gates)) {
      const missing = Array.isArray(value?.missing) ? value.missing.filter((m) => typeof m === 'string' && m) : [];
      gates.push({ stage, label: stageLabel(stage), passed: value?.passed === true, missing });
    }
  }
  const docs = readDocs(root);
  const metrics = readMetrics(metricsRoot, slug);
  const devProgress = readDevProgress(metricsRoot, slug);
  const prStatus = readPrStatus(metricsRoot, slug);
  // tag 的兜底：dev-progress.json 是私有工具生成的，市场用户根本没有它；
  // 项目自己的 .git 里 tag 是真的，没有就别装作"没发布"。
  const gitTags = readGitTags(root);
  const tags = [...new Set([...(Array.isArray(devProgress.tags) ? devProgress.tags : []), ...gitTags.tags])];
  const tagDates = { ...gitTags.tagDates, ...(devProgress.tagDates || {}) };
  if (!devProgress.available && gitTags.tags.length) {
    devProgress.reason = '没有本地开发进度（已按项目自己的 .git tag 显示发布状态）';
  }
  const versions = buildVersions({
    devProgress,
    docs,
    history: Array.isArray(raw.history) ? raw.history : [],
    prStatus,
    tags,
    tagDates,
  });

  return {
    slug,
    name: typeof raw.project === 'string' && raw.project ? raw.project : slug,
    root,
    flowOk: flow.ok,
    flowError: flow.ok ? null : flow.error,
    stage: typeof raw.stage === 'string' ? raw.stage : 'unknown',
    stageLabel: flow.ok ? stageLabel(raw.stage) : STAGE_LABELS.unknown,
    current: typeof raw.current === 'string' ? raw.current : null,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    gates,
    openGates: gates.filter((g) => !g.passed),
    docs,
    metrics,
    devProgress,
    gitTags,
    prStatus,
    versions,
  };
}

/**
 * 面板要的全部数据。`root` 是"去哪里找项目"（会话工作区或插件配置），
 * `metricsRoot` 默认是 `<root>/metrics`。
 */
export function buildProductState({ root, metricsRoot, projects, slugs } = {}) {
  const projectsRoot = root ? path.resolve(root) : process.cwd();
  const metricsDir = metricsRoot ? path.resolve(metricsRoot) : path.join(projectsRoot, METRICS_RELDIR);
  const wanted = Array.isArray(slugs) ? slugs.filter((s) => typeof s === 'string' && s) : null;
  const discovered = Array.isArray(projects) && projects.length
    ? projects.map((p) => ({ slug: p.slug ?? path.basename(p.root ?? ''), root: p.root })).filter((p) => p.root)
    : discoverProjects(projectsRoot);

  const list = (wanted ? discovered.filter((p) => wanted.includes(p.slug)) : discovered).map((p) =>
    summarizeProject({ slug: p.slug, root: p.root, metricsRoot: metricsDir }),
  );

  return {
    ok: true,
    projectsRoot,
    metricsRoot: metricsDir,
    projectCount: list.length,
    projects: list,
  };
}

/* ------------------------------------------------------------ webServer 路由 */

function writeJson(res, status, payload) {
  const text = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  res.end(text);
}

/** 只认本机回环来源（面板与宿主在同一台机器上）。 */
export function isLoopbackRequest(req) {
  const address = req?.socket?.remoteAddress;
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

/** 读一个 JSON body；超过上限或不是 JSON 都回 null（调用方已写好响应）。 */
async function readJsonBody(req, res, limitBytes = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limitBytes) {
      writeJson(res, 413, { ok: false, error: '请求体过大' });
      return null;
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    writeJson(res, 400, { ok: false, error: '请求体不是 JSON' });
    return null;
  }
}

/**
 * 造路由对象：`{ kind, auth, path, handler }`（与 dsh-memory-delta 的形态一致，宿主 webServer 认这个）。
 * `auth: 'required'` 是 DSH >= 0.2.3 的路由准入：宿主要求会话凭据并做来源检查，不再只靠 handler 自查。
 * 出口顺序即优先级：来源不合 → 403；非 POST → 405；body 不对 → 400/413；其余 → 200。
 */
export function createStateRoute(stateOf) {
  return {
    kind: 'exact',
    auth: 'required',
    path: STATE_PATH,
    async handler(req, res) {
      try {
        if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: '只允许本机访问' });
        if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: '只支持 POST' });
        const body = await readJsonBody(req, res);
        if (body === null) return;
        writeJson(res, 200, stateOf(body));
      } catch (error) {
        // 兜底：任何意外都必须变成一条可读 JSON，而不是断掉的连接
        writeJson(res, 500, { ok: false, error: `内部错误：${error?.message ?? String(error)}` });
      }
    },
  };
}

export function registerStateRoute(webServer, stateOf, effect) {
  if (!webServer || typeof webServer.register !== 'function') return null;
  const route = createStateRoute(stateOf);
  if (typeof effect === 'function') effect(() => webServer.register(route), 'dsh-product-flow: /dsh-product-flow/state route');
  else webServer.register(route);
  return route;
}

/** 按 slug 找项目再读它的 docs/product 文档（root 的找法与 stateOf 相同）。 */
export function readProjectDoc(root, slug, file) {
  if (typeof root !== 'string' || !root.trim()) return { ok: false, error: '缺少项目目录' };
  const wanted = typeof slug === 'string' ? slug.trim() : '';
  if (!wanted) return { ok: false, error: '缺少项目 slug' };
  const project = discoverProjects(root).find((item) => item.slug === wanted);
  if (!project) return { ok: false, error: '找不到项目：' + wanted };
  const result = readProductDoc(project.root, file);
  return { ...result, slug: project.slug };
}

export function createDocRoute(docOf) {
  return {
    kind: 'exact',
    auth: 'required',
    path: DOC_PATH,
    async handler(req, res) {
      try {
        if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: '只允许本机访问' });
        if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: '只支持 POST' });
        const body = await readJsonBody(req, res);
        if (body === null) return;
        writeJson(res, 200, docOf(body));
      } catch (error) {
        writeJson(res, 500, { ok: false, error: `内部错误：${error?.message ?? String(error)}` });
      }
    },
  };
}

export function registerDocRoute(webServer, docOf, effect) {
  if (!webServer || typeof webServer.register !== 'function') return null;
  const route = createDocRoute(docOf);
  if (typeof effect === 'function') effect(() => webServer.register(route), 'dsh-product-flow: /dsh-product-flow/doc route');
  else webServer.register(route);
  return route;
}
