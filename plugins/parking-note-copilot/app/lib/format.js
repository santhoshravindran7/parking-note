'use strict';
const path = require('path');

// Removes whole terminal sequences, then any control or text-direction characters left.
function clean(s) {
  return String(s)
    .replace(/(?:\x1b\]|\x9d)[^\x07\x1b\x9c\x9d\n]*(?:\x07|\x1b\\|\x9c)/g, '')
    .replace(/(?:\x1b[PX^_]|[\x90\x98\x9e\x9f])[^\x1b\x9c\x90\x98\x9e\x9f\n]*(?:\x1b\\|\x9c)/g, '')
    .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[ -/]*[0-~]?/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '');
}
const cleanLine = (s) => clean(String(s).replace(/[\r\n\t]+/g, ' '));
// For names other people chose (commit titles, branches, files). Cut first, then clean.
// Characters that nobody can see go too: a person would miss them, a model would read them.
const HIDDEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const plainLine = (s) => cleanLine(String(s).replace(HIDDEN, ''));
const MAX_NAME = 200;
const name = (s) => (s.length > MAX_NAME ? `${plainLine(s.slice(0, MAX_NAME).replace(/[\ud800-\udbff]$/, ''))}…` : plainLine(s));

const n = (count, one, many = one + 's') => `${count} ${count === 1 ? one : many}`;

function ago(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 'at an unknown time';
  const min = Math.floor((now - t) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${n(min, 'minute')} ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${n(hours, 'hour')} ago`;
  const d = new Date(t);
  const two = (x) => String(x).padStart(2, '0');
  const when = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
  return `${n(Math.floor(hours / 24), 'day')} ago (${when})`;
}

function factLines(f) {
  if (!f) return [];
  const out = [];
  if (f.switched) out.push(`Branch: now ${name(f.branchNow || 'no branch')}, was ${name(f.branchThen || 'no branch')}`);
  if (f.lost) out.push('Commits: cannot compare, the commit you were on is gone');
  else if (f.commits) {
    const count = f.more ? `more than ${f.commits - 1} commits` : n(f.commits, f.moved ? 'commit' : 'new commit');
    out.push(f.moved ? `${count} here that you did not have then:` : `${count}:`);
    for (const t of f.titles) out.push(`  - ${name(t) || '(no title)'}`);
    if (f.commits > f.titles.length) out.push(`  - and ${f.more ? 'many' : f.commits - f.titles.length} more`);
  } else if (f.moved) out.push('The branch was moved back to an earlier commit');
  if (f.files && f.files.length) {
    const names = f.files.slice(0, 3).map(name).join(', ');
    out.push(`${n(f.files.length, 'file')} changed: ${names}${f.files.length > 3 ? `, and ${f.files.length - 3} more` : ''}`);
  }
  if (!out.length && f.commits === 0 && f.files && !f.files.skipped) out.push('Nothing changed in the project since then');
  return out;
}

const indent = (s, pad) => s.split('\n').map((l) => (l ? pad + l : l)).join('\n');

// Models get long notes shortened, so that one note cannot fill the whole conversation.
const cut = (text, maxChars = Infinity) => (text.length > maxChars
  ? `${text.slice(0, maxChars).replace(/[\ud800-\udbff]$/, '')}…\n(run park in a terminal to see all of it)` : text);

// items: [{ note, number, facts }]
function notesText(items, total, { root, maxChars = Infinity, codeOf } = {}) {
  const lines = [];
  if (total > 1) lines.push(`${total} parked notes in ${name(path.basename(root) || root)}`, '');
  items.forEach(({ note, number, facts }, i) => {
    if (i) lines.push('');
    const on = note.git && note.git.branch ? ` on ${name(String(note.git.branch))}` : '';
    const mark = codeOf ? `[${number}-${codeOf(note)}] ` : total > 1 ? `${number}. ` : '';
    lines.push(`${mark}You parked this ${ago(note.at)}${on}${note.hold === true ? ', ON HOLD' : ''}:`);
    lines.push(indent(cut(clean(note.text), maxChars), '    '));
    lines.push(...factLines(facts).map((l) => `  ${l}`));
  });
  if (items.length < total) lines.push('', `${n(total - items.length, 'older note')} not shown. Run: park`);
  return lines.join('\n');
}

module.exports = { clean, cleanLine, ago, notesText, n, indent, cut, plainLine };
