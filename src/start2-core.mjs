/**
 * start2-core.mjs — Windows 11 Start Menu pinned-layout (start2.bin) codec.
 * start2-core.mjs — Windows 11 开始菜单固定布局（start2.bin）编解码核心。
 *
 * The file is a small binary container:
 *   0x00..0x0F  magic (16 bytes, copied from the original file)
 *   0x10..0x1F  header const (16 bytes, copied from the original file)
 *   0x20        uint32 LE  ftLow   (FILETIME low 32 bits, used as seed material)
 *   0x24        uint32 LE  ftHigh  (FILETIME high 32 bits)
 *   0x28        uint32 LE  totalLen = ciphertext length + 0x200
 *   0x2C..      prePad random bytes, then AES-256-CBC ciphertext, then tail padding
 *
 * Plaintext is UTF-8 JSON: { pinnedList: [...], ...otherKeys }
 *
 * MIT License. No warranty — always back up before writing.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Standard MT19937, matching the generator Windows uses for key material. */
export class MT19937 {
  constructor(seed) {
    this.mt = new Uint32Array(624);
    this.idx = 624;
    this.mt[0] = seed >>> 0;
    for (let i = 1; i < 624; i++) {
      const s = (this.mt[i - 1] ^ (this.mt[i - 1] >>> 30)) >>> 0;
      this.mt[i] = (Math.imul(1812433253, s) + i) >>> 0;
    }
  }
  twist() {
    for (let i = 0; i < 624; i++) {
      const y = ((this.mt[i] & 0x80000000) | (this.mt[(i + 1) % 624] & 0x7fffffff)) >>> 0;
      this.mt[i] = (this.mt[(i + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)) >>> 0;
    }
    this.idx = 0;
  }
  gen() {
    if (this.idx >= 624) this.twist();
    let y = this.mt[this.idx++];
    y ^= y >>> 11;
    y = (y ^ ((y << 7) & 0x9d2c5680)) >>> 0;
    y = (y ^ ((y << 15) & 0xefc60000)) >>> 0;
    y ^= y >>> 18;
    return y >>> 0;
  }
  discard(n) {
    for (let i = 0; i < n; i++) this.gen();
  }
}

function uniformUint(mt, r) {
  if (r === 0) return 0;
  if (r === 0xffffffff) return mt.gen();
  const b = (r + 1) >>> 0;
  for (;;) {
    const v = mt.gen();
    if (!(Math.floor(0xffffffff / b) <= Math.floor(v / b) && 0xffffffff % b !== r)) return v % b;
  }
}

/** Deterministic printable-ASCII key/IV material derived from a seed. */
export function alphaNumeric(seed, len) {
  const mt = new MT19937(seed >>> 0);
  let v;
  do {
    v = mt.gen();
  } while (Math.floor(v / 0x3e9) > 0x417873);
  mt.discard(v % 0x3e9);
  const out = Buffer.alloc(len);
  for (let i = 0; i < len; i++) {
    do {
      v = mt.gen();
    } while (Math.floor(v / 0x60) > 0x2aaaaa9);
    out[i] = (v % 0x60) + 0x20;
  }
  return out;
}

const SEED_XOR_SYM = 0x3b21d91e;
const SEED_XOR_PAD = 0x00af4d97;

function deriveKeyIv(ftLow, ftHigh) {
  const m = new MT19937((ftHigh ^ ftLow ^ SEED_XOR_SYM) >>> 0);
  const keySeed = m.gen();
  const keyLen = 64 + uniformUint(m, 64);
  const ivSeed = m.gen();
  return { key: alphaNumeric(keySeed, keyLen).subarray(0, 32), iv: alphaNumeric(ivSeed, 16) };
}

/** Decrypt a start2.bin buffer into its plaintext JSON string. */
export function decrypt(buf) {
  const ftLow = buf.readUInt32LE(0x20);
  const ftHigh = buf.readUInt32LE(0x24);
  const totalLen = buf.readUInt32LE(0x28);
  const ctLen = totalLen - 0x200;
  const padMt = new MT19937((SEED_XOR_PAD ^ ftLow) >>> 0);
  const prePad = padMt.gen() & 0x1ff;
  const ct = buf.subarray(0x2c + prePad, 0x2c + prePad + ctLen);
  const { key, iv } = deriveKeyIv(ftLow, ftHigh);
  const d = crypto.createDecipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}

/**
 * Encrypt a plaintext JSON string into a start2.bin buffer.
 * `magic` and `headerConst` are reused from the existing file so we never
 * invent header bytes; a fresh FILETIME stamp is generated for the new key.
 */
export function encrypt(plainStr, { magic, headerConst, timestamp = Date.now() } = {}) {
  const payload = Buffer.from(plainStr, 'utf8');
  // .NET FILETIME: 100-ns ticks since 1601-01-01.
  const ftBig = (BigInt(timestamp) + 11644473600000n) * 10000n;
  const ftLow = Number(ftBig & 0xffffffffn) >>> 0;
  const ftHigh = Number((ftBig >> 32n) & 0xffffffffn) >>> 0;
  const { key, iv } = deriveKeyIv(ftLow, ftHigh);
  const c = crypto.createCipheriv('aes-256-cbc', key, iv);
  const ct = Buffer.concat([c.update(payload), c.final()]);
  const padMt = new MT19937((SEED_XOR_PAD ^ ftLow) >>> 0);
  const prePad = padMt.gen() & 0x1ff;
  const pad = Buffer.alloc(512);
  for (let i = 0; i < 512; i++) pad[i] = padMt.gen() & 0xff;

  const head = Buffer.alloc(44);
  if (magic) magic.copy(head, 0);
  if (headerConst) headerConst.copy(head, 16);
  head.writeUInt32LE(ftLow, 0x20);
  head.writeUInt32LE(ftHigh, 0x24);
  head.writeUInt32LE(ct.length + 0x200, 0x28);
  return Buffer.concat([head, pad.subarray(0, prePad), ct, pad.subarray(prePad, 512)]);
}

export const START_MENU_HOST_PACKAGE = 'Microsoft.Windows.StartMenuExperienceHost_cw5n1h2txyewy';

/**
 * Resolve the start2.bin path for the current user.
 * Falls back to a recursive search when the well-known layout changes.
 */
export function defaultStart2Path() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const direct = path.join(localAppData, 'Packages', START_MENU_HOST_PACKAGE, 'LocalState', 'start2.bin');
  if (fs.existsSync(direct)) return direct;
  const root = path.join(localAppData, 'Packages', START_MENU_HOST_PACKAGE);
  if (!fs.existsSync(root)) return direct;
  for (const dir of ['LocalState', 'TempState', 'RoamingState']) {
    const p = path.join(root, dir, 'start2.bin');
    if (fs.existsSync(p)) return p;
  }
  const stack = [root];
  while (stack.length) {
    const cur = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.name.toLowerCase() === 'start2.bin') return p;
    }
  }
  return direct;
}

/** Read + decrypt the live layout. */
export function readLayout(file = defaultStart2Path()) {
  const buf = fs.readFileSync(file);
  const magic = Buffer.from(buf.subarray(0, 16));
  const headerConst = Buffer.from(buf.subarray(16, 32));
  const json = JSON.parse(decrypt(buf));
  return { file, buf, magic, headerConst, json };
}

/** Build a new start2.bin buffer from a layout object, reusing header bytes. */
export function buildLayout(json, { magic, headerConst, timestamp } = {}) {
  const plain = JSON.stringify(json);
  return { plain, bin: encrypt(plain, { magic, headerConst, timestamp }) };
}

/** Flatten a pinnedList into [{ id, name, folder|null }]. */
export function flattenPinned(pinnedList = []) {
  const out = [];
  for (const e of pinnedList) {
    if (e && e.pinType === 2 && Array.isArray(e.items)) {
      for (const it of e.items) out.push({ id: it.id, name: it.name ?? null, folder: e.name ?? null });
    } else if (e) {
      out.push({ id: e.id, name: e.name ?? null, folder: null });
    }
  }
  return out;
}

/** Human-readable short name for an AppID / AUMID. */
export function shortId(id) {
  const bare = String(id).replace(/^[WP]~/, '');
  return bare.split('\\').pop().replace(/\.(exe|lnk|url|bat)$/i, '');
}
