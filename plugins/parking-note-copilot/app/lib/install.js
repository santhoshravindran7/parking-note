'use strict';
// Adds and removes our entries in each tool's own config files.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeAtomic } = require('./store');
const { diff } = require('./diff');
const { clean } = require('./format');
const adapters = require('./adapters');

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function read(file) {
  let buf;
  try { buf = fs.readFileSync(file); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error(`cannot read ${file} (${e.code})`);
  }
  const text = buf.toString('utf8');
  if (!Buffer.from(text).equals(buf)) throw new Error(`${file} holds bytes that are not UTF-8 text. Nothing was changed.`);
  return text;
}

// A number as digits and a power of ten, so that 1.50 and 15e-1 are the same.
function decimal(t) {
  const [, sign, whole, part = '', exp = '0'] = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(t) || [];
  if (whole === undefined) return null;
  const digits = (whole + part).replace(/^0+/, '');
  const short = digits.replace(/0+$/, '');
  return short ? `${sign}${short}e${Number(exp) - part.length + digits.length - short.length}` : '0';
}

function parse(file, raw) {
  const text = (raw || '').replace(/^\uFEFF/, '');
  if (!text.trim()) return {};
  let obj;
  try { obj = JSON.parse(text); } catch {
    throw new Error(`${file} is not plain JSON (it may hold comments or a mistake). Nothing was changed.`);
  }
  for (const [t] of text.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"|-?\d[\d.eE+-]*/g)) {
    if (t[0] !== '"' && decimal(t) !== decimal(String(Number(t)))) throw new Error(`${file} holds a number we would change by saving it (${t.slice(0, 40)}). Nothing was changed.`);
  }
  if (!isObj(obj)) throw new Error(`${file} does not hold a JSON object. Nothing was changed.`);
  return obj;
}

// Keeps the file's own indentation, line endings, byte order mark and last newline.
function render(obj, like) {
  const ind = /^([ \t]+)"/m.exec(like || '');
  let out = JSON.stringify(obj, null, ind ? ind[1] : 2);
  if (!like || /\n$/.test(like)) out += '\n';
  if (/\r\n/.test(like || '')) out = out.replace(/\n/g, '\r\n');
  return ((like || '').startsWith('\uFEFF') ? '\uFEFF' : '') + out;
}

function isOurs(h, tool) {
  if (!isObj(h)) return false;
  const line = [h.command, h.bash, ...(Array.isArray(h.args) ? h.args : [])].filter((x) => typeof x === 'string').join(' ');
  return new RegExp(`park\\.js["']?\\s+hook\\s+${tool}\\b`).test(line);
}

// Two shapes: { Event: [{ matcher, hooks: [handler] }] } and { event: [handler] }.
function without(cfg, tool) {
  const ours = [];
  if (!isObj(cfg.hooks)) return { cfg, ours };
  const hooks = {};
  for (const [ev, list] of Object.entries(cfg.hooks)) {
    if (!Array.isArray(list)) { hooks[ev] = list; continue; }
    const kept = [];
    let hit = false;
    for (const g of list) {
      const inner = isObj(g) && Array.isArray(g.hooks) ? g.hooks.filter((h) => !isOurs(h, tool)) : null;
      if (isOurs(g, tool) || (inner && inner.length < g.hooks.length)) {
        hit = true;
        ours.push([ev, g]);
        if (inner && inner.length) kept.push({ ...g, hooks: inner });
      } else kept.push(g);
    }
    if (kept.length || !hit) hooks[ev] = kept;
  }
  if (!ours.length) return { cfg, ours };
  const out = { ...cfg, hooks };
  if (!Object.keys(hooks).length) delete out.hooks;
  return { cfg: out, ours };
}

// The text of the config file with our entries in it.
function merged(raw, spec, tool) {
  const { file } = spec;
  const { cfg, ours } = without(parse(file, raw), tool);
  const wanted = Object.entries(spec.entries);
  if (ours.length === wanted.length && wanted.every((w) => ours.some((o) => same(o, w)))) return raw;
  if (cfg.hooks !== undefined && !isObj(cfg.hooks)) throw new Error(`"hooks" in ${file} has an unexpected shape. Nothing was changed.`);
  const hooks = { ...cfg.hooks };
  for (const [ev, entry] of wanted) {
    if (hooks[ev] !== undefined && !Array.isArray(hooks[ev])) throw new Error(`"hooks.${ev}" in ${file} has an unexpected shape. Nothing was changed.`);
    hooks[ev] = [...(hooks[ev] || []), entry];
  }
  return render({ ...spec.base, ...cfg, hooks }, raw);
}

// saved: texts of earlier backups, newest first. Returns null when the file should go.
function unmerged(raw, spec, tool, saved = []) {
  if (raw === null) return null;
  const { cfg, ours } = without(parse(spec.file, raw), tool);
  if (!ours.length) return raw;
  // A backup made while our entries were in the file is not the original.
  saved = saved.filter((s) => { try { return !without(parse(spec.file, s), tool).ours.length; } catch { return false; } });
  // Nothing else changed since install: give back the original byte for byte.
  const original = saved.find((s) => { try { return merged(s, spec, tool) === raw; } catch { return false; } });
  if (original !== undefined) return original;
  if (!saved.length && same(cfg, spec.base || {})) return null;
  return render(cfg, raw);
}

function ownFile(action, spec, before) {
  const mine = before !== null && before.includes(adapters.MARK);
  if (action === 'uninstall') return mine ? null : before;
  if (before !== null && !mine) throw new Error(`${spec.file} already exists and is not ours. Nothing was changed.`);
  return spec.content;
}

// Did "park install <tool>" set this tool up, with a park.js that is still there?
// A plugin asks this so that it stays quiet instead of doing everything twice.
// With an event, also that this hook is among them: an older version did not add "hold".
function isSetUp(tool, event) {
  try {
    const [spec] = adapters.get(tool, { home: os.homedir(), env: process.env, script: '' }).files;
    const text = read(spec.file);
    if (text === null) return false;
    if (spec.content !== undefined) return text.includes(adapters.MARK) && (event !== 'hold' || text.includes("'tool.execute.before'")) && fs.existsSync(JSON.parse(/^const SCRIPT = (".*");$/m.exec(text)[1]));
    return without(parse(spec.file, text), tool).ours.some(([, entry]) => (entry.hooks || [entry]).some((h) => isOurs(h, tool) && (!event || new RegExp(`\\shook ${tool} ${event}(?:\\s|$)`).test([h.command, h.bash, ...(h.args || [])].filter(Boolean).join(' '))) && fs.existsSync(scriptOf(h))));
  } catch { return false; }
}

// Undoes the quoting that adapters.js put around the path.
function scriptOf(h) {
  if (Array.isArray(h.args)) return h.args[0];
  const m = /^node (?:'(.*)'|"(.*)") hook /.exec(h.command ?? h.bash);
  return m[1] === undefined ? m[2] : m[1].replace(/'\\''/g, "'");
}

const backupName = (file) => `${path.basename(file)}.parking-note-backup-`;
function backups(file) {
  const dir = path.dirname(file);
  try { return fs.readdirSync(dir).filter((f) => f.startsWith(backupName(file))).sort().reverse()
    .flatMap((f) => { try { return [read(path.join(dir, f))]; } catch { return []; } }); } catch { return []; }
}

// Everything is worked out before anything is written, so an error changes nothing.
function plan(action, tool, ctx) {
  const out = [];
  for (const raw of adapters.get(tool, ctx).files) {
    const spec = { ...raw };
    try { spec.file = fs.realpathSync(raw.file); } catch { /* new file */ }
    const before = read(spec.file);
    const own = spec.content !== undefined;
    let after;
    if (own) after = ownFile(action, spec, before);
    else if (action === 'install') after = merged(before, spec, tool);
    else after = unmerged(before, spec, tool, backups(spec.file));
    if (after !== before) {
      // Our own file is only worth a backup when it is not exactly what we wrote.
      out.push({ file: spec.file, before, after, own: own && before === spec.content });
    }
  }
  return out;
}

function apply(changes) {
  const lines = [];
  for (const { file, before, after, own } of changes) {
    if (read(file) !== before) throw new Error(`${file} was changed by something else just now. Run this again.`);
    let mode = 0o600;
    if (before !== null) {
      mode = fs.statSync(file).mode & 0o777;
      if (!own) {
        const bak = path.join(path.dirname(file), backupName(file) + new Date().toISOString().replace(/[:.]/g, '-'));
        fs.copyFileSync(file, bak, fs.constants.COPYFILE_EXCL);
        lines.push(`  backup: ${bak}`);
      }
    }
    if (after === null) fs.unlinkSync(file);
    else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeAtomic(file, after, mode);
      if (process.platform !== 'win32') fs.chmodSync(file, mode);
    }
    lines.push(`  ${after === null ? 'removed' : before === null ? 'created' : 'changed'}: ${file}`);
  }
  return lines;
}

function main(action, name, dry, say) {
  const known = adapters.names;
  if (name !== 'all' && !known.includes(name)) {
    return say({ ok: false, message: `${name ? `Unknown tool: ${clean(name)}. ` : ''}Use: park ${action} <${[...known, 'all'].join('|')}> [--dry-run]` });
  }
  if (action === 'install' && process.platform === 'win32') {
    return say({ ok: false, message: 'park install has not been tried on Windows yet, so it is switched off there. The terminal command works without it.' });
  }
  const ctx = { home: os.homedir(), env: process.env, node: process.execPath, script: fs.realpathSync(path.join(__dirname, '..', 'bin', 'park.js')) };
  if (action === 'install' && /[\\/]_npx[\\/]/.test(ctx.script)) {
    return say({ ok: false, message: 'park is running from a temporary npx folder, which can disappear. Install the package first, then run this again.' });
  }
  const lines = [];
  let found = false;
  let ok = true;
  for (const tool of name === 'all' ? known : [name]) {
    const a = adapters.get(tool, ctx);
    if (a.unsupported) { lines.push(`${a.title}: ${a.unsupported}`); if (name !== 'all') ok = false; continue; }
    if (name === 'all' && !fs.existsSync(a.dir)) { lines.push(`${a.title}: not found on this computer, skipped`); continue; }
    found = true;
    try {
      const changes = plan(action, tool, ctx);
      if (!changes.length) lines.push(`${a.title}: ${action === 'install' ? 'already set up' : 'nothing of ours to remove'}, no change`);
      else if (dry) {
        lines.push(`${a.title}: this would change (nothing written)`);
        for (const c of changes) {
          const verb = c.after === null ? 'remove' : c.before === null ? 'create' : 'change';
          lines.push(`${verb} ${c.file}`, diff(c.before, c.after));
        }
      } else {
        lines.push(`${a.title}: ${action === 'install' ? 'set up' : 'removed'}`, ...apply(changes));
        lines.push(...(action === 'install' ? a.after : a.gone ? [a.gone] : []).map((l) => `  ${l}`));
      }
    } catch (e) { ok = false; lines.push(`${a.title}: ${e.message}`); }
  }
  if (!found && name === 'all') lines.push(`Nothing was ${action === 'install' ? 'set up. Start your coding tool once, then run this again, or name the tool: park install claude' : 'removed.'}`);
  return say({ ok, message: lines.join('\n') });
}

module.exports = { main, isSetUp, plan, apply, merged, unmerged };
