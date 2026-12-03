/**
 * 测试用的模块解析钩子：把 `@deepseek-ai/*`（内核提供的包）重定向到 test/stubs/。
 *
 * 用法：`node --import ./test/stub-loader.mjs test/plugin-tests.mjs`
 * 为什么不往 node_modules 里塞桩：那会把测试垃圾混进包目录，而且迟早被 `npm pack` 带上。
 */

import { fileURLToPath } from 'node:url';

const STUBS = {
  '@deepseek-ai/schemastery': './stubs/schemastery.mjs',
};

export async function resolve(specifier, context, nextResolve) {
  const stub = STUBS[specifier];
  if (stub) {
    return { url: new URL(stub, import.meta.url).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}

export const stubPaths = Object.fromEntries(
  Object.entries(STUBS).map(([key, value]) => [key, fileURLToPath(new URL(value, import.meta.url))]),
);
