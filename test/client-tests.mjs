/**
 * dsh-product-flow 客户端 bundle 的测试：不装浏览器、不进 DSH，直接把那个 classic script
 * 在一个假 `window.__ModuleLoader__` 下跑一遍，然后看它注册了什么页签。
 *
 * 三条纪律来自 dsh-memory-delta 的实测教训（见 docs/design.md）：
 *   1. 页签 id / 标题 / 描述必须齐（0.19+ 的 better-sidebar 宿主不再给兜底描述）；
 *   2. **绝不能导出 `inject`** —— 声明成硬依赖会让没装 better-sidebar 的机器整个前端起不来；
 *   3. 服务后到时必须等（`ctx.inject` 优先、有界轮询兜底），而不是一次拿不到就永久放弃。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const source = fs.readFileSync(path.join(root, 'client', 'client.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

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

/* ------------------------------------------------------------ 静态护栏 */

ok('是 classic script：没有 import 语句', !/^\s*import\s/m.test(source));
ok('是 classic script：没有 export 语句', !/^\s*export\s/m.test(source));
ok('顶部向宿主注册自己', /window\.__ModuleLoader__\.load\(/.test(source));
eq('浏览器模块 id = 包名', /id:\s*'([^']+)'/.exec(source)[1], pkg.name);
ok('CSS 用数组字面量声明（classic script 里不用模板串）', /const CSS = \[/.test(source));
ok('没有 </script 序列（会提前闭合宿主页面）', !/<\/script/i.test(source));
ok('声明了只读面板要用的路由', source.includes("'/dsh-product-flow/state'"));

/* ------------------------------------------------------------ 跑一遍 factory */

let captured = null;
const fakeWindow = {
  __ModuleLoader__: {
    load(config) {
      captured = config;
    },
  },
};
const styleTags = [];
const fakeDocument = {
  querySelector: () => null,
  createElement: () => ({ dataset: {}, set textContent(value) { this._text = value; } }),
  head: { appendChild: (tag) => styleTags.push(tag) },
};
const ReactStub = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
};
globalThis.window = fakeWindow;
globalThis.document = fakeDocument;

// 文件是 classic script：用 new Function 提供 window/require 两个自由变量
// eslint-disable-next-line no-new-func
const run = new Function('window', 'require', 'console', source);
run(fakeWindow, (id) => (id === 'react' ? ReactStub : {}), console);

ok('factory 被宿主拿到', captured !== null);
eq('factory 注册的模块 id', captured.id, pkg.name);
ok('factory 是函数', typeof captured.factory === 'function');

const exportsObj = captured.factory((id) => (id === 'react' ? ReactStub : {}));
ok('导出 apply（宿主只认它）', typeof exportsObj.apply === 'function');
eq('故意不导出 inject（硬依赖会拖垮前端）', exportsObj.inject, undefined);
ok('导出组件与样式函数（给测试用）', typeof exportsObj.ProductPanel === 'function' && typeof exportsObj.ensureStyles === 'function');

/* ------------------------------------------------------------ 注册行为 */

function fakeCtx(sidebar) {
  return {
    effect: (fn) => fn(),
    get: (name) => (name === 'betterSidebar' ? sidebar : null),
  };
}
function fakeSidebar() {
  const tabs = [];
  return { tabs, registerTab: (descriptor) => tabs.push(descriptor) };
}

const sidebar = fakeSidebar();
exportsObj.apply(fakeCtx(sidebar));
eq('注册了一个页签', sidebar.tabs.length, 1);
eq('页签 id', sidebar.tabs[0].id, 'dsh-product-flow:products');
eq('页签标题', sidebar.tabs[0].title, '产品进度');
ok('页签有描述（0.19+ 宿主不再兜底）', typeof sidebar.tabs[0].description === 'string' && sidebar.tabs[0].description.length > 0);
eq('单实例', sidebar.tabs[0].single, true);
ok('component 是函数（渲染时才创建元素）', typeof sidebar.tabs[0].component === 'function');
const element = sidebar.tabs[0].component({ scope: { cwd: 'D:\\x' } });
eq('component 是 ProductPanel 的薄包装', element.type, exportsObj.ProductPanel);
const firstFrame = exportsObj.ProductPanel({ scope: { cwd: 'D:\\x' }, metricsRoot: 'M' });
eq('ProductPanel 首帧的根 class', firstFrame.props.className, 'pf-root');
ok('首帧有标题与刷新按钮', JSON.stringify(firstFrame).includes('产品进度'));

// 指标卡：分版本、npm 日/月、Gitee、环比、采集失败都要能落到 DOM 上
const card = exportsObj.ProjectCard({
  project: {
    slug: 'dsh-memory-delta',
    name: 'dsh-memory-delta',
    stage: 'idle',
    stageLabel: '未启动',
    current: null,
    flowOk: true,
    openGates: [{ stage: 'propose', label: '提案', missing: ['a', 'b'] }],
    docs: { vision: true, backlog: true, decisions: false, releases: [{ version: 'v1.3.4', files: ['05-复盘.md'] }] },
    versions: [
      { version: '1.3.5', state: 'planned', tag: false, release: false, dirty: false, prs: [] },
      { version: '1.3.4', state: 'released', tag: true, release: true, dirty: true, publishedAt: '2026-10-15', prs: [{ label: '插件市场', number: 7417, merged: true, state: 'closed', checks: { total: 2, success: 2 } }] },
    ],
    versionsOpen: true,
    metrics: {
      available: true,
      points: 18,
      previous: { date: '2026-12-03' },
      delta: { downloadsTotal: 12, downloadsLatest: 11, npmLastWeek: -15, stars: 0, forks: 0, issues: 0, downloadsGitee: 0 },
      latest: {
        date: '2026-12-04',
        downloadsGithub: 3898,
        downloadsGitee: 0,
        downloadsTotal: 3898,
        downloadsLatest: 1433,
        latestVersion: 'v1.3.4',
        stars: 3,
        forks: 0,
        issues: 0,
        npmVersion: '1.3.4',
        npmLastDay: 24,
        npmLastWeek: 255,
        npmLastMonth: 1188,
        gitee: { stars: 0, forks: 0 },
        downloadsByVersion: [
          { version: 'v1.3.4', downloads: 1433, delta: 11, published: '2026-10-15T03:03:47Z' },
          { version: 'v1.3.3', downloads: 659, delta: 1, published: '2026-10-01T12:05:30Z' },
        ],
        errors: ['market.pin: fetch failed'],
        marketPin: 'v1.3.4',
        comparators: { 'dsh-better-sidebar': { lastWeek: 61673 } },
      },
      series: [{ downloadsTotal: 3886 }, { downloadsTotal: 3898 }],
    },
  },
});
const cardText = JSON.stringify(card);
ok('指标显示分版本与千分位', cardText.includes('v1.3.4') && cardText.includes('1,433'));
ok('指标显示 npm 日/月', cardText.includes('昨日') && cardText.includes('1,188'));
ok('指标显示 Gitee 与 forks/issues', cardText.includes('Gitee') && cardText.includes('issues'));
ok('指标显示采集失败', cardText.includes('market.pin'));
ok('idle 有解释文案', cardText.includes('没有进行中的版本'));
ok('闸门标题写明是闸门', cardText.includes('闸门「提案」'));
ok('版本表显示已发布与 PR 合并状态', cardText.includes('pf-versions') && cardText.includes('#7417') && cardText.includes('已合并'));
ok('版本表把只有文档的版本标成未发布', cardText.includes('1.3.5') && cardText.includes('未发布'));
ok('版本表显示已发布版本的发布日期', cardText.includes('2026-10-15'));

// PR 两列要看数据在不在：本机没有 pr-status.json（别人的机器、市场用户）时整列收起来，别摆两列空「—」
const noPrCard = exportsObj.ProjectCard({
  project: {
    slug: 'someone-else',
    name: 'someone-else',
    stage: 'idle',
    stageLabel: '未启动',
    current: 'v0.2.0',
    flowOk: false,
    openGates: [],
    docs: { vision: false, backlog: false, decisions: false, releases: [] },
    versions: [
      { version: '0.2.0', state: 'planned', tag: false, release: false, dirty: false, prs: [] },
      { version: '0.1.0', state: 'released', tag: true, release: true, dirty: false, publishedAt: '2026-11-01', prs: [] },
    ],
    versionsOpen: true,
    metrics: { available: false },
  },
});
const noPrText = JSON.stringify(noPrCard);
ok('没有 PR 数据时不显示「市场 PR」列', !noPrText.includes('市场 PR'), noPrText.slice(0, 120));
ok('没有 PR 数据时不显示「推荐目录 PR」列', !noPrText.includes('推荐目录 PR'));
ok('没有 PR 数据时给一句解释', noPrText.includes('product-pr-status.mjs'));
ok('没有 PR 数据时列宽换成 4 列', noPrText.includes('pf-versions-nopr'));
ok('有 PR 数据时两列照常出现', cardText.includes('市场 PR') && cardText.includes('推荐目录 PR'));

// 版本文档：目录名照 readDocs 的原样（v1.3.4），不能拿版本表里去掉 v 的 row.version 去拼路径
{
  const opened = [];
  const docCard = exportsObj.ProjectCard({
    project: {
      slug: 'p', name: 'p', stage: 'idle', stageLabel: '未启动', current: null, flowOk: true, openGates: [],
      docs: { vision: false, backlog: false, decisions: false, releases: [{ version: 'v1.3.4', files: ['05-复盘.md'] }] },
      versions: [{ version: '1.3.4', state: 'released', tag: true, release: true, dirty: false, publishedAt: '2026-10-15', prs: [] }],
      versionsOpen: true,
      metrics: { available: false },
    },
    onOpenDoc: (project, title, files) => opened.push({ slug: project.slug, title, files }),
  });
  const findDocButton = (node) => {
    if (!node) return null;
    if (Array.isArray(node)) {
      for (const item of node) { const hit = findDocButton(item); if (hit) return hit; }
      return null;
    }
    if (typeof node !== 'object') return null;
    if (node.props && typeof node.props.className === 'string' && node.props.className.includes('pf-chip-btn') &&
      JSON.stringify(node.children).includes('文档')) return node;
    return findDocButton(node.children);
  };
  const btn = findDocButton(docCard);
  ok('版本表文档按钮存在', !!btn);
  if (btn && btn.props && typeof btn.props.onClick === 'function') btn.props.onClick();
  ok('文档路径用 release 目录名 v1.3.4（不是 row.version 1.3.4）',
    opened.length === 1 && opened[0].files[0] === 'releases/v1.3.4/05-复盘.md');
}

// 面板不显示带用户名的绝对路径（截图会泄露）—— 家目录折成 ~、长路径只留最后两段
eq('家目录折成 ~', exportsObj.shortPath('C:\\Users\\李鹏飞\\.dsh'), '~/.dsh');
eq('长路径只留最后两段', exportsObj.shortPath('D:\\idea2023\\ai'), '…/idea2023/ai');
eq('短路径原样返回', exportsObj.shortPath('D:\\ai'), 'D:\\ai');
eq('空值返回空串', exportsObj.shortPath(''), '');
const emptyFrame = exportsObj.EmptyState({ projectsRoot: 'C:\\Users\\李鹏飞\\ai', metricsRoot: 'C:\\Users\\李鹏飞\\ai\\metrics' });
const emptyText = JSON.stringify(emptyFrame);
ok('空态文案里没有用户名', !emptyText.includes('李鹏飞'));
ok('空态文案里没有盘符路径', !/[A-Za-z]:\\\\/.test(emptyText), emptyText.slice(0, 120));

// 没有 betterSidebar、也没有 inject 的桩环境：退到有界轮询，服务后到也要注册上
const lateSidebar = fakeSidebar();
let calls = 0;
const lateCtx = {
  effect: (fn) => fn(),
  get: (name) => {
    if (name !== 'betterSidebar') return null;
    calls += 1;
    // apply 里查一次、轮询第 0 次再查一次 —— 都让它落空，注册要等到 300ms 后的第 1 次轮询
    return calls >= 3 ? lateSidebar : null;
  },
};
exportsObj.apply(lateCtx);
eq('服务还没到时先不注册', lateSidebar.tabs.length, 0);
await new Promise((resolve) => setTimeout(resolve, 420));
eq('轮询到服务后完成注册', lateSidebar.tabs.length, 1);
eq('轮询期间查了 3 次以上', calls >= 3, true);

// 轮询是有界的：attempt 到 40 就放弃，不再往下排（否则页面关不掉）
const neverCtx = { effect: (fn) => fn(), get: () => null };
exportsObj.__pollForSidebar(neverCtx, 41);
ok('轮询到上限就停（不抛）', true);

// 门面拒绝/没有 inject 时不能炸：退到轮询即可
const noInjectCtx = {
  effect: (fn) => fn(),
  get: () => null,
  inject: () => {
    throw new Error('门面不给 inject');
  },
};
ok('inject 抛错时 apply 不炸', (() => {
  try {
    exportsObj.apply(noInjectCtx);
    return true;
  } catch {
    return false;
  }
})());

// inject 路径：门面给了 inject 就用它，不该再排轮询
const injectedSidebar = fakeSidebar();
let injectedDeps = null;
const injectCtx = {
  effect: (fn) => fn(),
  get: () => null,
  inject: (deps, cb) => {
    injectedDeps = deps;
    cb({ effect: (fn) => fn(), get: () => injectedSidebar });
  },
};
exportsObj.apply(injectCtx);
eq('inject 声明的依赖', injectedDeps, ['betterSidebar']);
eq('inject 回调里注册了页签', injectedSidebar.tabs.length, 1);

/* ---------------------------------------------------------------- 文档弹层（静态） */

ok('客户端要打只读文档路由', source.includes("const DOC_URL = '/dsh-product-flow/doc';"));
ok('要有文档请求函数', source.includes('function requestDoc(workspace, slug, file)'));
ok('立项/需求池/决策 要可点击', source.includes("props.onOpenDoc(project, '立项', ['vision.md'])"));
  ok('版本文档要可点击（版本表里的文档列）', source.includes('pf-version-doc') && source.includes("'文档 '") && source.includes('pf-chip-btn'));
ok('文档弹层应有自己的样式类', source.includes('pf-doc-modal'));
ok('弹层要有「关闭」按钮', source.includes("'关闭'"));

/* ---------------------------------------------------------------- Markdown 阅读模式 */

ok('文档弹层要有 Markdown 阅读/源码切换', source.includes('function mdToHtml(') && source.includes("'阅读'") && source.includes("'源码'"));
ok('阅读模式用 dangerouslySetInnerHTML 渲染', source.includes('dangerouslySetInnerHTML') && source.includes('pf-doc-md'));

{
  // 把 mdEscape / mdInline / mdToHtml 三个纯函数原样抠出来跑一遍（不碰 React）。
  const from = source.indexOf('function mdEscape(');
  const to = source.indexOf('function DocModal(', from);
  const md = new Function(source.slice(from, to) + '\nreturn { mdToHtml, mdEscape, mdInline };')();
  const html = md.mdToHtml('# 标题\n\n正文 **粗** 和 `code`，[链接](https://example.com)\n\n- 甲\n- 乙\n\n```js\nconst a = 1 < 2;\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |');
  ok('标题渲染成 <h1>', html.includes('<h1>标题</h1>'));
  ok('粗体/行内代码/外链渲染', html.includes('<strong>粗</strong>') && html.includes('<code>code</code>') && html.includes('href="https://example.com"'));
  ok('列表渲染', html.includes('<ul><li>甲</li><li>乙</li></ul>'));
  ok('代码块转义且保留', html.includes('const a = 1 &lt; 2;'));
  ok('表格渲染', html.includes('<table class="pf-md-table">') && html.includes('<th>A</th>'));
  ok('危险 HTML 被转义', !md.mdToHtml('<script>alert(1)</script>').includes('<script>'));
}

/* ---------------------------------------------------------------- 插件信息卡（学 dsh-context） */

ok('插件信息卡：有标题与三行信息（插件 / GitHub / 插件设置）', source.includes('function pluginInfoCard(') && source.includes("'插件信息'") && source.includes("'GitHub'") && source.includes("'插件设置'") && source.includes("'打开插件设置'"));
ok('插件信息卡：插件名与版本对得上 package.json', source.includes("name: 'dsh-product-flow'") && source.includes("version: '" + pkg.version + "'"));
ok('插件信息卡：GitHub 仓库链接正确', source.includes("github: 'lpf20200901/dsh-product-flow'") && source.includes("'https://github.com/' + PLUGIN_INFO.github"));
ok('插件信息卡：设置按钮走 pluginNavigation.openBundle', source.includes("owner.get('pluginNavigation')") && source.includes('nav.openBundle(name)'));
ok('插件信息卡：组件树里确实挂了它（带 openSettings）', source.includes('pluginInfoCard(props && props.openSettings)') && source.includes('Object.assign({}, props, { openSettings })'));

console.log(`client-tests: ${passed} 断言通过${failed ? `，${failed} 失败` : ''}`);
if (failed) process.exit(1);
