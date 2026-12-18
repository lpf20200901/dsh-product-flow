/**
 * dsh-product-flow 的 **DSH 插件**（Cordis）。
 *
 * 这一层刻意做得很薄：聚合与判定逻辑全在 `src/panel.mjs`（纯函数，能脱离 DSH 测试），
 * 这里只负责三件事 —— 读配置、把路径解析清楚、注册那条只读路由。
 *
 * 与 `dsh-memory-delta` 的关系：它是**被管理的第一个项目**（试点），不是依赖。
 * 本插件不读它的代码，只读它仓库里的 `docs/product/` 与 `<projectsRoot>/metrics/`。
 */

import path from 'node:path';
import z from '@deepseek-ai/schemastery';
import { buildProductState, registerStateRoute, registerDocRoute, readProjectDoc } from './panel.mjs';

export const name = 'product-flow';

export const Config = z.object({
  /**
   * 去哪里发现项目（默认留空 = 用**会话工作区**）：
   * 面板会把会话的 `scope.cwd` 传进来，所以"在哪个工作区看，就看哪个工作区的项目"。
   * 配置了就以配置为准（例：想固定只看 `D:\idea2023\ai`）。
   */
  projectsRoot: z.string().default(''),
  /** 指标快照目录；留空 = `<projectsRoot>/metrics`。 */
  metricsRoot: z.string().default(''),
  /** 关掉面板路由（headless / CLI 组合里不需要）。 */
  panel: z.boolean().default(true),
});

/**
 * @param {object} ctx cordis 上下文
 * @param {{projectsRoot?: string, metricsRoot?: string, panel?: boolean}} config
 */
export function apply(ctx, config = {}) {
  const expandTilde = (value) => (value.startsWith('~') ? path.join(process.env.USERPROFILE || process.env.HOME || '', value.slice(1)) : value);

  const configuredRoot = typeof config.projectsRoot === 'string' && config.projectsRoot.trim() ? expandTilde(config.projectsRoot.trim()) : '';
  const configuredMetrics = typeof config.metricsRoot === 'string' && config.metricsRoot.trim() ? expandTilde(config.metricsRoot.trim()) : '';

  /**
   * 面板每次请求都会带上自己的 workspace（客户端取 `scope.cwd`）。
   * 解析顺序：**插件配置 → 面板传的 workspace → 进程 cwd**。
   * 配置优先是故意的：这份部署若钉死了"只看这个目录"，就不该被会话切走。
   */
  const stateOf = (input = {}) => {
    const root = configuredRoot || (typeof input.workspace === 'string' && input.workspace.trim() ? input.workspace.trim() : process.cwd());
    try {
      return buildProductState({
        root,
        metricsRoot: configuredMetrics || undefined,
        slugs: Array.isArray(input.slugs) ? input.slugs : undefined,
      });
    } catch (error) {
      // buildProductState 内部已尽量不抛；真抛了就回一条可读错误，别让面板空白
      ctx.logger?.warn?.('product-flow: 聚合项目状态失败 %o', error);
      return { ok: false, error: `聚合失败：${error?.message ?? String(error)}`, projectsRoot: root, projects: [] };
    }
  };

  /** 文档路由与 stateOf 用同一套 root 解析（配置 → 面板 workspace → cwd）。 */
  const docOf = (input = {}) => {
    const root = configuredRoot || (typeof input.workspace === 'string' && input.workspace.trim() ? input.workspace.trim() : process.cwd());
    try {
      return readProjectDoc(root, input.slug, input.file);
    } catch (error) {
      return { ok: false, error: `读取文档失败：${error?.message ?? String(error)}` };
    }
  };

  /* ------------------------------------------- 侧边栏「产品」页签的数据路由 */
  // webServer 是**可选**依赖（headless / CLI 组合里没有它），所以不能写进顶层 `inject`
  // —— Cordis 的 inject 是硬依赖，声明了插件会一直 PENDING 等它出现。
  // 也**不能**只 `ctx.get('webServer')` 一眼定生死：apply 那一刻服务可能还没就绪，
  // 路由会静默不注册（dsh-memory-delta 实测踩到：页签在、点开报 HTTP 405）。
  // 正确姿势是 `ctx.inject(deps, cb)`：等服务可用后才跑回调。
  if (config.panel !== false) {
    const bindEffect = () => ctx.effect?.bind(ctx);
    // ⚠️ 读 `ctx.inject` 这个属性本身也可能抛（动态包的门面不给这个动词），所以整段都在 try 里
    let injectFn = null;
    try {
      if (typeof ctx.inject === 'function') injectFn = ctx.inject.bind(ctx);
    } catch (error) {
      ctx.logger?.debug?.('product-flow: 读不到 ctx.inject，改用同步取用 %o', error);
    }
    let declared = false;
    if (injectFn) {
      try {
        injectFn(['webServer'], (forkCtx) => {
          registerStateRoute(forkCtx.webServer, stateOf, forkCtx?.effect?.bind(forkCtx) ?? bindEffect());
          registerDocRoute(forkCtx.webServer, docOf, forkCtx?.effect?.bind(forkCtx) ?? bindEffect());
        });
        declared = true;
      } catch (error) {
        // 声明被拒（服务名不被接受 / 门面拒绝依赖）不能连累插件加载 —— 退回同步取一次
        ctx.logger?.debug?.('product-flow: 声明 webServer 依赖失败，退回同步取用 %o', error);
      }
    }
    if (!declared) {
      let webServer = null;
      try {
        webServer = ctx.get?.('webServer') ?? null;
      } catch (error) {
        ctx.logger?.debug?.('product-flow: 取 webServer 时抛错 %o', error);
      }
      if (webServer) {
        registerStateRoute(webServer, stateOf, bindEffect());
        registerDocRoute(webServer, docOf, bindEffect());
      }
      else ctx.logger?.debug?.('product-flow: 现在拿不到 webServer，跳过面板路由');
    }
  }
}
