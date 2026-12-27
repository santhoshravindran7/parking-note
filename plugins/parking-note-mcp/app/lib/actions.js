'use strict';
// What the terminal command and the hooks share.
const crypto = require('crypto');
const store = require('./store');
const git = require('./git');
const { looksSecret } = require('./secrets');
const hold = require('./hold');
const { clean, ago, notesText, n, indent, cut, plainLine } = require('./format');

const TITLES = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', opencode: 'OpenCode', copilot: 'Copilot CLI' };
const BUDGET = { cli: 6000, hook: 1500, mcp: 3000 };

function save(cwd, text, { tool, anyway = false, mode = 'cli', typeThis = '/park', session, holds, literal = false, maxChars }) {
  const held = literal || mode === 'mcp' ? null : hold.words(text);
  if (held !== null) text = held;
  if (!text.trim()) return { ok: false, message: 'Nothing to park: the line is empty.' };
  const secret = anyway ? null : looksSecret(text);
  if (secret && mode === 'mcp') {
    // A model reads this one. It must not learn a way around the check.
    return {
      ok: false, secret: true,
      message: `NOT saved: this looks like it contains ${secret}. Notes are plain text on this computer. Tell the person that. Do not change the line and try again yourself. They can take that part out, or use the park command in their own terminal.`,
    };
  }
  if (secret) {
    const how = mode === 'cli' ? "park --anyway 'your line'" : `${typeThis} --anyway your line`;
    return {
      ok: false, secret: true,
      message: `NOT saved: this looks like it contains ${secret}.\nNotes are plain text on your disk. Take it out, or save it as it is with: ${how}`,
    };
  }
  const p = store.projectOf(cwd);
  const snap = p.git ? git.snapshot(p.root, BUDGET[mode]) : null;
  const { note, setAside } = store.add(p.root, { text, tool, git: snap, ...(session && { session }), ...(held !== null && { hold: true }) });
  // Copilot cannot show a note by itself, so do not promise it.
  const later = mode === 'mcp' ? 'It does not come back by itself: ask for your parking notes, or run park in a terminal'
    : tool === 'copilot' ? `Type ${typeThis} to see this when you come back` : 'You will see this when you come back';
  let message = `Parked. ${later}:\n${indent(cut(clean(note.text), maxChars), '    ')}`;
  if (held !== null) message += `\n${holdLine(tool, mode, holds)}\nTo let go: ${mode === 'cli' ? 'park' : typeThis} done`;
  if (setAside) message += `\nThe old notes file was damaged. A copy is in ${setAside}`;
  return { ok: true, note, root: p.root, message };
}

// Never says "on hold" for a tool that has no hook to stop the AI.
function holdLine(tool, mode, holds) {
  const what = `the AI is stopped when it tries to ${hold.SAYS} from this project`;
  if (mode === 'cli') {
    const ready = Object.entries(TITLES).filter(([t]) => require('./install').isSetUp(t, 'hold')).map(([, title]) => title);
    return ready.length ? `On hold in ${ready.join(', ')}: ${what}. Also in tools where you use the Parking note plugin.`
      : 'NOT holding yet, unless you use the Parking note plugin. To set up a tool: park install claude';
  }
  if (!holds) return `Saved, but NOT holding yet: this tool was set up by an older version. In a terminal, run: park install ${tool}\nThen start a new session.`;
  return `On hold: ${what}.${tool === 'codex' ? ' Codex does this only after you trust the hold hook, which it asks about at start.' : ''}`;
}

function problem(l) {
  if (l.corrupt) return `The notes file for this project is damaged: ${store.fileFor(l.root)}`;
  if (l.unreadable) return `The notes file for this project cannot be read (${l.unreadable}): ${store.fileFor(l.root)}`;
  if (l.newer) return 'These notes were written by a newer version of park. Please update park.';
  return null;
}

// Stays with the note when the others are numbered again.
const codeOf = (note) => crypto.createHash('sha256').update(note.id).digest('hex').slice(0, 6);

function show(cwd, { mode = 'cli', limit = Infinity, maxChars } = {}) {
  const l = store.lookup(cwd);
  const trouble = problem(l);
  if (!l.notes.length) return { count: 0, trouble, root: l.root, message: trouble || 'No parked notes here.' };
  const compare = l.git ? git.comparer(l.root, BUDGET[mode]) : () => null;
  const all = l.notes.map((note, i) => ({ note, number: i + 1 }));
  const items = all.slice(limit === Infinity ? 0 : -limit);
  // Newest first for the time budget; shown in order.
  for (const it of [...items].reverse()) it.facts = compare(it.note.git);
  const text = notesText(items, l.notes.length, { root: l.root, maxChars, codeOf: mode === 'mcp' ? codeOf : undefined });
  return { count: l.notes.length, trouble, root: l.root, message: trouble ? `${text}\n\n${trouble}` : text };
}

// "done" and "done 2" clear notes. "done -1" or "done 1 2" is a slip, not a note: done() refuses it.
// Returns null for other words, else what to pass on to done().
function doneWords(words) {
  const m = /^done((?:\s+[+-]?\d[\d.,-]*)*)$/.exec(words);
  if (!m) return null;
  const rest = m[1].trim();
  return { number: rest === '' ? undefined : /^\d+$/.test(rest) ? Number(rest) : NaN };
}

function done(cwd, number, { maxChars } = {}) {
  if (number !== undefined && !(Number.isInteger(number) && number >= 1)) {
    return { ok: false, message: 'Nothing was cleared or saved. Give one note number, 1 or higher, for example: done 2. To save these words as a note, put -- in front of them.' };
  }
  const l = store.lookup(cwd);
  if (!l.notes.length) return { ok: !problem(l), root: l.root, message: problem(l) || 'No parked notes here.' };
  const picked = number === undefined ? l.notes : l.notes.slice(number - 1, number);
  if (!picked.length) return { ok: false, message: `There is no note ${number}. Open notes: ${l.notes.length}` };
  return cleared(l.root, picked, maxChars);
}

function cleared(root, picked, maxChars) {
  const gone = store.clear(root, picked.map((x) => x.id));
  return { ok: true, root, message: `Cleared ${n(gone.length, 'note')}:\n${gone.map((x) => indent(cut(clean(x.text), maxChars), '    ')).join('\n')}` };
}

// For a model: marks as show() gives them ("2-a1b2c3"), or null for every note.
// All or nothing, and never the notes of a folder above the one that was asked for.
function clearByCode(cwd, marks, { maxChars } = {}) {
  const l = store.lookup(cwd);
  if (l.root !== store.projectOf(cwd).root) {
    return { ok: false, message: `Nothing was cleared: this folder has no notes of its own. The notes shown for it belong to a folder above it: ${plainLine(l.root)}\nIf the person wants those cleared, call again with "project" set to that folder.` };
  }
  if (!l.notes.length) return { ok: !problem(l), root: l.root, message: problem(l) || 'No parked notes here.' };
  const kept = 'Nothing was cleared: a note that is on hold can only be cleared by the person, with park done in a terminal or /park done in their coding tool.';
  if (marks === null) return l.notes.some(hold.isHeld) ? { ok: false, message: kept } : cleared(l.root, l.notes, maxChars);
  const picked = [];
  for (const mark of marks) {
    const m = /^[1-9]\d*-([0-9a-f]{6})$/.exec(mark);
    const fits = m ? l.notes.filter((x) => codeOf(x) === m[1]) : [];
    if (fits.length !== 1) return { ok: false, message: `Nothing was cleared: ${m ? `no open note here has the mark ${mark}` : 'a mark looks like 2-a1b2c3, with the number and the code'}. Call parking_note_show and use the marks it shows now.` };
    picked.push(fits[0]);
  }
  if (picked.some(hold.isHeld)) return { ok: false, message: kept };
  return cleared(l.root, picked, maxChars);
}

function list({ maxNotes = Infinity, maxChars } = {}) {
  const rows = [];
  let left = maxNotes;
  let hidden = 0;
  for (const f of store.all()) {
    if (f.corrupt || f.unreadable || f.newer) rows.push(`Cannot read all of ${f.file}`);
    if (!f.notes.length) continue;
    const shown = left ? f.notes.slice(-left) : [];
    left -= shown.length;
    hidden += f.notes.length - shown.length;
    if (!shown.length) continue;
    rows.push(plainLine(f.project || f.file));
    for (const x of shown) rows.push(`  ${ago(x.at)}\n${indent(cut(clean(x.text), maxChars), '    ')}`);
  }
  if (hidden) rows.push(`${n(hidden, 'more note')} not shown. Run: park list`);
  return { ok: true, message: rows.length ? rows.join('\n') : 'No parked notes anywhere.' };
}

module.exports = { save, show, done, doneWords, clearByCode, list };
