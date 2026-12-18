#!/usr/bin/env node
/**
 * 文档只读路由：路径校验 + 按 slug 找项目 + 路由注册。
 *
 * 跑：node test/doc-tests.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeDocPath, readProductDoc } from '../src/doc-file.mjs';
import { DOC_PATH, createDocRoute, registerDocRoute, readProjectDoc } from '../src/panel.mjs';

let pass = 0;
let fail = 0;
function check(name, cond, detail = '') {
  if (cond) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-flow-doc-'));
try {
  const root = path.join(tmp, 'demo');
  const product = path.join(root, 'docs', 'product');
  const rel = path.join(product, 'releases', 'v1.0.0');
  fs.mkdirSync(rel, { recursive: true });
  fs.writeFileSync(path.join(product, 'flow.json'), '{"current":"v1.0.0"}');
  fs.writeFileSync(path.join(product, 'vision.md'), '# 愿景\n');
  fs.writeFileSync(path.join(rel, '01-变更说明.md'), '# 变更\n');
  fs.writeFileSync(path.join(path.dirname(product), 'secret.md'), 'TOP SECRET');

  check('合法：顶层 .md', normalizeDocPath('vision.md') === 'vision.md');
  check('合法：版本文档', normalizeDocPath('releases/v1.0.0/01-变更说明.md') === 'releases/v1.0.0/01-变更说明.md');
  check('合法：反斜杠归一化', normalizeDocPath('releases\\v1.0.0\\01-变更说明.md') === 'releases/v1.0.0/01-变更说明.md');
  check('拒绝 ..', normalizeDocPath('../secret.md') === null);
  check('拒绝 版本目录里的 ..', normalizeDocPath('releases/../secret.md') === null);
  check('拒绝 绝对路径', normalizeDocPath('/etc/passwd.md') === null && normalizeDocPath('C:\\x.md') === null);
  check('拒绝 非 md', normalizeDocPath('flow.json') === null);
  check('拒绝 二级非版本目录', normalizeDocPath('sub/vision.md') === null);
  check('拒绝 版本目录过深', normalizeDocPath('releases/v1.0.0/x/a.md') === null);
  check('拒绝 空', normalizeDocPath('') === null && normalizeDocPath(null) === null);

  const okTop = readProductDoc(root, 'vision.md');
  check('读顶层文档', okTop.ok === true && okTop.content === '# 愿景\n');
  const okRel = readProductDoc(root, 'releases/v1.0.0/01-变更说明.md');
  check('读版本文档', okRel.ok === true && okRel.content === '# 变更\n');
  const esc = readProductDoc(root, '../secret.md');
  check('穿越读不到外面', esc.ok === false && !JSON.stringify(esc).includes('TOP SECRET'));
  const miss = readProductDoc(root, 'nope.md');
  check('不存在给可读错误', miss.ok === false && /不存在/.test(miss.error));
  fs.mkdirSync(path.join(product, 'folder.md'));
  const dir = readProductDoc(root, 'folder.md');
  check('目录不算文档', dir.ok === false);

  const found = readProjectDoc(tmp, 'demo', 'vision.md');
  check('按 slug 找到并读出', found.ok === true && found.slug === 'demo' && found.content === '# 愿景\n');
  const unknown = readProjectDoc(tmp, 'nope', 'vision.md');
  check('找不到项目给可读错误', unknown.ok === false && /找不到项目/.test(unknown.error));
  const noSlug = readProjectDoc(tmp, '', 'vision.md');
  check('缺 slug 给可读错误', noSlug.ok === false);

  const route = createDocRoute((input) => readProjectDoc(tmp, input.slug, input.file));
  check('文档路由 path', route.kind === 'exact' && route.path === DOC_PATH && DOC_PATH === '/dsh-product-flow/doc');
  const fakeServer = { register: (item) => ({ dispose: () => item }) };
  const registered = registerDocRoute(fakeServer, () => ({}), null);
  check('注册文档路由', registered && registered.path === DOC_PATH);
  check('registerDocRoute 对没 register 的服务安全', registerDocRoute(null, () => ({}), null) === null);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (fail > 0) {
  console.error(`doc-tests: ${pass} passed, ${fail} failed`);
  process.exit(1);
}
console.log(`doc-tests: ${pass} assertions passed`);
