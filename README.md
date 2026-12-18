# dsh-product-flow（产品进度）

> 一屏看清"每个项目做到哪了、闸门缺什么、有没有人在用"。

中文名是 **产品进度**；包名仍是 `dsh-product-flow`。`product-flow` 是它读取的流程契约名（`docs/product/flow.json`），不是插件的显示名 —— 插件做的是「看进度」，不是「规定流程」。

- 侧边栏多一个 **「产品」** 页签：列出工作区里所有带 `docs/product/flow.json` 的项目
- 每张卡：**阶段**、**未通过的闸门缺哪几项**、**文档齐备度**、**市场指标**（累计/最新版/分版本取包、npm 日/周/月、GitHub/Gitee 统计、环比 + 迷你趋势线；采集失败会单独标出）
- **只读**：面板不写任何文件，也不联网 —— 它读两处本地数据，见下

![产品进度面板：每个项目的阶段、闸门、文档齐备度、多版本生命周期表与市场指标](assets/progress.png)

## 给谁用 · 什么场景

- **一个人同时做好几个项目**的独立开发者 / 一人公司：每天开工先扫一眼，今天先补哪个项目的哪个闸门；
- **发版前**：看到 release 闸门缺"测试与验收"，避免又跳过验收直接发；
- **发版后**：看取包量和 npm 周下载，决定继续投入、维持还是停；
- **切项目**：不用打开 5 个仓库翻 5 份文档。

不适合：想要 Jira / Linear 那种任务分配、多人协作、权限审批的团队；不写 `docs/product`、指望插件自动推断进度的人。

## 兼容性

- **DSH >= 0.2.0-rc.1（开放上界）**：`engines.dsh` 与 `@deepseek-ai/dsh` peer 都写成 `>=0.2.0-rc.1` ——
  内核抬 minor 时不会因为上界被写成 `<0.3.0` 而整行判"无解/禁用"；
- **0.2.2-rc.5 已真机验证**：侧栏页签 + `POST /dsh-product-flow/state` 都正常；
- **0.1.7 不写进承诺**：代码与 `dsh-memory-delta` 同源、理论可用，但本插件没有在 0.1.7 上真机跑过；
- **0.3.x / 1.0 未逐个真机验证**：开放上界只是"不挡路"，内核真抬到 0.3 / 1.0 时要重新核行为。

## 它解决什么

一个人同时做好几个项目时，每换一个项目都要重新回答三个问题：

1. 这个版本走到哪一步了？（提案？设计？发布？）
2. 下一步该做什么、还缺什么？
3. 有没有人在用？（别做完发现是自娱自乐）

答案本来散在 `flow.json`、几份 md、指标 CSV 里。这个插件把它们汇总到侧边栏一屏。

## 装

```bash
# 从 npm（发布后）
dsh plugin --profile desktop add dsh-product-flow   # 社区版把 desktop 换成 web

# 或者本地目录：把仓库复制进 profile 的 node_modules，并在 cordis.patch.yml 里加
#   - insert:
#       - id: dsh-product-flow
#         ...（必须用 insert 块：裸条目只能改已存在的行，会静默不生效）
```

依赖 [dsh-better-sidebar](https://github.com/omdsh-dev/DSH-better-sidebar)（可选）：没装时插件照样加载，只是没有那个页签。

## 数据从哪来（两处，都是本地文件）

| 来源 | 谁产生 | 内容 |
| --- | --- | --- |
| `<项目>/docs/product/flow.json` | 人/技能写 | 项目阶段、当前版本、闸门缺项 |
| `<项目>/.git`（只读） | 你打 tag 时就有 | 哪个版本真的发布了、发布日（**兜底**，见下） |
| `<工作区>/metrics/<项目>/dev-progress.json` | 本机 `tools/bin/dev-progress.mjs` 生成 | 当前在改什么版本、有没有未提交改动（可选） |
| `<工作区>/metrics/<项目>/history.jsonl` | `dsh-product-insight` 插件每天采集，或自备脚本 | 每天一条快照：star / 取包数 / npm 下载 |

> **"某个版本发布了吗"的判断顺序**：`dev-progress.json` 里的 tag → 补上项目自己的 `.git` 里的 `refs/tags`（含 `packed-refs`）。
> 所以市场用户即使没有本机那个工具，只要仓库里有 tag，面板也会显示"已发布"而不是"计划中"。
> 日期优先取 annotated tag 的 tagger 时间；packed 对象读不到日期时只缺"发布日"这一格，不影响"已发布"判定。

> 指标是**可选**的：没有 `history.jsonl` 时面板显示"暂无指标"，其余阶段/闸门/文档照常工作。
> 采集不在本插件里：装 [dsh-product-insight](https://github.com/lpf20200901/dsh-product-insight) 由它自动采集
> （宿主定时器每天 09:00 跑一次，装完即采、不用另配任务）；或用任何脚本往 `metrics/<项目>/history.jsonl`
> 追加同格式快照 —— 一行一个 JSON，字段照现有 `history.jsonl` 的任意一行抄。

## 目录契约（`docs/product/`）

```
docs/product/
  flow.json           # 状态真相源（机器读这一份）
  vision.md           # 立项一页纸：给谁解决什么 · 什么算成功 · 什么算够 · 不做
  backlog.md          # 需求池（一行一条，必须带来源）
  DECISIONS.md        # 决策日志（定了什么/为什么/否决了什么）
  releases/<版本>/
    01-变更说明.md     # 要什么 / 不要什么 / 判据 / 反对意见
    02-设计与决策.md   # 怎么实现
    03-测试与验收.md   # 判据逐条对照
    04-发布记录.md     # 发了什么、渠道、数字
    05-复盘.md         # 真实数字 + 反馈 → 继续/维持/停
```

只有 `flow.json` 是必需的 —— 有一个就够面板发现这个项目。

## 面板读什么

- **阶段 chip**：`idle / propose / design / build / verify / release / retro / released`
- **闸门**：`gates.<阶段>.passed = false` 时列出 `missing`（最多 3 条，多的折叠）
- **文档圆点**：vision / backlog / DECISIONS 在不在；`releases/` 下每个版本目录里有几份文档
- **文档预览**：版本表「文档」列的 `文档 N` 按钮打开只读弹层，默认 Markdown 阅读模式（标题/列表/代码块/表格/链接），可切「源码」看原始文本
- **指标区**：累计取包（GitHub + Gitee）、最新版与分版本取包、npm 日/周/月下载、GitHub/Gitee star·fork·issue、与上一条快照的环比
- **数据状态**：快照条数、最近日期、采集失败项（例如 `market.pin`）都直接标出
- **迷你趋势**：近 90 条快照的取包数折线（内联 SVG，无依赖）

## 测试

```bash
npm test        # 165 断言：宿主聚合 59 + 插件集成 26 + 客户端 bundle 44 + git 兜底 20 + peer 16
```

- `test/panel-tests.mjs`：发现项目、坏 `flow.json`、坏日志行、路由四个出口（403/405/400/200）与 500 兜底
- `test/git-tags-tests.mjs`：手写的 git 仓库布局（annotated / lightweight / packed-refs / `.git` 是文件 / 坏对象），保证兜底读 tag 不抛、日期取对
- `test/plugin-tests.mjs`：用桩服务把 `src/plugin.mjs` 真 `apply` 起来 —— webServer 晚就绪、配置与 workspace 谁优先、`panel: false`、门面不给 `inject` 时都不能炸（跑法：`node --import ./test/stub-loader.mjs test/plugin-tests.mjs`）
- `test/client-tests.mjs`：在假 `window.__ModuleLoader__` 下真跑那个 classic script，断言页签注册、不导出 `inject`、服务后到时会等、以及面板文案不泄露带用户名的绝对路径

## 不做什么

- **不写**：面板不推进阶段、不改文件 —— 流程推进是人（或技能）的动作，看板只负责"看见"
- **不联网**：不发任何数据出去；指标由采集脚本写本地文件
- **不替代判断**：它不会告诉你"该发版了"，只把证据摆齐
- 不做多用户/云同步（本地插件没有账号体系）

## 许可

MIT
