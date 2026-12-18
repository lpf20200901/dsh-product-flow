/* eslint-disable */
/**
 * dsh-product-flow 的**客户端半边**：在 DSH 的 better-sidebar 里注册一个「产品进度」页签。
 *
 * ⚠️ 这个文件是**手写的、零构建的** client bundle，不是普通 ES 模块：
 *   · 它被浏览器当 **classic script** 直接执行，所以**不能有 `import` / `export`**；
 *   · 顶部必须调用 `window.__ModuleLoader__.load({ id, factory })` 向宿主注册自己；
 *   · factory 收到的 `require` 走宿主的冻结共享模块表（React/Cordis 都在基座里）；
 *   · 模块副作用只在宿主**物化**这个 factory 时才跑 —— 没被用到时这里一行都不执行。
 *
 * 面板刻意**只读**、也不轮询：它回答的是"我手上这几个项目现在处于哪一步、缺什么、市场表现如何"。
 * 数据来自宿主路由 `POST /dsh-product-flow/state`（见 `src/panel.mjs`）。
 * 指标的口径解释（为什么看下载量而不是 star）写在 `docs/design.md`。
 */

window.__ModuleLoader__.load({
  // ⚠️ id 必须是**包名**：宿主用"解析出的包名"当浏览器模块身份，写错页签会静默不出现。
  id: 'dsh-product-flow',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;

    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback } = React;
    require('react-dom'); // 渲染权在宿主，这里只是把共享模块表对齐

    const STATE_URL = '/dsh-product-flow/state';
    const DOC_URL = '/dsh-product-flow/doc';
    const PLUGIN_ID = 'dsh-product-flow';
    const STYLE_ID = 'dsh-product-flow/product-tab.css';

    // 「插件信息」卡（学 dsh-context）：插件名/版本、GitHub 仓库、插件设置入口。
    // version 必须与 package.json 一致 —— client-tests 有断言钉住。
    const PLUGIN_INFO = {
      name: 'dsh-product-flow',
      version: '1.0.0',
      github: 'lpf20200901/dsh-product-flow',
      slogan: '把「一个产品怎么从想法走到发布」摆到看板上 · 欢迎 Star ⭐',
    };

    // 注意：模板字符串里**不能出现反引号**（CSS 注释里也不行），否则提前闭合。
    const CSS = [
      '.pf-root{font-size:12px;line-height:1.6;color:var(--dsh-text,#e6e6e6);padding:8px 10px 24px;height:100%;min-height:0;box-sizing:border-box;overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable}',
      '.pf-root::-webkit-scrollbar{width:8px}',
      '.pf-root::-webkit-scrollbar-thumb{background:rgba(128,128,128,.35);border-radius:4px}',
      '.pf-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px}',
      '.pf-head h3{margin:0;font-size:13px;font-weight:600}',
      '.pf-muted{color:var(--dsh-text-muted,#9aa0a6)}',
      '.pf-btn{border:1px solid rgba(128,128,128,.35);background:transparent;color:inherit;border-radius:5px;padding:2px 8px;cursor:pointer;font-size:12px}',
      '.pf-btn[disabled]{opacity:.5;cursor:default}',
      '.pf-err{color:#e06c75;border:1px solid rgba(224,108,117,.4);border-radius:6px;padding:6px 8px;margin:6px 0}',
      '.pf-empty{border:1px dashed rgba(128,128,128,.35);border-radius:6px;padding:10px}',
      '.pf-card{border:1px solid rgba(128,128,128,.25);border-radius:8px;padding:8px 10px;margin-bottom:10px}',
      '.pf-card-toggle{display:flex;align-items:center;gap:6px;flex-wrap:wrap;width:100%;background:none;border:0;color:inherit;padding:0;text-align:left;cursor:pointer;font:inherit}',
      '.pf-caret{width:12px;flex:none;color:var(--dsh-text-muted,#9aa0a6);font-size:10px}',
      '.pf-card.pf-collapsed > :not(.pf-card-head){display:none}',
      '.pf-card-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px}',
      '.pf-name{font-weight:600}',
      '.pf-chip{border:1px solid rgba(128,128,128,.35);border-radius:999px;padding:0 7px;font-size:11px}',
      '.pf-chip-stage{background:rgba(97,175,239,.16);border-color:rgba(97,175,239,.45)}',
      '.pf-chip-idle{background:rgba(128,128,128,.16)}',
      '.pf-warn{color:#d19a66;margin:2px 0 4px}',
      '.pf-ok{color:#98c379;margin:2px 0 4px}',
      '.pf-gates{margin:2px 0 4px}',
      '.pf-gate{margin-bottom:3px}',
      '.pf-gate-title{color:#d19a66}',
      '.pf-gate-item{padding-left:10px;color:var(--dsh-text-muted,#9aa0a6)}',
      '.pf-docs{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:4px 0}',
      '.pf-dot{display:inline-flex;align-items:center;gap:3px}',
      '.pf-mark{width:8px;height:8px;border-radius:50%;display:inline-block}',
      '.pf-mark-on{background:#98c379}',
      '.pf-mark-off{background:rgba(128,128,128,.45)}',
      '.pf-metrics{border-top:1px solid rgba(128,128,128,.2);margin-top:4px;padding-top:6px}',
      '.pf-metrics-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:3px}',
      '.pf-metric-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px 14px;margin:2px 0 3px}',
      '.pf-metric{min-width:0}',
      '.pf-metric-label{display:block;font-size:11px}',
      '.pf-metric b{font-size:15px;font-weight:600}',
      '.pf-metric small{display:block;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.pf-delta{font-size:11px;margin-left:4px}',
      '.pf-delta-up{color:#98c379}',
      '.pf-delta-down{color:#e06c75}',
      '.pf-delta-flat{color:var(--dsh-text-muted,#9aa0a6)}',
      '.pf-lines{margin:2px 0 3px}',
      '.pf-line{margin:1px 0}',
      '.pf-spark{width:100%;height:40px;color:#61afef;display:block;margin:2px 0}',
      '.pf-foot{margin-top:2px}',
      '.pf-nodata{color:var(--dsh-text-muted,#9aa0a6);font-style:italic}',
      '.pf-list-inline{display:flex;gap:6px;flex-wrap:wrap}',
      '.pf-file{border:1px solid rgba(128,128,128,.25);border-radius:4px;padding:0 5px;font-size:11px}',
      '.pf-versions{margin:6px 0;border:1px solid rgba(128,128,128,.18);border-radius:6px;overflow:hidden}',
      '.pf-versions-toggle{display:flex;align-items:center;gap:6px;width:100%;background:rgba(128,128,128,.06);border:0;color:inherit;padding:4px 8px;text-align:left;cursor:pointer;font:inherit}',
      '.pf-versions-head,.pf-version-row{display:grid;grid-template-columns:64px 1fr 44px 1.5fr 1.5fr 72px 64px;gap:8px;align-items:center;padding:4px 8px;font-size:11px}',
      '.pf-versions-head.pf-versions-nopr,.pf-version-row.pf-versions-nopr{grid-template-columns:64px 1fr 44px 72px 64px}',
      '.pf-version-doc{white-space:nowrap}',
      '.pf-versions-head{background:rgba(128,128,128,.08);font-weight:600}',
      '.pf-version-row{border-top:1px solid rgba(128,128,128,.12)}',
      '.pf-version-name{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}',
      '.pf-dev{border-top:1px solid rgba(128,128,128,.2);margin-top:4px;padding-top:6px}',
      '.pf-dev-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:3px}',
      '.pf-steps{display:flex;gap:4px;flex-wrap:wrap;margin:2px 0 3px}',
      '.pf-step{border:1px solid rgba(128,128,128,.3);border-radius:999px;padding:0 7px;font-size:11px}',
      '.pf-step-done{color:#98c379;border-color:rgba(152,195,121,.5)}',
      '.pf-step-doing{color:#61afef;border-color:rgba(97,175,239,.55)}',
      '.pf-step-todo{color:var(--dsh-text-muted,#9aa0a6)}',
      '.pf-step-blocked{color:#e06c75;border-color:rgba(224,108,117,.55)}',
      '.pf-chip-btn{cursor:pointer;font:inherit;background:transparent;color:inherit}',
      '.pf-chip-btn:hover{border-color:rgba(97,175,239,.55);color:#61afef}',
      '.pf-btn-on{border-color:rgba(97,175,239,.55);color:#61afef}',
      '.pf-dot-btn{background:none;border:0;padding:0;cursor:pointer;font:inherit;color:inherit}',
      '.pf-dot-btn:hover .pf-mark-on{box-shadow:0 0 0 2px rgba(152,195,121,.35)}',
      '.pf-doc-mask{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:60;padding:24px;box-sizing:border-box}',
      '.pf-doc-modal{background:var(--dsh-bg-base,#10131c);color:var(--dsh-text,#e6e6e6);border:1px solid rgba(128,128,128,.35);border-radius:10px;width:min(900px,100%);max-height:86vh;display:flex;flex-direction:column;padding:14px 16px;box-sizing:border-box}',
      '.pf-doc-head{display:flex;align-items:center;gap:10px;margin-bottom:8px}',
      '.pf-doc-title{font-size:13px;font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pf-doc-tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px}',
      '.pf-doc-body{margin:0;flex:1;min-height:0;overflow:auto;white-space:pre-wrap;word-break:break-word;font:12px/1.65 ui-monospace,Consolas,monospace;background:rgba(128,128,128,.08);border-radius:6px;padding:10px 12px}',
      '.pf-doc-mode{display:flex;gap:4px}',
      '.pf-doc-md{white-space:normal;font:13px/1.75 var(--dsw-font-sans,system-ui,"Segoe UI",sans-serif)}',
      '.pf-doc-md h1,.pf-doc-md h2,.pf-doc-md h3,.pf-doc-md h4,.pf-doc-md h5,.pf-doc-md h6{margin:.9em 0 .4em;line-height:1.35}',
      '.pf-doc-md h1{font-size:1.45em}.pf-doc-md h2{font-size:1.25em}.pf-doc-md h3{font-size:1.1em}',
      '.pf-doc-md h1:first-child,.pf-doc-md h2:first-child,.pf-doc-md p:first-child{margin-top:0}',
      '.pf-doc-md p{margin:.5em 0}',
      '.pf-doc-md ul,.pf-doc-md ol{margin:.4em 0;padding-left:1.4em}',
      '.pf-doc-md li{margin:.2em 0}',
      '.pf-doc-md code{font-family:ui-monospace,Consolas,monospace;font-size:.92em;background:rgba(128,128,128,.16);padding:1px 4px;border-radius:4px}',
      '.pf-doc-md pre.pf-md-code{background:rgba(0,0,0,.28);border:1px solid rgba(128,128,128,.25);border-radius:6px;padding:8px 10px;overflow:auto}',
      '.pf-doc-md pre.pf-md-code code{background:none;padding:0}',
      '.pf-doc-md blockquote{margin:.5em 0;padding:.2em .8em;border-left:3px solid rgba(128,128,128,.5);opacity:.9}',
      '.pf-doc-md a{color:var(--dsw-alias-brand-primary,#4da3ff)}',
      '.pf-md-tablewrap{overflow:auto}',
      '.pf-md-table{border-collapse:collapse;margin:.5em 0;font-size:.95em}',
      '.pf-md-table th,.pf-md-table td{border:1px solid rgba(128,128,128,.3);padding:4px 8px;text-align:left;vertical-align:top}',
      '.pf-doc-md hr{border:0;border-top:1px solid rgba(128,128,128,.3);margin:1em 0}',
      '.pf-info{margin-top:14px;border:1px solid rgba(128,128,128,.28);border-radius:10px;background:rgba(128,128,128,.08);padding:9px 11px}',
      '.pf-info-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:4px}',
      '.pf-info-title{font-weight:600}',
      '.pf-info-slogan{color:var(--dsw-alias-brand-primary,#4da3ff);font-size:12px;text-decoration:none}',
      '.pf-info-slogan:hover{text-decoration:underline}',
      '.pf-info-row{display:flex;align-items:baseline;gap:10px;padding:2px 0;color:inherit;text-decoration:none;cursor:pointer;background:transparent;border:0;font:inherit;text-align:left}',
      '.pf-info-row:hover .pf-info-value{text-decoration:underline}',
      '.pf-info-label{width:64px;flex:none;color:var(--dsh-text-muted,#9aa0a6)}',
      '.pf-info-value{word-break:break-all}',
      '.pf-info-btn{width:100%}',
    ].join('\n');

    let styleInjected = false;

    /**
     * 面板里**不显示带用户名的绝对路径**（截图会泄露）：家目录折成 `~`，
     * 其余只留最后两段并加前缀 `…`。目的是"够定位"，不是"完整路径"。
     */
    function shortPath(value) {
      if (typeof value !== 'string' || !value) return '';
      const normalized = value.replace(/\\/g, '/');
      const home = normalized.match(/^[A-Za-z]:\/Users\/[^/]+/i) || normalized.match(/^[A-Za-z]:\/Documents and Settings\/[^/]+/i);
      if (home) return '~' + normalized.slice(home[0].length);
      const parts = normalized.split('/').filter(Boolean);
      if (parts.length <= 2) return value;
      return '…/' + parts.slice(-2).join('/');
    }
    /** 样式只注入一次（宿主可能物化多个实例，靠 STYLE_ID 去重）。 */
    function ensureStyles() {
      styleInjected = true;
      try {
        if (typeof document === 'undefined') return;
        if (document.querySelector('style[data-plugin-css=' + JSON.stringify(STYLE_ID) + ']') !== null) return;
        const tag = document.createElement('style');
        tag.dataset.plugin = PLUGIN_ID;
        tag.dataset.pluginCss = STYLE_ID;
        tag.textContent = CSS;
        document.head.appendChild(tag);
      } catch (error) {
        // 样式注入失败不该让页签打不开
        console.error('[dsh-product-flow] 注入样式失败', error);
      }
    }

    /* ------------------------------------------------------------ 取数 */

    /**
     * workspace 从 `props.scope.cwd` 来（better-sidebar 的 `SessionScope`）；
     * 拿不到就发一次不带 workspace 的请求，宿主会退回进程 cwd 并在响应里回权威的 projectsRoot。
     */
    function requestState(workspace) {
      const body = workspace ? { workspace } : {};
      return fetch(STATE_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }).then(async (res) => {
        let data = null;
        try {
          data = await res.json();
        } catch {
          data = null;
        }
        if (!res.ok) throw new Error((data && data.error) || 'HTTP ' + res.status);
        if (!data || typeof data !== 'object') throw new Error('宿主返回的不是 JSON 对象');
        if (data.ok === false) throw new Error(data.error || '宿主报告读取失败');
        return data;
      });
    }

    function requestDoc(workspace, slug, file) {
      const body = workspace ? { workspace, slug, file } : { slug, file };
      return fetch(DOC_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }).then(async (res) => {
        let data = null;
        try {
          data = await res.json();
        } catch {
          data = null;
        }
        if (!res.ok) throw new Error((data && data.error) || 'HTTP ' + res.status);
        if (!data || data.ok === false) throw new Error((data && data.error) || '读取文档失败');
        return data;
      });
    }

    /* ------------------------------------------------------------ 渲染片段 */

    function docDot(label, on, onClick) {
      const mark = h('i', { className: 'pf-mark ' + (on ? 'pf-mark-on' : 'pf-mark-off') });
      const text = h('span', { className: on ? '' : 'pf-muted' }, label);
      if (on && typeof onClick === 'function') {
        return h(
          'button',
          { type: 'button', className: 'pf-dot pf-dot-btn', key: 'doc:' + label, title: '查看 ' + label + ' 文档', onClick },
          mark,
          text,
        );
      }
      return h('span', { className: 'pf-dot', key: 'doc:' + label }, mark, text);
    }

    function formatNumber(value) {
      if (typeof value !== 'number' || !isFinite(value)) return '—';
      return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    }

    function signed(value) {
      if (typeof value !== 'number' || !isFinite(value)) return '—';
      return (value > 0 ? '+' : '') + formatNumber(value);
    }

    function deltaNode(value) {
      if (typeof value !== 'number' || !isFinite(value)) return null;
      const tone = value > 0 ? 'pf-delta-up' : value < 0 ? 'pf-delta-down' : 'pf-delta-flat';
      return h('span', { className: 'pf-delta ' + tone }, signed(value));
    }

    /** 一格指标：数值 + 环比 + 一行口径说明。 */
    function metricItem(label, value, delta, detail) {
      return h(
        'div',
        { className: 'pf-metric', key: 'metric:' + label },
        h('span', { className: 'pf-metric-label pf-muted' }, label),
        h('div', null, h('b', null, formatNumber(value)), deltaNode(delta)),
        detail ? h('small', { className: 'pf-muted' }, detail) : null,
      );
    }

    /** 分版本取包：只展开前 4 个版本，其余只报个数与合计，避免面板被版本表淹没。 */
    function versionDownloads(rows) {
      const list = Array.isArray(rows) ? rows : [];
      if (list.length === 0) return h('div', { className: 'pf-line pf-muted' }, '分版本：暂无数据');
      const shown = list.slice(0, 4);
      const rest = list.slice(4);
      const restDownloads = rest.reduce((sum, row) => sum + (Number(row.downloads) || 0), 0);
      return h(
        'div',
        { className: 'pf-line' },
        h('span', { className: 'pf-muted' }, '分版本：'),
        shown.map((row, index) =>
          h(
            'span',
            { key: 'version:' + row.version },
            (index ? ' · ' : '') + row.version + ' ' + formatNumber(row.downloads),
            deltaNode(row.delta),
          ),
        ),
        rest.length ? h('span', { className: 'pf-muted' }, ' · 其余 ' + rest.length + ' 个共 ' + formatNumber(restDownloads)) : null,
      );
    }

    /**
     * 迷你曲线：只画"累计取包"这一条。
     * 值的跨度可能是 0（只有一个快照或一直没变），那时把线放中间，别除零。
     */
    function sparkline(series, width = 220, height = 40) {
      const values = (Array.isArray(series) ? series : []).map((p) => Number(p && p.downloadsTotal) || 0);
      if (values.length === 0) return h('div', { className: 'pf-nodata' }, '暂无曲线');
      const max = Math.max.apply(null, values);
      const min = Math.min.apply(null, values);
      const span = max - min;
      const points = values.map((value, index) => {
        const x = values.length > 1 ? (index * width) / (values.length - 1) : width / 2;
        const y = span === 0 ? height / 2 : height - 4 - ((value - min) / span) * (height - 8);
        return [x, y];
      });
      const polyline = points.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
      const last = points[points.length - 1];
      return h(
        'svg',
        { className: 'pf-spark', viewBox: '0 0 ' + width + ' ' + height, preserveAspectRatio: 'none', role: 'img' },
        h('polyline', { points: polyline, fill: 'none', stroke: 'currentColor', strokeWidth: '2', strokeLinejoin: 'round' }),
        values.length > 1 ? null : h('circle', { cx: last[0], cy: last[1], r: 3, fill: 'currentColor' }),
      );
    }

    /** 本地开发进度：版本、步骤、当前问题；数据来自 tools/bin/dev-progress.mjs。 */
    function devProgressBlock(dev) {
      if (!dev || !dev.available) return null;
      const steps = Array.isArray(dev.steps) ? dev.steps : [];
      const issues = Array.isArray(dev.issues) ? dev.issues : [];
      const stageText = {
        idle: '没有进行中的开发',
        designing: '设计 / 变更说明',
        implementing: '实现中',
        released: '已发布',
      };
      const stepText = { done: '已完成', doing: '进行中', todo: '待做', blocked: '阻塞', unknown: '未验证' };
      return h(
        'div',
        { className: 'pf-dev' },
        h(
          'div',
          { className: 'pf-dev-head' },
          h('b', null, '本地开发'),
          h('span', { className: 'pf-muted' }, (dev.version || '—') + ' · ' + (stageText[dev.stage] || dev.stage || '未知')),
        ),
        h(
          'div',
          { className: 'pf-steps' },
          steps.map((step) =>
            h(
              'span',
              { className: 'pf-step pf-step-' + (step.status || 'unknown'), key: 'dev-step:' + step.id },
              step.label + '：' + (stepText[step.status] || step.status),
            ),
          ),
        ),
        dev.lastCommit
          ? h('div', { className: 'pf-line pf-muted' }, '最后提交：' + (dev.lastCommit.subject || '—') + (dev.lastCommit.date ? ' · ' + String(dev.lastCommit.date).slice(0, 10) : ''))
          : null,
        dev.branch || dev.head
          ? h('div', { className: 'pf-line pf-muted' }, '分支：' + (dev.branch || '—') + (dev.head ? ' @ ' + dev.head : ''))
          : null,
        issues.length
          ? h(
              'div',
              { className: 'pf-lines' },
              issues.slice(0, 5).map((issue, index) =>
                h('div', { className: 'pf-line ' + (issue.severity === 'error' ? 'pf-warn' : 'pf-muted'), key: 'dev-issue:' + index }, '· ' + issue.text),
              ),
            )
          : h('div', { className: 'pf-ok' }, '当前没有需要处理的阻塞项'),
      );
    }

    function versionTable(rows, defaultOpen, docs, onOpenDocs) {
      rows = Array.isArray(rows) ? rows : [];
      if (!rows.length) return null;
      // 市场 PR / 推荐目录 PR 这两列的数据来自本机的 tools/bin/product-pr-status.mjs，
      // 别人的机器上没有这份文件；没有数据时不摆两列空「—」，否则用户会以为是自己哪里坏了。
      const withPrs = rows.some((row) => Array.isArray(row.prs) && row.prs.length > 0);
      const prOf = (row, label) =>
        (row.prs || []).find((p) => p && typeof p.label === 'string' && p.label.indexOf(label) >= 0) || null;
      const prCell = (p) => {
        if (!p) return '—';
        const state = p.merged ? '已合并' : p.state === 'closed' ? '已关闭' : '待合并';
        const checks = p.checks && Number.isFinite(p.checks.total) ? '，CI ' + (p.checks.success || 0) + '/' + p.checks.total : '';
        return '#' + p.number + ' ' + state + checks;
      };
      const localCell = (row) => {
        if (row.state === 'developing') return '开发中' + (row.dirty ? '（有未提交）' : '');
        if (row.state === 'released') return '已发布' + (row.dirty ? '（有未提交）' : '');
        return '未发布';
      };
      const dateCell = (row) => (row.publishedAt ? String(row.publishedAt).slice(0, 10) : '—');
      // 文档目录名照 readDocs 的原样（通常是 `v1.3.4`），**不能**拿版本表里去掉 v 的 row.version 去拼：
      // 那样得到 releases/1.3.4/… → 服务端只认 releases/v1.3.4/… → 「文档不存在」。
      const releaseOf = (row) => {
        const releases = docs && Array.isArray(docs.releases) ? docs.releases : [];
        const hit = releases.find((release) => release.version === row.version || release.version === 'v' + row.version);
        return hit && Array.isArray(hit.files) && hit.files.length ? hit : null;
      };
      const rowClass = 'pf-version-row' + (withPrs ? '' : ' pf-versions-nopr');
      return h(
        'details',
        { className: 'pf-versions', open: defaultOpen === true },
        h(
          'summary',
          { className: 'pf-versions-toggle' },
          h('span', null, '版本 ' + rows.length + ' 个'),
        ),
        h(
          'div',
          { className: 'pf-versions-body' },
          h(
            'div',
            { className: 'pf-versions-head' + (withPrs ? '' : ' pf-versions-nopr') },
            h('span', null, '版本'),
            h('span', null, '本地'),
            h('span', null, '发布'),
            withPrs ? h('span', null, '市场 PR') : null,
            withPrs ? h('span', null, '推荐目录 PR') : null,
            h('span', null, '发布日'),
            h('span', null, '文档'),
          ),
          rows.map((row) => {
            const docRelease = releaseOf(row);
            const docFiles = docRelease ? docRelease.files : null;
            return h(
              'div',
              { className: rowClass, key: row.version },
              h('span', { className: 'pf-version-name' }, row.version),
              h('span', null, localCell(row)),
              h('span', null, row.release ? '✓' : '—'),
              withPrs ? h('span', null, prCell(prOf(row, '市场'))) : null,
              withPrs ? h('span', null, prCell(prOf(row, '推荐'))) : null,
              h('span', null, dateCell(row)),
              h('span', { className: 'pf-version-doc' }, docFiles
                ? h('button', {
                    type: 'button',
                    className: 'pf-chip pf-chip-btn',
                    title: '查看 ' + row.version + ' 的文档',
                    onClick: () => typeof onOpenDocs === 'function' && onOpenDocs({ version: docRelease.version, files: docFiles }),
                  }, '文档 ' + docFiles.length)
                : '—'),
            );
          }),
          withPrs
            ? null
            : h(
                'div',
                { className: 'pf-line pf-muted' },
                '这台机器上没有 PR 状态数据（需要 tools/bin/product-pr-status.mjs 采集），所以不显示 PR 两列。',
              ),
        ),
      );
    }

    function ProjectCard(props) {
      const project = props.project || {};
      const [open, setOpen] = useState(props.defaultOpen !== false);
      const metrics = project.metrics || {};
      const latest = metrics.latest || {};
      const previous = metrics.previous || null;
      const delta = metrics.delta || {};
      const gitee = latest.gitee || {};
      const versions = Array.isArray(latest.downloadsByVersion) ? latest.downloadsByVersion : [];
      const errors = Array.isArray(latest.errors) ? latest.errors : [];
      const comparatorRow = latest.comparators && latest.comparators['dsh-better-sidebar'];
      const comparatorWeek = comparatorRow && Number.isFinite(comparatorRow.lastWeek) ? comparatorRow.lastWeek : null;
      const openGates = Array.isArray(project.openGates) ? project.openGates : [];
      const chips = [];
      chips.push(
        h(
          'span',
          { className: 'pf-chip pf-chip-stage' + (project.stage === 'idle' ? ' pf-chip-idle' : ''), key: 'stage' },
          project.stageLabel || '未知',
        ),
      );
      if (project.current) chips.push(h('span', { className: 'pf-chip', key: 'cur' }, project.current));

      return h(
        'div',
        { className: 'pf-card' + (open ? '' : ' pf-collapsed'), key: project.slug },
        h(
          'button',
          {
            className: 'pf-card-head pf-card-toggle',
            type: 'button',
            onClick: () => setOpen((value) => !value),
            'aria-expanded': open,
          },
          h('span', { className: 'pf-caret' }, open ? '▾' : '▸'),
          h('span', { className: 'pf-name' }, project.name || project.slug),
          chips,
        ),
        project.flowOk === false ? h('div', { className: 'pf-warn' }, project.flowError || 'flow.json 读不到') : null,
        project.stage === 'idle'
          ? h('div', { className: 'pf-muted' }, '当前没有进行中的版本（flow.json 里 stage=idle、current=null）；下面的「闸门」是下一个版本启动前还缺的检查项。')
          : null,
        openGates.length
          ? h(
              'div',
              { className: 'pf-gates' },
              openGates.map((gate) =>
                h(
                  'div',
                  { className: 'pf-gate', key: gate.stage },
                  h('div', { className: 'pf-gate-title' }, '闸门「' + (gate.label || gate.stage) + '」未通过（缺 ' + gate.missing.length + ' 项）'),
                  gate.missing.slice(0, 3).map((item, index) => h('div', { className: 'pf-gate-item', key: index }, '· ' + item)),
                  gate.missing.length > 3 ? h('div', { className: 'pf-gate-item' }, '… 还有 ' + (gate.missing.length - 3) + ' 项') : null,
                ),
              ),
            )
          : h('div', { className: 'pf-ok' }, '闸门没有未通过的项'),
        devProgressBlock(project.devProgress),
        h(
          'div',
          { className: 'pf-docs' },
          docDot('立项', !!(project.docs && project.docs.vision), props.onOpenDoc ? () => props.onOpenDoc(project, '立项', ['vision.md']) : null),
          docDot('需求池', !!(project.docs && project.docs.backlog), props.onOpenDoc ? () => props.onOpenDoc(project, '需求池', ['backlog.md']) : null),
          docDot('决策', !!(project.docs && project.docs.decisions), props.onOpenDoc ? () => props.onOpenDoc(project, '决策', ['DECISIONS.md']) : null),
          versionTable(
            project.versions,
            project.versionsOpen === true,
            project.docs,
            props.onOpenDoc ? (release) => props.onOpenDoc(
              project,
              release.version + ' 文档',
              release.files.map((file) => 'releases/' + release.version + '/' + file),
            ) : null,
          ),
        ),
        metrics.available
          ? h(
              'div',
              { className: 'pf-metrics' },
              h(
                'div',
                { className: 'pf-metrics-head' },
                h('b', null, '市场指标'),
                h('span', { className: 'pf-muted' }, '快照 ' + metrics.points + ' 条 · 最近 ' + (latest.date || '—')),
              ),
              h(
                'div',
                { className: 'pf-metric-grid' },
                metricItem(
                  '累计取包',
                  latest.downloadsTotal,
                  delta.downloadsTotal,
                  'GitHub ' + formatNumber(latest.downloadsGithub) + ' + Gitee ' + formatNumber(latest.downloadsGitee),
                ),
                metricItem(
                  '最新版取包',
                  latest.downloadsLatest,
                  delta.downloadsLatest,
                  (latest.latestVersion || '—') + (previous ? ' · 较 ' + previous.date : ' · 首条快照'),
                ),
                metricItem(
                  'npm 周下载',
                  latest.npmLastWeek,
                  delta.npmLastWeek,
                  '昨日 ' + formatNumber(latest.npmLastDay) + ' · 30 天 ' + formatNumber(latest.npmLastMonth) + ' · latest ' + (latest.npmVersion || '—'),
                ),
                metricItem(
                  'GitHub star',
                  latest.stars,
                  delta.stars,
                  'forks ' + formatNumber(latest.forks) + ' · issues ' + formatNumber(latest.issues),
                ),
                metricItem(
                  'Gitee 取包',
                  latest.downloadsGitee,
                  delta.downloadsGitee,
                  'stars ' + formatNumber(gitee.stars) + ' · forks ' + formatNumber(gitee.forks),
                ),
              ),
              h(
                'div',
                { className: 'pf-lines' },
                versionDownloads(versions),
                comparatorWeek !== null
                  ? h('div', { className: 'pf-line pf-muted' }, '对比 dsh-better-sidebar 周下载 ' + formatNumber(comparatorWeek))
                  : null,
                latest.marketPin ? h('div', { className: 'pf-line pf-muted' }, '市场条目固定版本 ' + latest.marketPin) : null,
                errors.length ? h('div', { className: 'pf-line pf-warn' }, '采集失败：' + errors.join('；')) : null,
              ),
              sparkline(metrics.series),
              h('div', { className: 'pf-muted pf-foot' }, '折线为累计取包'),
            )
          : h('div', { className: 'pf-muted pf-foot' }, '指标：' + (metrics.reason || '暂无')),
      );
    }

    function EmptyState(props) {
      return h(
        'div',
        { className: 'pf-empty' },
        h('div', null, '在 ' + shortPath(props.projectsRoot) + ' 下没找到受管理的项目。'),
        h('div', { className: 'pf-muted' }, '一个项目只要有一个 docs/product/flow.json 就会被这里发现（两层目录内）。'),
        h('div', { className: 'pf-muted' }, '指标曲线来自 ' + (shortPath(props.metricsRoot) || 'metrics') + '/<项目名>/history.jsonl：装 dsh-product-insight 自动采集，或自备同格式快照。'),
      );
    }

    /* ------------------------------------------------------------ 页签组件 */

    function pluginInfoCard(onOpen) {
      var repo = 'https://github.com/' + PLUGIN_INFO.github;
      var row = function (key, label, value, href, title) {
        return h('a', {
          key: key, className: 'pf-info-row', href: href, target: '_blank', rel: 'noreferrer', title: title || '',
        }, [
          h('span', { key: 'l', className: 'pf-info-label' }, label),
          h('span', { key: 'v', className: 'pf-info-value' }, value),
        ]);
      };
      return h('div', { key: 'plugininfo', className: 'pf-info' }, [
        h('div', { key: 'h', className: 'pf-info-head' }, [
          h('span', { key: 't', className: 'pf-info-title' }, '插件信息'),
          h('a', { key: 's', className: 'pf-info-slogan', href: repo, target: '_blank', rel: 'noreferrer' }, PLUGIN_INFO.slogan),
        ]),
        row('name', '插件', PLUGIN_INFO.name + ' (v' + PLUGIN_INFO.version + ')', repo + '#readme', '到 GitHub 看这个插件'),
        row('gh', 'GitHub', PLUGIN_INFO.github, repo, PLUGIN_INFO.github),
        h('button', {
          key: 'set', type: 'button', className: 'pf-info-row pf-info-btn',
          onClick: function () { if (typeof onOpen === 'function') onOpen(PLUGIN_INFO.name); },
        }, [
          h('span', { key: 'l', className: 'pf-info-label' }, '插件设置'),
          h('span', { key: 'v', className: 'pf-info-value' }, '打开插件设置'),
        ]),
      ]);
    }

    function ProductPanel(props) {
      const scope = (props && props.scope) || {};
      const cwd = typeof scope.cwd === 'string' && scope.cwd ? scope.cwd : null;

      const [state, setState] = useState(null);
      const [error, setError] = useState(null);
      const [busy, setBusy] = useState(false);
      const [workspace, setWorkspace] = useState(cwd);
      const [docView, setDocView] = useState(null);

      const loadDoc = useCallback((slug, file) => {
        setDocView((prev) => (prev ? { ...prev, file, loading: true, error: null, text: null } : prev));
        requestDoc(workspace, slug, file)
          .then((data) => {
            setDocView((prev) => (prev && prev.slug === slug && prev.file === file
              ? { ...prev, text: data.content, loading: false } : prev));
          })
          .catch((err) => {
            setDocView((prev) => (prev && prev.slug === slug && prev.file === file
              ? { ...prev, error: err && err.message ? err.message : String(err), loading: false, text: null } : prev));
          });
      }, [workspace]);

      const openDocs = useCallback((project, suffix, files) => {
        const list = Array.isArray(files) ? files.filter(Boolean) : [];
        if (!list.length) return;
        setDocView({
          slug: project.slug,
          title: project.slug + ' · ' + suffix,
          files: list,
          file: list[0],
          text: null,
          error: null,
          loading: true,
        });
        loadDoc(project.slug, list[0]);
      }, [loadDoc]);

      const load = useCallback((ws) => {
        setBusy(true);
        requestState(ws)
          .then((data) => {
            setState(data);
            setError(null);
            // 宿主回的 projectsRoot 才是权威；只在真的变了时才 set，避免多打一次请求
            if (!ws && typeof data.projectsRoot === 'string' && data.projectsRoot) {
              setWorkspace((prev) => (prev === data.projectsRoot ? prev : data.projectsRoot));
            }
          })
          .catch((err) => setError(err && err.message ? err.message : String(err)))
          .then(() => setBusy(false));
      }, []);

      // 挂载时拉一次；不轮询 —— 这是"看一下"的面板，不是监控台
      useEffect(() => {
        ensureStyles();
        load(workspace);
      }, [workspace]);

      // 会话切了工作区时 scope.cwd 会变，而 workspace 是只取一次的旧值 → 跟着换
      useEffect(() => {
        if (cwd && cwd !== workspace) setWorkspace(cwd);
      }, [cwd]);

      const projects = (state && state.projects) || [];
      return h(
        'div',
        { className: 'pf-root' },
        h(
          'div',
          { className: 'pf-head' },
          h('h3', null, '产品进度'),
          h('span', { className: 'pf-muted' }, state ? '项目 ' + projects.length + ' 个' : '读取中…'),
          h('button', { className: 'pf-btn', onClick: () => load(workspace), disabled: busy }, busy ? '刷新中' : '刷新'),
        ),
        error ? h('div', { className: 'pf-err' }, error) : null,
        state && projects.length === 0
          ? h(EmptyState, { projectsRoot: state.projectsRoot, metricsRoot: state.metricsRoot })
          : projects.map((project, index) => h(ProjectCard, { project, key: project.slug, defaultOpen: index === 0, onOpenDoc: openDocs })),
        pluginInfoCard(props && props.openSettings),
        docView ? h(DocModal, {
          view: docView,
          onClose: () => setDocView(null),
          onPick: (file) => loadDoc(docView.slug, file),
        }) : null,
      );
    }

    /* ------------------------------------------------------------ Markdown 阅读模式 */
    // 文档是本地可信文件，但仍然先转义再拼 HTML（防手滑写出标签当代码）。
    // 只做 README / docs/product 里真的用到的语法：标题、段落、列表、引用、代码块、行内代码、链接、表格、分隔线。
    function mdEscape(text) {
      return String(text == null ? '' : text)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function mdInline(text) {
      const codes = [];
      let out = String(text).replace(/`([^`]+)`/g, (m, c) => {
        codes.push('<code>' + c + '</code>');
        return '\u0000' + (codes.length - 1) + '\u0000';
      });
      out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, href) => {
        if (!/^https?:\/\//i.test(href)) return label;
        return '<a href="' + href + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
      });
      out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
      out = out.replace(/\u0000(\d+)\u0000/g, (m, i) => codes[Number(i)] || '');
      return out;
    }
    function mdToHtml(source) {
      const lines = String(source == null ? '' : source).replace(/\r\n?/g, '\n').split('\n');
      const html = [];
      const blank = (s) => /^\s*$/.test(s);
      const listRe = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
      const isTableStart = (idx) => idx + 1 < lines.length && lines[idx].indexOf('|') >= 0 &&
        /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(lines[idx + 1]);
      let i = 0;
      while (i < lines.length) {
        const line = lines[i];
        if (blank(line)) { i += 1; continue; }
        if (/^\s*```/.test(line)) {
          const lang = line.trim().slice(3).trim();
          const buf = [];
          i += 1;
          while (i < lines.length && !/^\s*```/.test(lines[i])) { buf.push(lines[i]); i += 1; }
          if (i < lines.length) i += 1;
          html.push('<pre class="pf-md-code"><code' + (lang ? ' data-lang="' + mdEscape(lang) + '"' : '') + '>' +
            mdEscape(buf.join('\n')) + '</code></pre>');
          continue;
        }
        const head = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
        if (head) {
          const level = head[1].length;
          html.push('<h' + level + '>' + mdInline(mdEscape(head[2])) + '</h' + level + '>');
          i += 1;
          continue;
        }
        if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { html.push('<hr>'); i += 1; continue; }
        if (isTableStart(i)) {
          const split = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
          const headCells = split(line);
          i += 2;
          const rows = [];
          while (i < lines.length && lines[i].indexOf('|') >= 0 && !blank(lines[i])) { rows.push(split(lines[i])); i += 1; }
          html.push('<div class="pf-md-tablewrap"><table class="pf-md-table"><thead><tr>' +
            headCells.map((c) => '<th>' + mdInline(mdEscape(c)) + '</th>').join('') + '</tr></thead><tbody>' +
            rows.map((r) => '<tr>' + r.map((c) => '<td>' + mdInline(mdEscape(c)) + '</td>').join('') + '</tr>').join('') +
            '</tbody></table></div>');
          continue;
        }
        if (/^\s{0,3}>\s?/.test(line)) {
          const buf = [];
          while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^\s{0,3}>\s?/, '')); i += 1; }
          html.push('<blockquote>' + mdInline(mdEscape(buf.join(' '))) + '</blockquote>');
          continue;
        }
        if (listRe.test(line)) {
          const ordered = /^\s*\d/.test(line);
          const items = [];
          while (i < lines.length) {
            const m = lines[i].match(listRe);
            if (!m || (/^\s*\d/.test(lines[i]) !== ordered)) break;
            let text = m[3];
            i += 1;
            while (i < lines.length && !blank(lines[i]) && !listRe.test(lines[i]) &&
              !/^\s{0,3}#{1,6}\s/.test(lines[i]) && !/^\s*```/.test(lines[i])) {
              text += ' ' + lines[i].trim();
              i += 1;
            }
            items.push('<li>' + mdInline(mdEscape(text)) + '</li>');
          }
          const tagName = ordered ? 'ol' : 'ul';
          html.push('<' + tagName + '>' + items.join('') + '</' + tagName + '>');
          continue;
        }
        const buf = [];
        while (i < lines.length && !blank(lines[i]) && !/^\s*```/.test(lines[i]) && !/^\s{0,3}#{1,6}\s/.test(lines[i]) &&
          !/^\s{0,3}>\s?/.test(lines[i]) && !listRe.test(lines[i]) && !isTableStart(i) &&
          !/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(lines[i])) {
          buf.push(lines[i].trim());
          i += 1;
        }
        if (!buf.length) { i += 1; continue; }
        html.push('<p>' + mdInline(mdEscape(buf.join(' '))) + '</p>');
      }
      return html.join('');
    }

    function DocModal(props) {
      const [mode, setMode] = useState('read');
      const view = props.view;
      if (!view) return null;
      return h(
        'div',
        {
          className: 'pf-doc-mask',
          role: 'presentation',
          onClick: (event) => { if (event.target === event.currentTarget) props.onClose(); },
        },
        h('div', { className: 'pf-doc-modal', role: 'dialog', 'aria-label': '文档预览' }, [
          h('div', { key: 'h', className: 'pf-doc-head' }, [
            h('div', { key: 't', className: 'pf-doc-title' }, view.title),
            h('div', { key: 'mode', className: 'pf-doc-mode' }, [
              h('button', { key: 'read', type: 'button', className: 'pf-btn' + (mode === 'read' ? ' pf-btn-on' : ''), 'aria-pressed': mode === 'read', onClick: () => setMode('read') }, '阅读'),
              h('button', { key: 'raw', type: 'button', className: 'pf-btn' + (mode === 'raw' ? ' pf-btn-on' : ''), 'aria-pressed': mode === 'raw', onClick: () => setMode('raw') }, '源码'),
            ]),
            h('button', { key: 'x', type: 'button', className: 'pf-btn', onClick: props.onClose }, '关闭'),
          ]),
          view.files.length > 1
            ? h('div', { key: 'tabs', className: 'pf-doc-tabs' }, view.files.map((file) => h('button', {
                key: file,
                type: 'button',
                className: 'pf-btn' + (file === view.file ? ' pf-btn-on' : ''),
                onClick: () => props.onPick(file),
              }, file.split('/').pop())))
            : null,
          view.loading ? h('div', { key: 'l', className: 'pf-muted' }, '读取中…') : null,
          view.error ? h('div', { key: 'e', className: 'pf-err' }, view.error) : null,
          view.text != null
            ? (mode === 'read'
                ? h('div', { key: 'c', className: 'pf-doc-body pf-doc-md', dangerouslySetInnerHTML: { __html: mdToHtml(view.text) } })
                : h('pre', { key: 'c', className: 'pf-doc-body' }, view.text))
            : null,
        ]),
      );
    }

    /* ------------------------------------------------------------ 注册 */

    /**
     * ⚠️ **不能**声明 `inject: ['betterSidebar']`：客户端 inject 只接受字符串数组、没有可选依赖，
     * 硬依赖在**没装 better-sidebar** 的机器上会让条目永远 pending，而 web boot 把 pending
     * 当失败 → 整个界面起不来（dsh-memory-delta 2026-09-30 实测踩到，直接进安全模式）。
     *
     * 改成运行时可选查找：优先 `ctx.inject([...], cb)` 等服务出现，门面上没有 inject
     * 就退回有界轮询（40 × 300ms）。读取 `.inject` 本身可能抛（动态包门面不给这个动词），
     * 所以那一步也在 try 里；轮询里的注册可能落在已释放的 fiber 上，同样收口。
     */
    function pickSidebar(ctx) {
      try {
        const svc = typeof ctx?.get === 'function' ? ctx.get('betterSidebar') : null;
        return svc && typeof svc.registerTab === 'function' ? svc : null;
      } catch {
        return null;
      }
    }

    function registerProductTab(owner, sidebar) {
      const openSettings = (name) => {
        try {
          const nav = typeof owner.get === 'function' ? owner.get('pluginNavigation') : null;
          if (nav && typeof nav.openBundle === 'function') { nav.openBundle(name); return true; }
        } catch (error) { /* 门面不给这个服务时静默 */ }
        return false;
      };
      owner.effect(() =>
        sidebar.registerTab({
          id: 'dsh-product-flow:products',
          title: '产品进度',
          description: '产品进度状态与市场指标：阶段、闸门、文档齐备度、取包与 star 曲线',
          order: 61,
          single: true,
          component: (props) => h(ProductPanel, Object.assign({}, props, { openSettings })),
        }),
      );
    }

    function pollForSidebar(ctx, attempt) {
      try {
        const svc = pickSidebar(ctx);
        if (svc) {
          registerProductTab(ctx, svc);
          return;
        }
      } catch {
        return; // 这条 ctx 已经没法注册了（fiber 被释放），别再排下一次
      }
      if (attempt >= 40 || typeof setTimeout !== 'function') return;
      setTimeout(() => pollForSidebar(ctx, attempt + 1), 300);
    }

    function apply(ctx) {
      const ready = pickSidebar(ctx);
      if (ready) {
        registerProductTab(ctx, ready);
        return;
      }
      let inject = null;
      try {
        if (typeof ctx?.inject === 'function') inject = ctx.inject.bind(ctx);
      } catch {
        inject = null;
      }
      if (inject) {
        try {
          inject(['betterSidebar'], (child) => {
            const svc = pickSidebar(child) || pickSidebar(ctx);
            if (svc) registerProductTab(child && typeof child.effect === 'function' ? child : ctx, svc);
          });
          return;
        } catch {
          // 门面拒绝注入 → 落到轮询（老宿主 / 桩环境）
        }
      }
      pollForSidebar(ctx, 0);
    }

    exports.apply = apply;
    // 给测试用的额外出口（宿主只认 apply，其余导出无害）
    exports.ProductPanel = ProductPanel;
    exports.EmptyState = EmptyState;
    exports.shortPath = shortPath;
    exports.ProjectCard = ProjectCard;
    exports.sparkline = sparkline;
    exports.ensureStyles = ensureStyles;
    exports.__pollForSidebar = pollForSidebar;
    return module.exports;
  },
});
