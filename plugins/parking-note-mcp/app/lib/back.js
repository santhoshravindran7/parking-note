'use strict';
// "park back": opens the AI session a note was left in, in the folder it was opened in.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const store = require('./store');
const git = require('./git');
const { clean, ago, n, indent, cut, plainLine } = require('./format');
const { isHeld } = require('./hold');

const TOOLS = {
  claude: { title: 'Claude Code', run: (id) => ['claude', '--resume', id] },
  codex: { title: 'Codex', run: (id) => ['codex', 'resume', id] },
  gemini: { title: 'Gemini CLI', run: (id) => ['gemini', '--resume', id] },
  opencode: { title: 'OpenCode', run: (id) => ['opencode', '--session', id] },
  copilot: { title: 'Copilot CLI', run: (id) => ['copilot', `--resume=${id}`] },
};
const toolOf = (name) => (Object.prototype.hasOwnProperty.call(TOOLS, name) ? TOOLS[name] : null);
// Must not look like an option.
const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/;
const COMPARED = 12;
const BUDGET_MS = 4000;

function sessionOf(tool, input, dir) {
  const id = input.session_id ?? input.sessionId;
  return toolOf(tool) && typeof id === 'string' && ID.test(id) ? { id, dir } : undefined;
}

// Every open note, newest first. The numbers of "park list" and "park back".
function everything() {
  const troubles = [];
  const rows = [];
  for (const f of store.all()) {
    if (f.corrupt || f.unreadable || f.newer) troubles.push(`Cannot read all of ${f.file}`);
    for (const note of f.notes) rows.push({ note, root: f.project || f.file });
  }
  rows.sort((a, b) => (Date.parse(b.note.at) || 0) - (Date.parse(a.note.at) || 0));
  return { rows, troubles };
}

const short = (dir) => {
  const home = store.real(os.homedir());
  return plainLine(dir === home || dir.startsWith(home + '/') ? `~${dir.slice(home.length)}` : dir);
};

function since(f) {
  if (!f) return null;
  const out = [];
  if (f.switched) out.push('on another branch now');
  if (f.lost) out.push('the commit you were on is gone');
  else if (f.commits) out.push(f.more ? `more than ${f.commits - 1} commits since` : `${n(f.commits, 'new commit')} since`);
  if (f.files && f.files.length) out.push(`${n(f.files.length, 'file')} changed`);
  if (!out.length && f.commits === 0 && f.files && !f.files.skipped) out.push('nothing changed since');
  return out.length ? out.join(', ') : null;
}

function board({ maxChars = 300 } = {}) {
  const { rows, troubles } = everything();
  const end = Date.now() + BUDGET_MS;
  const compare = new Map();
  const out = rows.flatMap(({ note, root }, i) => {
    let facts = null;
    if (i < COMPARED && note.git && Date.now() < end && fs.existsSync(root)) {
      if (!compare.has(root)) compare.set(root, git.comparer(root, end - Date.now()));
      facts = since(compare.get(root)(note.git));
    }
    const tool = note.session && toolOf(note.tool);
    const where = [short(root), ago(note.at), tool ? tool.title : null, isHeld(note) ? 'ON HOLD' : null].filter(Boolean).join(' · ');
    return [`${i + 1}. ${where}`, indent(cut(clean(note.text), maxChars), '     '), ...(facts ? [`   ${facts}`] : []), ''];
  });
  if (!rows.length) return { ok: true, message: [...troubles, 'No parked notes anywhere.'].join('\n') };
  if (rows.some((r) => r.note.session)) out.push('Go back to one: park back 1');
  else out.pop();
  return { ok: true, message: [...troubles, ...out].join('\n') };
}

const quote = (s) => (/^[\w./=@:-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

// Works out what to open. Never throws, never starts anything.
function find(cwd, number) {
  const { rows } = everything();
  if (!rows.length) return { ok: false, message: 'No parked notes anywhere.' };
  let row;
  if (number === undefined) {
    // The newest one here that has a session, else the newest one anywhere.
    const here = store.lookup(cwd).root;
    const open = rows.filter((r) => r.note.session);
    row = open.find((r) => r.root === here) || open[0];
    if (!row) return { ok: false, message: 'None of your notes was left inside an AI session, so there is none to open again. To see them: park list' };
  } else row = rows[number - 1];
  if (!row) return { ok: false, message: `There is no note ${number}. To see them: park list` };
  const { note, root } = row;
  const line = `    ${cut(clean(note.text), 300).replace(/\n/g, '\n    ')}`;
  const tool = toolOf(note.tool);
  const s = note.session;
  if (!tool || !s || typeof s.id !== 'string' || !ID.test(s.id)) {
    return { ok: false, message: `This note was not left inside an AI session, so there is none to open again:\n${line}\nIts folder: ${short(root)}` };
  }
  const dir = typeof s.dir === 'string' ? s.dir : root;
  if (!path.isAbsolute(dir) || /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(dir)) return { ok: false, message: `The folder of that session has a name that cannot be used here: ${short(dir)}` };
  if (!fs.existsSync(dir)) return { ok: false, message: `The folder of that session is gone: ${short(dir)}` };
  const command = tool.run(s.id);
  return { ok: true, tool, dir, command, line, typed: `cd ${quote(dir)} && ${command.join(' ')}` };
}

// Inside a tool, or with no terminal, we can only say what to type.
function tell(cwd, number) {
  const f = find(cwd, number);
  return f.ok ? { ok: true, message: `To go back to this ${f.tool.title} session:\n${f.line}\n\nType this in a terminal:\n${f.typed}` } : f;
}

function open(cwd, number) {
  const f = find(cwd, number);
  if (!f.ok) return f;
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.platform === 'win32') return tell(cwd, number);
  process.stdout.write(`Opening your ${f.tool.title} session in ${short(f.dir)}\n${f.line}\n`);
  // An argument list, never a shell.
  const r = spawnSync(f.command[0], f.command.slice(1), { cwd: f.dir, stdio: 'inherit' });
  if (r.error) return { ok: false, message: `${f.tool.title} did not start (${r.error.code || r.error.message}). Type this instead:\n${f.typed}` };
  return { ok: r.status === 0, quiet: true };
}

// "back" and "back 2" go back. Other words that start with "back" are a note.
function words(text) {
  const m = /^back(?:\s+([1-9]\d{0,5}))?$/.exec(text);
  return m ? { number: m[1] === undefined ? undefined : Number(m[1]) } : null;
}

module.exports = { sessionOf, board, open, tell, words };
