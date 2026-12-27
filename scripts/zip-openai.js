'use strict';
// Builds the ZIP for OpenAI's plugin directory: node scripts/zip-openai.js [file]
// That directory takes no hooks, and takes local MCP servers only from approved partners,
// so this is packaging/openai/ (one skill) plus the part of lib/ that it runs.
// No dependencies: a ZIP is short to write. The same input gives the same bytes.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const SOURCE = path.join(ROOT, 'packaging/openai');
const LIB = ['actions', 'format', 'git', 'hold', 'secrets', 'store']; // what actions.js needs; no hook code

function contents() {
  const out = new Map();
  const walk = (dir, to) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (e.isDirectory()) walk(path.join(dir, e.name), `${to}${e.name}/`);
      else out.set(to + e.name, fs.readFileSync(path.join(dir, e.name)));
    }
  };
  walk(SOURCE, '');
  for (const f of LIB) out.set(`skills/park/scripts/lib/${f}.js`, fs.readFileSync(path.join(ROOT, 'lib', `${f}.js`)));
  out.set('assets/icon.png', fs.readFileSync(path.join(ROOT, 'plugins/parking-note-mcp/assets/icon.png')));
  out.set('LICENSE', fs.readFileSync(path.join(ROOT, 'LICENSE')));
  return out;
}

const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

function zip(files) {
  const parts = [];
  const index = [];
  let at = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name);
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const same = Buffer.alloc(26); // what both headers share
    same.writeUInt16LE(20, 0); // version needed
    same.writeUInt16LE(0x0800, 2); // names are UTF-8
    same.writeUInt16LE(8, 4); // deflate
    same.writeUInt16LE(0x21, 8); // 1 January 1980
    same.writeUInt32LE(crc32(data), 10);
    same.writeUInt32LE(packed.length, 14);
    same.writeUInt32LE(data.length, 18);
    same.writeUInt16LE(n.length, 22);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(0x031e, 4); // made on Unix, so that the file mode counts
    same.copy(entry, 6);
    entry.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    entry.writeUInt32LE(at, 42);
    index.push(entry, n);
    parts.push(Buffer.from('PK\x03\x04'), same, n, packed);
    at += 30 + n.length + packed.length;
  }
  const list = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}

if (require.main === module) {
  const { version } = JSON.parse(fs.readFileSync(path.join(SOURCE, 'plugin.json'), 'utf8'));
  const to = path.resolve(process.argv[2] || path.join(ROOT, 'dist', `parking-note-openai-${version}.zip`));
  const files = contents();
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, zip(files));
  console.log(`${to}\n${[...files.keys()].map((f) => `  ${f}`).join('\n')}`);
}

module.exports = { contents, zip };
