/**
 * 插件集成测试 —— 用桩服务把 `src/plugin.mjs` **真正 apply 起来**。
 *
 * 覆盖的是"接进宿主"这一层，也就是 dsh-memory-delta 出过 P0 的那一层：
 *   · webServer 比我们晚就绪（必须 `ctx.inject` 等，不能在 `apply` 里一判生死）
 *   · 配置与面板传来的 workspace 谁优先
 *   · `panel: false` 时别偷偷注册
 *   · 门面不给 inject 动词 / 声明依赖被拒时不能炸
 *
 * 跑：node --import ./test/stub-loader.mjs test/plugin-tests.mjs
 * （不能直接 import 插件 —— 它依赖 DSH 内核提供的 schemastery。）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Config, apply, name } from '../src/plugin.mjs';

let passed = 0;
let failed = 0;
function ok(label, condition, detail = '') {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.error('  ✗ ' + label + (detail ? '  — ' + detail : ''));
  }
}
function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  ok(label + ' → ' + a, a === b);
}

/* ------------------------------------------------------------ 夹具 */

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-product-flow-plugin-'));
function makeRoot(tag, projectSlug) {
  const root = path.join(sandbox, tag);
  const project = path.join(root, projectSlug);
  fs.mkdirSync(path.join(project, 'docs', 'product'), { recursive: true });
  fs.writeFileSync(
    path.join(project, 'docs', 'product', 'flow.json'),
    JSON.stringify({ schema: 'product-flow/v0', project: projectSlug, stage: 'build', gates: {} }),
  );
  return root;
}
const rootA = makeRoot('rootA', 'alpha');
const rootB = makeRoot('rootB', 'beta');

function makeCtx({ webServer = null, hasInject = true, injectThrows = false, injectDeaf = false, exposeService = true } = {}) {
  const routes = [];
  const effects = [];
  const ctx = {
    routes,
    effects,
    effect(fn) {
      effects.push(fn);
      const dispose = fn();
      return typeof dispose === 'function' ? dispose : () => {};
    },
    get(service) {
      return service === 'webServer' ? webServer : null;
    },
  };
  if (hasInject) {
    ctx.inject = (deps, callback) => {
      if (injectThrows) throw new Error('门面不给 inject 动词');
      if (injectDeaf) return;
      if (Array.isArray(deps) && deps.includes('webServer') && webServer) {
        // 宿主把注入进来的服务挂在 fork 上下文上（cordis 的 `forkCtx.<service>`），
        // 而不是让插件再去 `get` 一次 —— 这里必须照着这个契约造假，否则测的不是真路径
        const fork = { effect: ctx.effect, get: ctx.get };
        if (exposeService) fork.webServer = webServer;
        callback(fork);
      }
    };
  }
  return ctx;
}
function makeWebServer() {
  const routes = [];
  return {
    routes,
    register(route) {
      routes.push(route);
      return () => {};
    },
  };
}
function fakeRequest({ method = 'POST', body = '{}', remoteAddress = '127.0.0.1' } = {}) {
  const chunks = [Buffer.from(body, 'utf8')];
  return {
    method,
    socket: { remoteAddress },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk;
    },
  };
}
async function callRoute(route, options) {
  const res = { status: null, text: null };
  res.writeHead = (status) => {
    res.status = status;
  };
  res.end = (text) => {
    res.text = text;
  };
  await route.handler(fakeRequest(options), res);
  let json = null;
  try {
    json = JSON.parse(res.text);
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

/* ------------------------------------------------------------ 断言 */

eq('插件名', name, 'product-flow');
ok('导出 Config（宿主按它校验配置）', Config !== undefined && Config !== null);

const webServer = makeWebServer();
const ctx = makeCtx({ webServer });
apply(ctx, { projectsRoot: rootA });
eq('注册了两条路由（状态 + 文档）', webServer.routes.length, 2);
eq('第二条是只读文档路由', webServer.routes[1].path, '/dsh-product-flow/doc');
eq('路由路径', webServer.routes[0].path, '/dsh-product-flow/state');
eq('路由是 exact 匹配', webServer.routes[0].kind, 'exact');
ok('注册包在 effect 里（能随插件卸载）', ctx.effects.length >= 1);

const fromConfig = await callRoute(webServer.routes[0], { body: '{}' });
eq('请求 → 200', fromConfig.status, 200);
eq('用配置里的 projectsRoot', fromConfig.json.projectsRoot, rootA);
eq('发现 1 个项目', fromConfig.json.projectCount, 1);
eq('项目名来自目录名', fromConfig.json.projects[0].slug, 'alpha');
eq('项目状态被带出来', fromConfig.json.projects[0].stage, 'build');

// 配置优先于面板传的 workspace（配置 = "这个部署只看这个目录"，不该被会话切走）
const configWins = await callRoute(webServer.routes[0], { body: JSON.stringify({ workspace: rootB }) });
eq('配置优先于 workspace', configWins.json.projectsRoot, rootA);

// 没配置时用面板传的 workspace
const wsServer = makeWebServer();
apply(makeCtx({ webServer: wsServer }), {});
const fromWorkspace = await callRoute(wsServer.routes[0], { body: JSON.stringify({ workspace: rootB }) });
eq('无配置时用面板的 workspace', fromWorkspace.json.projectsRoot, rootB);
eq('看到的是 rootB 的项目', fromWorkspace.json.projects[0].slug, 'beta');

// 两者都没有 → 退回进程 cwd（面板首次打开、宿主还没告诉它工作区时走这条）
const cwdServer = makeWebServer();
apply(makeCtx({ webServer: cwdServer }), {});
const fromCwd = await callRoute(cwdServer.routes[0], { body: '{}' });
eq('都没有时退回进程 cwd', fromCwd.json.projectsRoot, process.cwd());

// panel: false —— 关掉面板路由（headless / CLI 组合里不需要）
const offServer = makeWebServer();
apply(makeCtx({ webServer: offServer }), { projectsRoot: rootA, panel: false });
eq('panel:false 时不注册路由', offServer.routes.length, 0);

// webServer 还没就绪：必须"不抛、也不假装注册"
const lateServer = makeWebServer();
const lateCtx = makeCtx({ webServer: lateServer, injectDeaf: true });
let lateThrew = false;
try {
  apply(lateCtx, { projectsRoot: rootA });
} catch {
  lateThrew = true;
}
eq('webServer 未就绪时不抛', lateThrew, false);
eq('webServer 未就绪时不假装注册', lateServer.routes.length, 0);

// 极端情况：回调跑了，但 fork 上下文里没挂 webServer —— 也不能炸
const weirdServer = makeWebServer();
let weirdThrew = false;
try {
  apply(makeCtx({ webServer: weirdServer, exposeService: false }), { projectsRoot: rootA });
} catch {
  weirdThrew = true;
}
eq('fork 里没有 webServer 时不抛', weirdThrew, false);
eq('fork 里没有 webServer 时不注册', weirdServer.routes.length, 0);

// 门面不给 inject / 拒绝声明：同样不能炸
const noInjectCtx = makeCtx({ webServer: makeWebServer(), hasInject: false });
let noInjectThrew = false;
try {
  apply(noInjectCtx, { projectsRoot: rootA });
} catch {
  noInjectThrew = true;
}
eq('门面没有 inject 时不抛', noInjectThrew, false);

const throwingCtx = makeCtx({ webServer: makeWebServer(), injectThrows: true });
let throwingThrew = false;
try {
  apply(throwingCtx, { projectsRoot: rootA });
} catch {
  throwingThrew = true;
}
eq('inject 抛错时不抛（读动词本身可能在逃）', throwingThrew, false);

// 完全没有任何服务（裸测试环境）：apply 必须安静地什么都不做
let bareThrew = false;
try {
  apply({ effect: () => () => {}, get: () => null }, {});
} catch {
  bareThrew = true;
}
eq('裸 ctx 下不抛', bareThrew, false);

// 连 ctx.get 都会抛（动态包门面）时也不能连累插件加载
let hostileThrew = false;
try {
  apply(
    {
      effect: () => () => {},
      get() {
        throw new Error('门面不给这个服务');
      },
    },
    {},
  );
} catch {
  hostileThrew = true;
}
eq('ctx.get 抛错时不抛', hostileThrew, false);

// 配置文件不存在时：不是错误，只是空列表（面板会显示"没找到受管理的项目"）
const emptyRoot = path.join(sandbox, 'empty');
fs.mkdirSync(emptyRoot, { recursive: true });
const emptyServer = makeWebServer();
apply(makeCtx({ webServer: emptyServer }), { projectsRoot: emptyRoot });
const empty = await callRoute(emptyServer.routes[0], { body: '{}' });
eq('空目录 → 200 且 0 个项目', [empty.status, empty.json.projectCount], [200, 0]);

// 非本机来源：路由本层拒绝（纵深防御；面板只可能是本机）
const forbidden = await callRoute(webServer.routes[0], { remoteAddress: '10.1.2.3' });
eq('非 loopback → 403', forbidden.status, 403);

fs.rmSync(sandbox, { recursive: true, force: true });
console.log(`plugin-tests: ${passed} 断言通过${failed ? `，${failed} 失败` : ''}`);
if (failed) process.exit(1);
