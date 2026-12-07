/**
 * 从项目自己的 `.git` 里读 tag —— `metrics/<slug>/dev-progress.json` 缺席时的兜底。
 *
 * 为什么需要它：产品进度判断"某个版本已发布"，原来只看 dev-progress.json，而那个文件是
 * 本机私有工具 `tools/bin/dev-progress.mjs` 生成的。市场用户装了这个插件、却没有那个工具，
 * 面板就会把所有版本显示成「未发布/开发中」—— tag 明明在仓库里，却没人读。
 *
 * 三条纪律：
 *   1. **只读**：只读 `.git` 下的 refs 与对象，不跑 `git` 子进程（插件里起进程代价大、也不好测）。
 *   2. **绝不抛**：不是 git 仓库、对象是 packed 的、对象坏了 —— 都只让"日期"缺失，tag 名字照列。
 *   3. **只认自己的 refs/tags**：不跟随 `git config`、不读 remotes；tag 的真相就在仓库里。
 *
 * 日期从哪来：annotated tag 解出 `tagger … <unix> <tz>`；lightweight tag 的 ref 直接指向
 * commit，就退到 `committer …`。packed 对象（`.git/objects` 下没有松散文件）读不到就拿不到
 * 日期 —— 只损失"发布日"这一格，不影响"已发布"判定。
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/** 一个仓库最多认这么多个 tag（防止异常仓库把面板拖慢）。 */
export const MAX_TAGS = 200;

/** 解析 `.git` 指针文件的相对路径（worktree / submodule 的 `.git` 是文件不是目录）。 */
function resolveGitFile(file) {
  const text = fs.readFileSync(file, 'utf8');
  const match = /^gitdir:\s*(.+)$/m.exec(text);
  if (!match) return null;
  const target = match[1].trim();
  return path.resolve(path.dirname(file), target);
}

function isDirectory(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

export function gitDirOf(projectRoot) {
  if (typeof projectRoot !== 'string' || !projectRoot) return null;
  const entry = path.join(projectRoot, '.git');
  let stat;
  try {
    stat = fs.statSync(entry);
  } catch {
    return null;
  }
  if (stat.isDirectory()) return entry;
  if (!stat.isFile()) return null;
  try {
    const resolved = resolveGitFile(entry);
    return resolved && isDirectory(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

/** 收集 refs/tags：先读 packed-refs，再用松散 ref 覆盖（松散 ref 更新）。 */
function readRefs(gitDir) {
  const refs = new Map();
  const packed = path.join(gitDir, 'packed-refs');
  try {
    for (const line of fs.readFileSync(packed, 'utf8').split(/\r?\n/)) {
      if (!line || line.startsWith('#') || line.startsWith('^')) continue;
      const match = /^([0-9a-f]{40,64})\s+refs\/tags\/(.+)$/.exec(line.trim());
      if (match) refs.set(match[2], match[1]);
    }
  } catch {
    /* 没有 packed-refs 很正常 */
  }

  const tagsDir = path.join(gitDir, 'refs', 'tags');
  const walk = (dir, prefix) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(full, name);
        continue;
      }
      if (!entry.isFile()) continue;
      let sha;
      try {
        sha = fs.readFileSync(full, 'utf8').trim();
      } catch {
        continue;
      }
      if (/^[0-9a-f]{40,64}$/.test(sha)) refs.set(name, sha);
    }
  };
  walk(tagsDir, '');
  return refs;
}

/** 读一个松散对象并解压；packed 对象返回 null（不抛）。 */
function readObject(gitDir, sha) {
  const file = path.join(gitDir, 'objects', sha.slice(0, 2), sha.slice(2));
  let raw;
  try {
    raw = zlib.inflateSync(fs.readFileSync(file));
  } catch {
    return null;
  }
  const nul = raw.indexOf(0);
  if (nul < 0) return null;
  const header = raw.subarray(0, nul).toString('utf8');
  const [type] = header.split(' ');
  return { type, body: raw.subarray(nul + 1).toString('utf8') };
}

/** `<unix> <±hhmm>` → 该时区下的 YYYY-MM-DD。 */
function formatDate(unix, tz) {
  const sign = tz[0] === '-' ? -1 : 1;
  const offsetMinutes = (Number(tz.slice(1, 3)) * 60 + Number(tz.slice(3, 5))) * sign;
  return new Date((unix + offsetMinutes * 60) * 1000).toISOString().slice(0, 10);
}

function dateFrom(body, field) {
  const pattern = new RegExp('^' + field + ' .*?(\\d{9,})\\s+([+-]\\d{4})$', 'm');
  const match = pattern.exec(body);
  if (!match) return null;
  return formatDate(Number(match[1]), match[2]);
}

/**
 * 读一个项目目录的 git tag。
 * @returns {{available: boolean, tags: string[], tagDates: Record<string, string>, reason: string, gitDir: string|null}}
 */
export function readGitTags(projectRoot) {
  const empty = { available: false, tags: [], tagDates: {}, reason: '不是 git 仓库（没有 .git）', gitDir: null };
  const gitDir = gitDirOf(projectRoot);
  if (!gitDir) return empty;

  try {
    const refs = readRefs(gitDir);
    const names = [...refs.keys()].sort().slice(0, MAX_TAGS);
    const tagDates = {};
    for (const name of names) {
      const object = readObject(gitDir, refs.get(name));
      if (!object) continue; // packed 对象：没有日期，但 tag 仍然算数
      const date =
        object.type === 'tag'
          ? dateFrom(object.body, 'tagger')
          : object.type === 'commit'
            ? dateFrom(object.body, 'committer')
            : null;
      if (date) tagDates[name] = date;
    }
    return { available: true, tags: names, tagDates, reason: '', gitDir };
  } catch (error) {
    return { ...empty, available: false, reason: `读 .git 失败：${error?.message || error}`, gitDir };
  }
}
