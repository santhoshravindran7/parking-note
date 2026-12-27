'use strict';
// Small line diff for --dry-run.
function diff(a, b) {
  const A = a ? a.replace(/\n$/, '').split('\n') : [];
  const B = b ? b.replace(/\n$/, '').split('\n') : [];
  const w = B.length + 1;
  const t = new Uint32Array((A.length + 1) * w);
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) {
    t[i * w + j] = A[i] === B[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  }
  const rows = [];
  for (let i = 0, j = 0; i < A.length || j < B.length;) {
    if (i < A.length && j < B.length && A[i] === B[j]) { rows.push(['  ', A[i++]]); j++; }
    else if (i < A.length && (j >= B.length || t[(i + 1) * w + j] >= t[i * w + j + 1])) rows.push(['- ', A[i++]]);
    else rows.push(['+ ', B[j++]]);
  }
  const near = rows.map((_, k) => rows.slice(Math.max(0, k - 2), k + 3).some((r) => r[0] !== '  '));
  const out = [];
  rows.forEach((r, k) => { if (near[k]) out.push(r.join('')); else if (near[k - 1] || k === 0) out.push('  ...'); });
  return out.join('\n');
}
module.exports = { diff };
