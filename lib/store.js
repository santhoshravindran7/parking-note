'use strict';
// One JSON file per project. Writers take a lock, then replace the file atomically.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const VERSION = 1;
const STALE_LOCK_MS = 15000;

class StoreError extends Error {}

function home() {
  return process.env.PARKING_NOTE_HOME
    ? path.resolve(process.env.PARKING_NOTE_HOME)
    : path.join(os.homedir(), '.parking-note');
}

function real(p) {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
}

function isGitMarker(p) {
  try {
    const st = fs.statSync(p);
    if (st.isDirectory()) return fs.existsSync(path.join(p, 'HEAD'));
    if (!st.isFile() || st.size > 65536) return false; // reading a pipe would wait for ever
    return fs.readFileSync(p, 'utf8').startsWith('gitdir:');
  } catch { return false; }
}

// Looks at the disk instead of asking git, so a slow or missing git
// can never file a note under the wrong project.
function projectOf(cwd) {
  const start = real(cwd);
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (isGitMarker(path.join(dir, '.git'))) return { root: dir, git: true };
    if (path.dirname(dir) === dir) return { root: start, git: false };
  }
}

function fileFor(root) {
  const slug = path.basename(root).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40) || 'root';
  const hash = crypto.createHash('sha256').update(root).digest('hex').slice(0, 16);
  return path.join(home(), `${slug}-${hash}.json`);
}

function readFile(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return { notes: [] };
    return { notes: [], unreadable: e.code || e.message };
  }
  let data;
  try { data = JSON.parse(raw); } catch { return { notes: [], corrupt: true }; }
  if (data && data.version > VERSION) return { notes: [], newer: true };
  if (!data || !Array.isArray(data.notes)) return { notes: [], corrupt: true };
  const notes = data.notes.filter((n) => n && typeof n.text === 'string' && typeof n.id === 'string');
  return { project: typeof data.project === 'string' ? data.project : null, notes, corrupt: notes.length !== data.notes.length };
}

// The project a person means when they ask to see or clear notes. Outside git,
// a subfolder also finds the nearest parent folder that has open notes
// (never the home folder or anything above it).
function lookup(cwd) {
  const p = projectOf(cwd);
  const here = { ...p, ...readFile(fileFor(p.root)) };
  if (p.git || here.notes.length || here.corrupt || here.unreadable || here.newer) return here;
  const userHome = real(os.homedir());
  for (let dir = path.dirname(p.root); path.dirname(dir) !== dir; dir = path.dirname(dir)) {
    if (dir === userHome || userHome.startsWith(dir + path.sep)) break;
    const r = readFile(fileFor(dir));
    if (r.notes.length) return { root: dir, git: false, ...r };
  }
  return here;
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Removes a lock left by a process that died. One process at a time may do this, and
// it checks what it took away, so it cannot remove a lock that is in use.
function clearDeadLock(lock, token) {
  const turn = `${lock}.clearing`;
  const old = (f) => Date.now() - fs.statSync(f).mtimeMs > STALE_LOCK_MS;
  try { fs.writeFileSync(turn, token, { flag: 'wx', mode: 0o600 }); } catch {
    try { if (old(turn)) fs.unlinkSync(turn); } catch {}
    return;
  }
  try {
    const holder = fs.readFileSync(lock, 'utf8'); // first who, then how old
    if (!old(lock)) return;
    const aside = `${lock}.${token}`;
    fs.renameSync(lock, aside);
    if (fs.readFileSync(aside, 'utf8') !== holder) { try { fs.linkSync(aside, lock); } catch {} }
    fs.unlinkSync(aside);
  } catch { /* it went away */ } finally { unlinkRetry(turn); }
}

function withLock(file, waitMs, fn) {
  const lock = `${file}.lock`;
  const token = `${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  const end = Date.now() + waitMs;
  for (;;) {
    try {
      fs.writeFileSync(lock, token, { flag: 'wx', mode: 0o600 });
      break;
    } catch (e) {
      // Windows reports EPERM or EACCES while another process deletes the lock.
      const busy = e.code === 'EEXIST' || (process.platform === 'win32' && /^(EPERM|EACCES|EBUSY)$/.test(e.code));
      if (!busy) throw e;
    }
    let dead = false;
    try { dead = Date.now() - fs.statSync(lock).mtimeMs > STALE_LOCK_MS; } catch { /* it went away */ }
    if (dead) clearDeadLock(lock, token);
    if (Date.now() > end) throw new StoreError('another park command is holding the notes file');
    sleep(5 + Math.random() * 15);
  }
  const held = () => { try { return fs.readFileSync(lock, 'utf8') === token; } catch { return false; } };
  try {
    return fn(() => { if (!held()) throw new StoreError('this took too long and another park command went first. Try again'); });
  } finally { if (held()) unlinkRetry(lock); }
}

// Windows refuses for a moment while a virus scanner has the file open.
function unlinkRetry(file) {
  for (let i = 0; i < 20; i++) {
    try { return fs.unlinkSync(file); } catch (e) { if (!/^(EPERM|EACCES|EBUSY)$/.test(e.code)) return; }
    sleep(10);
  }
}

function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); } catch (e) {
      if (i >= 20 || !/^(EPERM|EACCES|EBUSY)$/.test(e.code)) throw e;
      sleep(10);
    }
  }
}

function writeAtomic(file, text, mode = 0o600) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'wx', mode);
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    renameRetry(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
}

function update(root, change, waitMs = 4000) {
  const dir = home();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = fileFor(root);
  return withLock(file, waitMs, (stillOurs) => {
    const cur = readFile(file);
    if (cur.newer) throw new StoreError('the notes file was written by a newer version of park');
    if (cur.unreadable) throw new StoreError(`the notes file cannot be read (${cur.unreadable})`);
    let setAside = null;
    if (cur.corrupt) {
      setAside = `${file}.damaged-${Date.now()}`;
      fs.copyFileSync(file, setAside);
    }
    const { notes, result } = change(cur.notes);
    stillOurs();
    if (!notes.length && !cur.corrupt) { try { fs.unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
    else writeAtomic(file, JSON.stringify({ version: VERSION, project: root, notes }, null, 2) + '\n');
    return { result, setAside };
  });
}

function add(root, note) {
  const full = { id: crypto.randomBytes(6).toString('hex'), at: new Date().toISOString(), ...note };
  const { setAside } = update(root, (notes) => ({ notes: [...notes, full] }));
  return { note: full, setAside };
}

// ids: the notes the person was shown, so a note added meanwhile is not cleared.
function clear(root, ids) {
  return update(root, (notes) => ({
    notes: notes.filter((n) => !ids.includes(n.id)),
    result: notes.filter((n) => ids.includes(n.id)),
  })).result;
}

function all() {
  let names;
  try { names = fs.readdirSync(home()); } catch { return []; }
  return names.filter((n) => /-[0-9a-f]{16}\.json$/.test(n)).sort().map((n) => {
    const file = path.join(home(), n);
    return { file, ...readFile(file) };
  });
}

module.exports = { home, real, projectOf, fileFor, lookup, add, clear, all, writeAtomic, StoreError };
