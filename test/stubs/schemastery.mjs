/**
 * 测试用的 schemastery 桩。
 *
 * 为什么需要它：`src/plugin.mjs` 从 `@deepseek-ai/schemastery` 静态 import —— 那是 DSH 内核
 * 提供的包，裸工作区里解析不到，于是"不装 DSH 也能跑单测"这件事需要把那个 specifier 换个实现。
 *
 * 这里只需要"任何链式调用都不崩"：`z.object({...})`、`z.string().default('')`、`z.boolean().default(true)`
 * 都返回同一个可继续链式的对象。配置校验本身归内核，单测不重复测它。
 */
const chain = new Proxy(function schemasteryStub() {}, {
  get(_target, prop) {
    if (typeof prop === 'symbol' || prop === 'then') return undefined;
    return chain;
  },
  apply() {
    return chain;
  },
  construct() {
    return chain;
  },
});

export default chain;
