'use strict';
// A note that starts with "hold:" also stops the AI tool from sending work out
// (push, merge, publish, deploy) until the person clears it. It is a brake, not a lock:
// it reads the command the AI wants to run, and a script can hide what it does.
const store = require('./store');
const { clean, cut } = require('./format');

const VALUE = String.raw`(?:"[^"]*"|'[^']*'|[^\s"'])+`;
// Each word fits one branch only, or a long line would take for ever.
const OPTIONS = String.raw`(?:\s+(?:(?:-[cC]|--git-dir|--work-tree|--namespace)\s+${VALUE}|(?!(?:-[cC]|--git-dir|--work-tree|--namespace)\s)-\S+)){0,20}`;
const SENDS = [
  new RegExp(String.raw`\bgit(?:\.exe)?["']?${OPTIONS}\s+(?:push|send-pack|subtree\s+push)(?![\w-])`),
  new RegExp(String.raw`\bgit(?:\.exe)?["']?${OPTIONS}\s+merge(?![\w-])(?!\s+--(?:abort|quit)\b)`),
  /\bgh\s+(?:pr\s+merge|release\s+create|workflow\s+run)\b/,
  /\bgh\s+api\b[^\n;|&]{0,300}\/(?:merge|merges|dispatches)\b/,
  /\bglab\s+mr\s+(?:merge|accept)\b/,
  /\b(?:npm|pnpm|yarn|bun|cargo|poetry|uv|lerna)(?:\s+-\S+)*\s+(?:npm\s+)?publish\b/,
  /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:deploy|release|publish)(?![\w-])/,
  /\btwine\s+upload\b|\bgem\s+push\b|\bdocker\s+(?:image\s+)?push\b/,
  /\b(?:vercel|netlify|wrangler|firebase|fly|flyctl|serverless|sls|cdk|eas|supabase)\b[^\n;|&]{0,300}\s(?:deploy|publish|submit|--prod)\b/,
  /\brailway\s+up\b|\b(?:terraform|tofu|kubectl|pulumi)\b[^\n;|&]{0,300}\s(?:apply|up)\b|\bhelm\s+(?:upgrade|install)\b/,
];
// The AI must not clear the note itself.
const CLEARS = /\bpark(?:ing-note)?(?:\.js)?["']?\s+(?:--\s+)?["']?done\b|\.parking-note\b|\bPARKING_NOTE_HOME\b/;
const TOOL_NAMES = /(?:^|_)(?:merge_pull_request|push_files|create_release)$/;

const SAYS = 'push, merge, publish or deploy';

const isHeld = (note) => note.hold === true;

// "hold: words" -> words, or null.
function words(text) {
  const m = /^\s*hold:[^\S\n]*([^]*)$/i.exec(text);
  return m ? m[1] : null;
}

// Leaves out words that are only talked about, such as a commit message, and keeps
// what a shell would run: bash -c "...", eval "...", "$(...)" and quoted paths.
function run(command) {
  return command
    .replace(/\\\r?\n/g, ' ')
    .replace(/^([^\n]*)<<-?[ \t]*(["']?)(\w+)\2([^\n]*)\n(?:[^]*?\n)??[ \t]*\3(?=\W|$)/gm, (all, before, q, word, after) => (/\b(?:ba|z|da|k)?sh\b/.test(before + after) ? all : `${before}${after}\n`))
    .replace(/"((?:[^"\\]|\\[^])*)"|'([^']*)'/g, (all, two, one, at, whole) => {
      const inner = two ?? one;
      if (!/\s/.test(inner)) return inner;
      if (/(?:\b(?:ba|z|da|k)?sh(?:\s+-\S+){0,5}\s+-[a-z]*c|\beval|\s-[Cc]ommand)\s*$/.test(whole.slice(Math.max(0, at - 80), at)) || (two !== undefined && /\$\(|`/.test(inner))) return ` ; ${inner} ; `;
      return /^[~./$]/.test(inner) && inner.includes('/') ? inner.replace(/\s/g, '_') : '_';
    });
}

function reaches(name, input) {
  if (TOOL_NAMES.test(String(name || ''))) return true;
  let i = input;
  if (typeof i === 'string') { try { i = JSON.parse(i); } catch { /* the command itself */ } }
  const c = i && typeof i === 'object' ? i.command ?? i.cmd ?? i.script : i;
  const command = Array.isArray(c) ? c.join(' ') : typeof c === 'string' ? run(c) : '';
  return CLEARS.test(command) || SENDS.some((r) => r.test(command));
}

// What to tell the AI when it wants to do one of these things and a note says hold. Else null.
function refusal(dirs, name, input) {
  if (!reaches(name, input)) return null;
  const roots = new Set();
  const held = [];
  for (const dir of dirs) {
    const l = store.lookup(dir);
    if (roots.has(l.root)) continue;
    roots.add(l.root);
    held.push(...l.notes.filter(isHeld));
  }
  if (!held.length) return null;
  const list = held.slice(-3).map((x) => `"${cut(clean(x.text), 500).replace(/\s*\n\s*/g, ' ')}"`).join(' and ');
  // One line: Claude Code shows the person only the first.
  return `On hold by the person's parking note: ${list}. Do not ${SAYS} from this project, and do not look for another way to do it. Tell the person what is ready and stop there. Only the person can clear the note.`;
}

module.exports = { words, isHeld, refusal, reaches, SAYS };
