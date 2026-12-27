'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const PARK = path.join(__dirname, '..', 'bin', 'park.js');

test('a session left open shows the note once, after time away', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pn-away-'));
  const env = { ...process.env, PARKING_NOTE_HOME: path.join(dir, 'notes'), PARKING_NOTE_AWAY_MS: '4000' };
  delete env.CLAUDE_PROJECT_DIR;
  const hook = (event, more = {}) => {
    const r = spawnSync('node', [PARK, 'hook', 'claude', event], { cwd: dir, env, encoding: 'utf8', input: JSON.stringify({ cwd: dir, session_id: 's1', prompt: 'hello', ...more }) });
    assert.strictEqual(r.status, 0);
    return r.stdout;
  };
  const wait = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4300);
  assert.strictEqual(hook('activity'), '', 'no note: silent');
  assert.ok(!fs.existsSync(env.PARKING_NOTE_HOME), 'no note: nothing written');
  spawnSync('node', [PARK, 'look at the parser'], { cwd: dir, env });
  assert.strictEqual(hook('activity'), '', 'just parked: silent');
  wait();
  const shown = JSON.parse(hook('activity'));
  assert.match(shown.systemMessage, /look at the parser/);
  assert.ok(!('decision' in shown), 'the message goes through');
  assert.strictEqual(hook('activity'), '', 'only once');
  wait();
  hook('session-start', { source: 'resume' });
  assert.strictEqual(hook('activity'), '', 'not again right after the start note');
});
