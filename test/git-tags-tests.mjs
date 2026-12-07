/**
 * `src/git-tags.mjs` 的测试：没有 dev-progress.json 时，面板靠项目自己的 .git 认 tag。
 *
 * 夹具都是**手写的 Git 仓库布局**（不调 `git` 命令，保证零依赖、跑得快）：
 *   · 松散 ref + 松散 annotated tag 对象（能读出 tagger 日期）
 *   · 松散 ref + 松散 commit 对象（lightweight tag，退到 committer 日期）
 *   · 只有 packed-refs（tag 列得出，日期拿不到）
 *   · `.git` 是文件（worktree / submodule 形态，写 `gitdir:` 指针）
 *   · 不是 git 仓库
 *   · ref 指向不存在的对象（坏仓库不抛）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import { gitDirOf, readGitTags, MAX_TAGS } from '../src/git-tags.mjs';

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

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-git-tags-test-'));

/** 写一个 Git 松散对象（zlib 压缩），返回它的 sha 以外的调用者自己算。 */
function writeObject(gitDir, sha, type, body) {
  const dir = path.join(gitDir, 'objects', sha.slice(0, 2));
  fs.mkdirSync(dir, { recursive: true });
  const raw = Buffer.from(`${type} ${body.length}\0${body}`, 'utf8');
  fs.writeFileSync(path.join(dir, sha.slice(2)), zlib.deflateSync(raw));
}

function writeRef(gitDir, name, sha) {
  const file = path.join(gitDir, 'refs', 'tags', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, sha + '\n');
}

const COMMIT_SHA = 'a'.repeat(40);
const TAGGER_BODY = [
  `object ${COMMIT_SHA}`,
  'type commit',
  'tag v1.1.0',
  'tagger Li <li@example.com> 1764979200 +0800',
  '',
  'annotated tag',
  '',
].join('\n');
const COMMIT_BODY = [
  'tree ' + 'b'.repeat(40),
  'author Li <li@example.com> 1600000000 -0500',
  'committer Li <li@example.com> 1600000000 -0500',
  '',
  'commit message',
  '',
].join('\n');

/* ① 松散 ref + annotated tag */
const repoA = path.join(sandbox, 'repo-a');
const gitA = path.join(repoA, '.git');
fs.mkdirSync(gitA, { recursive: true });
const annotatedSha = 'c'.repeat(40);
writeObject(gitA, annotatedSha, 'tag', TAGGER_BODY);
writeObject(gitA, COMMIT_SHA, 'commit', COMMIT_BODY);
writeRef(gitA, 'v1.1.0', annotatedSha);
writeRef(gitA, 'v1.0.0', COMMIT_SHA);
fs.mkdirSync(path.join(gitA, 'refs', 'tags', 'nested'), { recursive: true });
writeRef(gitA, 'nested/v0.9.0', COMMIT_SHA);

/* ② 只有 packed-refs（模拟 clone 后没打过新 tag） */
const repoB = path.join(sandbox, 'repo-b');
const gitB = path.join(repoB, '.git');
fs.mkdirSync(gitB, { recursive: true });
fs.writeFileSync(
  path.join(gitB, 'packed-refs'),
  ['# pack-refs with: peeled fully-peeled sorted ', `${'d'.repeat(40)} refs/tags/v2.0.0`, `^${COMMIT_SHA}`, ''].join('\n'),
);

/* ③ `.git` 是文件（worktree 形态） */
const realGitDir = path.join(sandbox, 'real-git-dir');
fs.mkdirSync(realGitDir, { recursive: true });
fs.writeFileSync(
  path.join(realGitDir, 'packed-refs'),
  `${'e'.repeat(40)} refs/tags/v3.0.0\n`,
);
const repoC = path.join(sandbox, 'repo-c');
fs.mkdirSync(repoC, { recursive: true });
fs.writeFileSync(path.join(repoC, '.git'), `gitdir: ${realGitDir}\n`);

/* ④ 不是 git 仓库 */
const repoD = path.join(sandbox, 'repo-d');
fs.mkdirSync(repoD, { recursive: true });

/* ⑤ 坏仓库：ref 指向不存在的对象 */
const repoE = path.join(sandbox, 'repo-e');
const gitE = path.join(repoE, '.git');
fs.mkdirSync(gitE, { recursive: true });
writeRef(gitE, 'v9.9.9', 'f'.repeat(40));

/* ------------------------------------------------------------ 断言 */

eq('不是 git 仓库 → available=false', readGitTags(repoD).available, false);
ok('不是 git 仓库时给的是人话', /git/.test(readGitTags(repoD).reason));
eq('不存在目录 → 也不抛', readGitTags(path.join(sandbox, 'nope')).available, false);
eq('空路径 → 也不抛', readGitTags('').available, false);
eq('null → 也不抛', readGitTags(null).available, false);

const tagsA = readGitTags(repoA);
eq('annotated + lightweight + 嵌套 tag 全部列出', tagsA.tags, ['nested/v0.9.0', 'v1.0.0', 'v1.1.0']);
eq('annotated tag 的日期取 tagger 行', tagsA.tagDates['v1.1.0'], '2025-12-06');
eq('lightweight tag 的日期退到 committer 行', tagsA.tagDates['v1.0.0'], '2020-09-13');
eq('嵌套 tag 也能读日期', tagsA.tagDates['nested/v0.9.0'], '2020-09-13');
eq('repo-a 的 gitDir 指到 .git', tagsA.gitDir, gitA);
ok('repo-a available', tagsA.available === true);

const tagsB = readGitTags(repoB);
eq('packed-refs 里的 tag 能列出来', tagsB.tags, ['v2.0.0']);
eq('packed 对象读不到日期 → 空 tagDates', tagsB.tagDates, {});

const tagsC = readGitTags(repoC);
eq('`.git` 是文件时按 gitdir 指针解析', gitDirOf(repoC), realGitDir);
eq('worktree 形态的 tag 也能读', tagsC.tags, ['v3.0.0']);

const tagsE = readGitTags(repoE);
eq('ref 指向不存在的对象 → tag 仍列出', tagsE.tags, ['v9.9.9']);
eq('坏对象没有日期', tagsE.tagDates, {});
ok('坏仓库不抛', tagsE.available === true);

/* MAX_TAGS：超过上限时只认前 MAX_TAGS 个（按名字排序后截断） */
const repoF = path.join(sandbox, 'repo-f');
const gitF = path.join(repoF, '.git');
fs.mkdirSync(gitF, { recursive: true });
for (let i = 0; i < MAX_TAGS + 5; i += 1) writeRef(gitF, 'v' + String(i).padStart(4, '0') + '.0.0', COMMIT_SHA);
const tagsF = readGitTags(repoF);
eq('tag 数量上限', tagsF.tags.length, MAX_TAGS);
eq('截断从名字最小的开始', tagsF.tags[0], 'v0000.0.0');

/* ------------------------------------------------------------ 收尾 */

console.log(`git-tags: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
