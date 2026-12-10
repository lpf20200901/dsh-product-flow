# 设计说明：dsh-product-flow

> 这份文档解释**为什么这样做**。改动实现前先读它；结论性的"不再讨论"清单在最后。

## 一、三层分工：知识 / 状态 / 视图

| 层 | 载体 | 谁维护 | 为什么放这里 |
| --- | --- | --- | --- |
| **知识**（流程怎么走） | 全局技能 `product-flow` / `product-propose` / `product-retro`… | 我（模型），随技能迭代 | 技能是"按需加载"的，平时不占每轮上下文；改流程不用改代码 |
| **状态**（这个版本到哪了） | 项目仓库里的 `docs/product/*` | 人和模型一起，随提交走 | 状态必须跟代码绑定、可评审、可回滚；放插件私有目录会与代码脱节 |
| **视图**（一屏看见） | 本插件（宿主聚合 + 只读面板） | 代码 | 只有"重复查询 + 汇总"值得写成插件 |

反面教材是 dsh-memory-delta 自己的历史：我们其实**早就有**三份技能（`opensource-dev` / `opensource-release` / `retrospective`），
但流程里没有入口，于是它们只是"事后沉淀"。这次的修正不是再写第四份文档，而是给流程一个**每次都会经过的入口**。

## 二、状态真相源：`docs/product/flow.json`（v0）

```jsonc
{
  "schema": "product-flow/v0",
  "project": "dsh-memory-delta",
  "current": null,            // 当前在做的版本，没有就是 null
  "stage": "idle",            // idle / propose / design / build / verify / release / retro / released
  "gates": {                  // 只记"没通过"的闸门；没有条目 = 都过了
    "propose": { "passed": false, "missing": ["01-变更说明.md 待用户定稿"] }
  },
  "history": [{ "version": "v1.3.4", "stage": "released", "note": "四渠道已发布" }],
  "updatedAt": "2026-10-15"
}
```

设计要点：

1. **单一真相源**：面板只读这一份；md 是给人读的，机器判断只看 `flow.json`。
2. **只记缺口**：`gates` 里只放未通过的项。全都通过 = 空对象，避免"每条都写一遍 passed: true"的维护税。
3. **`missing` 是人话**：每条要能直接回答"还缺什么"，不写"gate-3-failed"这种内部编号。
4. **不存时间戳以外的历史**：版本历史在 `history` 里各一行，细节在 `releases/<版本>/` 下，不重复。
5. **schema 字段先留着**：将来真要演进（比如加负责人、加判据指纹）不至于无可分辨。

## 三、为什么面板**只读**

写操作意味着"点一下就把阶段推进/闸门标记为通过"，那是**人的决策**，不是视图的职责。风险有三：

- 误点的代价高（闸门是门禁，不是代办清单）；
- 一旦可写，就必然要处理并发、权限、审计（本地插件不该背这些）；
- 违背本插件的定位 —— 它回答"现在是什么样"，不回答"应该怎样"。

将来 v0.2 若要做写操作（`product_stage` / `product_gate` / `product_scaffold` 三个工具），纪律是：
**模型可以提交"改到某个阶段"的请求，但要人在面板上确认**（沿用 dsh-memory-delta 的"模型写收件箱、人点头才常驻"范式）。

## 四、指标口径：为什么看取包量，不看 star

- **star 是兴趣，取包是使用**。市场安装走的是 GitHub Release 资产（`tarball:` 指向 `.tgz`），
  所以"资产下载量"最接近"安装次数"；star 只在人被说服之后才有，滞后且稀疏。
- **同日不去重**：面板按行画曲线 —— 同一天采两次就会有两个点，累计口径不受影响（采集器一天一条是常态；
  旧的工作区脚本曾按 `date` 覆盖当天那条，接手的采集器只追加）。要一天一条得由采集侧保证。
- **坏行跳过**：日志是追加写的，最后一行可能是半截 —— 解析失败的那行只丢它自己，不废掉整条曲线。
- **不联网**：插件本身不发任何请求；采集由外部负责（`dsh-product-insight` 插件的宿主定时器，或自备脚本写同格式文件）。

## 五、宿主侧实现（`src/panel.mjs` / `src/plugin.mjs`）

- 发现项目：从工作区根往下找 **两层内**的 `docs/product/flow.json`（`<项目>/docs/...` 或直接在根下），
  跳过 `node_modules` / `.git` / 隐藏目录。**一个坏 `flow.json` 不能让面板整体不可用** —— 它只让那一个项目卡片显示"读不到"。
- 路由：`POST /dsh-product-flow/state`，`kind: 'exact'`。四个出口写死：
  **非 loopback → 403；非 POST → 405；body 不是 JSON → 400；聚合意外 → 500 + `{ok:false,error}`**（意外信息不外泄）。
- workspace 解析顺序：**插件配置 → 面板传来的 `workspace` → 进程 cwd**。
  面板的 cwd 来自 better-sidebar 的 `SessionScope`；插件配置可以让它固定在某个目录（多工作区时有用）。
- `webServer` 是**可选**依赖：用 `ctx.inject(['webServer'], …)`，不要在 `apply` 里 `ctx.get('webServer')` 一判生死 ——
  服务比我们晚就绪是常态（dsh-memory-delta v1.3.2 的 P0 就是这么来的）。
- **版本是否发布**：先看 `metrics/<slug>/dev-progress.json` 的 `tags`，再并入项目自己的 `.git`（`refs/tags` + `packed-refs`，
  annotated tag 解 `tagger` 取日期、lightweight 退到 `committer`）。原因：`dev-progress.json` 出自本机私有工具，
  市场用户没有它，只看它就会把"已打 tag 的版本"显示成"计划中"。`src/git-tags.mjs` 只读、不调 `git`、绝不抛；
  packed 对象读不到时只缺发布日这一格。

## 六、客户端实现（`client/client.js`）

一个 **classic script**（宿主按文本 eval，所以不能有 `import` / `export`），顶部用
`window.__ModuleLoader__.load({ id: '<包名>', factory })` 注册自己；`factory(require, module)` 里 `require('react')`。

三条从 dsh-memory-delta 抄来的硬约束：

1. **页签必须给 `description`** —— better-sidebar 0.19+ 宿主不再兜底，缺了就是空描述。
2. **绝不能导出 `inject`** —— 客户端 `inject` 只接受字符串数组、没有可选依赖；声明硬依赖的插件在
   没装 better-sidebar 的机器上会让 web boot 起不来（2026-09-30 实测进过安全模式）。
   改成运行时查找：优先 `ctx.inject(['betterSidebar'], cb)`，门面上没有就退到**有界轮询**（40 × 300ms）。
   读 `ctx.inject` 本身要包在 `try` 里（动态包门面不给这个动词时会抛）。
3. **样式注入一次**：`document.querySelector('style[data-plugin-css=...]')` 去重，注入失败不影响页签渲染。

## 七、测试策略

- **宿主**：纯函数 + 假 `req/res` 跑真路由处理器（不需要起服务），覆盖四个出口与 500 兜底。
- **客户端**：在 Node 里造一个假 `window.__ModuleLoader__`，用 `new Function('window','require','console', source)`
  把那支 classic script 真跑一遍，再断言它注册了什么页签。**这比"读文件 grep 关键字"强得多** ——
  它会在 React/`fetch` 桩缺失时直接报错。
- 不测的东西：真实渲染（要浏览器）、真实网络（要外网）。这两样属于真机验证，不写进单测。

## 八、不做 / 不再讨论

- 不建插件私有文档库（文档必须进项目仓库）；
- 不做"自动推进阶段"（人的决策）；
- 不对齐 OpenSpec 的 schema（只借"先立规、可验证、可归档"的思想）；
- 不收集任何使用数据（没有遥测，指标只来自公开 API + 本地文件）。
