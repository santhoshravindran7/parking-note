'use strict';
// Facts from git, read only. Every call has a time limit; no answer means no claim.
//
// Opening a project must never run what the project asks for. So git is only used to
// read its own database, with commands that never look inside the working files:
// "git status", "git diff" and "git hash-object" run the repository's filter programs.
// We compare the files ourselves. Downloading missing commits is switched off too.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const MAX_DIRTY = 2000;
const MAX_HASH_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_COMMITS = 1000;

// The full path of git, from PATH only. Windows would otherwise try the project folder first.
function findGit(root, env = process.env, win = process.platform === 'win32') {
  const inside = (p) => { const r = path.relative(root, p); return r === '' || !(r.startsWith('..') || path.isAbsolute(r)); };
  const key = Object.keys(env).find((k) => (win ? k.toUpperCase() : k) === 'PATH');
  for (const raw of (env[key] || '').split(win ? ';' : ':')) {
    const dir = raw.replace(/^"(.*)"$/, '$1');
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, win ? 'git.exe' : 'git');
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile() && !inside(file) && !inside(fs.realpathSync(file))) return file;
    } catch { /* not here */ }
  }
  return null;
}

// Runs git. Returns its output, '' when it answered "no" (exit code 1), null when it did not answer.
function reader(root, budgetMs) {
  const end = Date.now() + budgetMs;
  const env = {
    ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C',
    GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', NoDefaultCurrentDirectoryInExePath: '1',
  };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX', 'GIT_TRACE', 'GIT_TRACE2']) delete env[k];
  const bin = findGit(root);
  const git = (args, { input, share = 1 } = {}) => {
    const left = end - Date.now();
    if (!bin || left < 20) return null;
    try {
      return execFileSync(bin, ['-c', 'core.fsmonitor=', '--no-pager', ...args], {
        cwd: root, env, input, encoding: 'utf8', timeout: Math.ceil(left * share), killSignal: 'SIGKILL',
        maxBuffer: 64 * 1024 * 1024, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      });
    } catch (e) { return e.status === 1 ? '' : null; }
  };
  git.late = () => Date.now() > end;
  return git;
}

const object = (type, buf, len) => crypto.createHash(len === 64 ? 'sha256' : 'sha1').update(`${type} ${buf.length}\0`).update(buf).digest('hex');
const EOL = /\r\n/g;

// The ids git could have given this content: as it is, and with Windows line endings
// turned into plain ones. A difference in line endings only is never reported.
function ids(abs, len) {
  const buf = fs.readFileSync(abs);
  const own = [object('blob', buf, len)];
  if (buf.includes('\r\n')) own.push(object('blob', Buffer.from(buf.toString('latin1').replace(EOL, '\n'), 'latin1'), len));
  return own;
}

const sizeTime = (st) => `~${st.size}:${Math.round(st.mtimeMs)}`;

// Does the file on disk still match? true, false, or null when we cannot say.
// wanted: an id, "-" = not there, "~size:time" = large file, "dir", "special".
function matches(abs, wanted) {
  let st;
  try { st = fs.lstatSync(abs); } catch (e) { return /^ENO(ENT|TDIR)$/.test(e.code) ? wanted === '-' : null; }
  if (wanted === '-') return false;
  if (st.isDirectory()) return wanted === 'dir';
  if (wanted[0] === '~') return st.isFile() && sizeTime(st) === wanted;
  try {
    if (st.isSymbolicLink()) return object('blob', Buffer.from(fs.readlinkSync(abs)), wanted.length) === wanted;
    if (!st.isFile()) return wanted === 'special';
    if (st.size > MAX_HASH_BYTES) return null;
    return ids(abs, wanted.length).includes(wanted);
  } catch { return null; }
}

// path -> what to remember about the file on disk. null when out of time.
function fingerprints(git, root, paths, idLen) {
  const out = {};
  let total = 0;
  for (const p of paths) {
    if (git.late()) return null;
    const abs = path.join(root, p);
    let v = null;
    try {
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink()) v = object('blob', Buffer.from(fs.readlinkSync(abs)), idLen);
      else if (st.isDirectory()) v = 'dir';
      else if (!st.isFile()) v = 'special';
      else if (st.size > MAX_HASH_BYTES || (total += st.size) > MAX_TOTAL_BYTES) v = sizeTime(st);
      else v = ids(abs, idLen)[0];
    } catch (e) { if (/^ENO(ENT|TDIR)$/.test(e.code)) v = '-'; }
    out[p] = v; // null: could not be read, so nothing is said about it later
  }
  return out;
}

const head = (git) => {
  const ref = git(['symbolic-ref', '-q', 'HEAD']);
  if (ref === null) return null;
  const id = git(['rev-parse', '--verify', '-q', 'HEAD']);
  if (id === null) return null;
  return { head: id.trim() || null, branch: ref.trim().replace(/^refs\/heads\//, '') || null };
};

// When git last wrote its list of files. Files touched at that moment need a closer look.
function indexTime(root) {
  try {
    let dir = path.join(root, '.git');
    if (!fs.statSync(dir).isDirectory()) dir = path.resolve(root, fs.readFileSync(dir, 'utf8').replace(/^gitdir:\s*/, '').trim());
    return fs.statSync(path.join(dir, 'index'), { bigint: true }).mtimeNs;
  } catch { return 0n; }
}

const ENTRY = /\? ([^\0]*)\0|(\w) (\d{6}) ([0-9a-f]+) (\d)\t([^\0]*)\0 *ctime: \d+:\d+\n *mtime: (\d+):(\d+)\n[^\n]*\n[^\n]*\n *size: (\d+)[^\n]*\n/y;

// Head, branch, and the files that differ from the last commit: dirty (sure), and
// maybe (its size or time changed, but only a program we do not run could compare it).
function status(git, root) {
  const s = head(git);
  if (!s) return null;
  Object.assign(s, { dirty: null, maybe: new Set(), idLen: s.head ? s.head.length : 40 });
  const out = git(['ls-files', '-v', '-s', '-c', '-o', '--exclude-standard', '-z', '--debug'], { share: 0.6 });
  if (out === null) return s;
  const written = indexTime(root);
  const dirty = new Set();
  const look = [];
  ENTRY.lastIndex = 0;
  for (let at = 0, i = 0; at < out.length; at = ENTRY.lastIndex, i++) {
    const m = ENTRY.exec(out);
    if (!m || (i % 256 === 0 && git.late())) return s;
    const p = m[1] === undefined ? m[6] : m[1];
    if (p.includes('\ufffd')) continue;                        // a name we cannot read back
    if (m[1] !== undefined) { dirty.add(p); continue; }
    const [, , tag, mode, id, stage, , sec, nsec, size] = m;
    if (!s.head) { s.idLen = id.length; dirty.add(p); }
    if (stage !== '0') { dirty.add(p); continue; }
    if (tag !== 'H' || mode === '160000') continue;            // left out on purpose, or a submodule
    let st;
    try { st = fs.lstatSync(path.join(root, p), { bigint: true }); } catch (e) {
      if (/^ENO(ENT|TDIR)$/.test(e.code)) dirty.add(p);
      continue;
    }
    const time = BigInt(sec) * 1000000000n + BigInt(nsec);
    const sameTime = nsec === '0' ? st.mtimeNs / 1000000000n === BigInt(sec) : st.mtimeNs === time;
    const sameSize = (st.size & 0xffffffffn) === BigInt(size);
    if (!sameTime || !sameSize || time >= written) look.push({ p, id, grown: !sameSize && size !== '0' });
  }
  const differ = [];
  for (const f of look) {
    if (git.late()) return s;
    const same = matches(path.join(root, f.p), f.id);
    if (same === false || (same === null && f.grown)) differ.push(f.p);
    else if (same === null) s.maybe.add(f.p);
  }
  const filtered = differ.length ? unreadable(git, differ) : new Set();
  if (!filtered) return s;
  for (const p of differ) (filtered.has(p) ? s.maybe : dirty).add(p);
  if (s.head) {
    const staged = git(['diff-index', '--cached', '--raw', '-z', '--no-renames', '--no-ext-diff', s.head, '--']);
    if (staged === null) return s;
    const f = staged.split('\0');
    for (let i = 0; i + 1 < f.length; i += 2) if (!f[i + 1].includes('\ufffd')) dirty.add(f[i + 1]);
  }
  s.dirty = dirty;
  return s;
}

// Files whose content on disk is meant to differ from what git stores (Git LFS, for example).
function unreadable(git, paths) {
  const out = git(['check-attr', '-z', '--stdin', 'filter', 'ident', 'working-tree-encoding'], { input: paths.join('\0') + '\0' });
  if (out === null) return null;
  const f = out.split('\0');
  const found = new Set();
  for (let i = 0; i + 2 < f.length; i += 3) if (f[i + 2] !== 'unspecified' && f[i + 2] !== 'unset') found.add(f[i]);
  return found;
}

// What to remember when a note is parked.
function snapshot(root, budgetMs) {
  const git = reader(root, budgetMs);
  const s = status(git, root);
  if (!s) return null;
  const snap = { head: s.head, branch: s.branch, dirty: null };
  if (s.dirty && s.dirty.size + s.maybe.size <= MAX_DIRTY) snap.dirty = fingerprints(git, root, new Set([...s.dirty, ...s.maybe]), s.idLen);
  return snap;
}

// Returns a function: note's snapshot -> facts. Shares the slow part between notes.
function comparer(root, budgetMs) {
  const git = reader(root, budgetMs);
  let now;
  return (then) => {
    if (!then) return null;
    if (now === undefined) now = status(git, root);
    if (!now) return null;
    const facts = { branchThen: then.branch, branchNow: now.branch, switched: then.branch !== now.branch };
    Object.assign(facts, commits(git, then.head, now.head));
    facts.files = files(git, root, then, now);
    return facts;
  };
}

function commits(git, from, to) {
  if (from === to) return { commits: 0, titles: [], moved: false };
  if (!to) return { commits: null };
  const range = from ? `${from}...${to}` : to;
  const out = git(['log', '-z', '--no-show-signature', '--no-color', `--max-count=${MAX_COMMITS + 1}`, '--left-right', '--format=%m%s', range, '--']);
  if (!out) return { commits: null, lost: from ? !git(['cat-file', '-t', from]) && !!git(['cat-file', '-t', to]) : false };
  const rows = out.split('\0').filter(Boolean);
  const added = rows.filter((r) => r[0] !== '<').map((r) => r.slice(1));
  return { commits: added.length, titles: added.slice(0, 3), more: rows.length > MAX_COMMITS, moved: added.length !== rows.length };
}

function files(git, root, then, now) {
  if (!then.dirty || !now.dirty || !now.head && then.head) return null;
  const before = new Map(Object.entries(then.dirty));
  const diff = new Map();
  if (then.head !== now.head) {
    const from = then.head || object('tree', Buffer.alloc(0), now.head.length);
    const out = git(['diff-tree', '-r', '-z', '--raw', '--no-renames', '--no-abbrev', '--no-ext-diff', from, now.head, '--']);
    if (out === null) return null;
    const f = out.split('\0');
    for (let i = 0; i + 1 < f.length; i += 2) diff.set(f[i + 1], /^0+$/.test(f[i].split(' ')[2]) ? '-' : f[i].split(' ')[2]);
  }
  const changed = [];
  // A file we could not compare: then "nothing changed" cannot be said.
  let skipped = [...now.maybe].some((p) => !before.has(p));
  let checked = 0;
  for (const p of new Set([...before.keys(), ...diff.keys(), ...now.dirty])) {
    const known = before.has(p);
    if (known ? before.get(p) === null : now.maybe.has(p)) { skipped = true; continue; }
    if (!known && !(diff.has(p) && now.dirty.has(p))) { changed.push(p); continue; } // edited since, or changed by commits only
    if (++checked > MAX_DIRTY * 2 || git.late()) return null;
    const abs = path.join(root, p);
    const wanted = known ? before.get(p) : diff.get(p);
    const same = matches(abs, wanted);
    // Small enough to read then and too large now: it changed, no need to read it.
    if (same === false || (same === null && known && grew(abs))) changed.push(p);
    else if (same === null) skipped = true;
  }
  return Object.assign(changed.sort(), { skipped });
}

function grew(abs) {
  try { return fs.lstatSync(abs).size > MAX_HASH_BYTES; } catch { return false; }
}

module.exports = { snapshot, comparer, findGit };
