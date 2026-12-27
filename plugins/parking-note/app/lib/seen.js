'use strict';
// When a session was last active, kept as the time of an empty file. Holds no words.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { home } = require('./store');

const KEEP_MS = 14 * 24 * 3600 * 1000;

// Records "active now" and returns the time before that: 0 if never seen, null if
// it cannot be recorded (then nothing is shown, or it would show with every message).
function mark(session, { onlyNew = false } = {}) {
  if (typeof session !== 'string' || !session) return null;
  if (!fs.existsSync(home())) return 0;
  const dir = path.join(home(), 'seen');
  const file = path.join(dir, crypto.createHash('sha256').update(session).digest('hex').slice(0, 24));
  let before = 0;
  try { before = fs.statSync(file).mtimeMs; } catch {}
  if (before && onlyNew) return before;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!before) fs.writeFileSync(file, '', { mode: 0o600 });
    const now = new Date();
    fs.utimesSync(file, now, now);
  } catch { return null; }
  if (!before) prune(dir);
  return before;
}

function prune(dir) {
  try {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (Date.now() - fs.statSync(p).mtimeMs > KEEP_MS) fs.unlinkSync(p);
    }
  } catch { /* another session is doing the same */ }
}

module.exports = { mark };
