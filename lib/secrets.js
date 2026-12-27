'use strict';
// A cautious guess, not a guarantee. Returns a plain description, or null.
const KNOWN = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY/, 'a private key'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, 'an AWS key'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/, 'a GitHub token'],
  [/\bglpat-[A-Za-z0-9_-]{16,}/, 'a GitLab token'],
  [/\b[srp]k[-_][A-Za-z0-9_-]{16,}/, 'an API key'],
  [/\bxox[a-z]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/\bAIza[0-9A-Za-z_-]{30,}/, 'a Google key'],
  [/\b(?:npm|hf)_[A-Za-z0-9]{20,}/, 'an access token'],
  [/\beyJ[A-Za-z0-9_-]{8,2000}\.[A-Za-z0-9_-]{8,}/, 'a login token'],
  [/\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/:@]*:[^\s/@]+@/i, 'an address with a password in it'],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{16,}/i, 'a login token'],
];
const LABELLED = /(?:pass(?:word|wd|phrase|code)?|pwd|secret|token|api[ _-]?key|access[ _-]?key|credentials?)["']?(\s*[:=]\s*|\s+is\s+)["']?([^\s"',;]{4,})/gi;

function looksSecret(text) {
  for (const [re, what] of KNOWN) if (re.test(text)) return what;
  for (const m of text.matchAll(LABELLED)) {
    const value = m[2].replace(/[.!?)]+$/, '');
    const rest = text.slice(m.index + m[0].length).split('\n')[0].trim();
    const odd = /[0-9]/.test(value) || /[^A-Za-z0-9]/.test(value);
    if (value.length >= 4 && (odd || (/[:=]/.test(m[1]) && value.length >= 6 && !rest))) return 'a password or key';
  }
  for (const w of text.match(/[A-Za-z0-9+/_=-]{24,}/g) || []) {
    if (/^[0-9a-f-]+$/i.test(w) && w.length !== 32 && w.length !== 64) continue; // commit ids, UUIDs
    if (/^[0-9a-f]{32}$|^[0-9a-f]{64}$/i.test(w)) return 'a long random code';
    const parts = w.split(/[/_=-]+/);
    if (parts.some((p) => p.length >= 20 && /[a-z]/.test(p) && /[A-Z]/.test(p) && (p.match(/[0-9]/g) || []).length >= 2)) return 'a long random code';
  }
  return null;
}

module.exports = { looksSecret };
