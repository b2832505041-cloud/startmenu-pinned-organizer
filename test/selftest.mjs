/**
 * selftest.mjs — offline checks for the codec and the plan builder.
 * selftest.mjs — 编解码器与方案构建器的离线自检。
 *
 * Run: node test/selftest.mjs
 * All checks are read-only: nothing is ever written to start2.bin.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';

import { buildLayout, decrypt, defaultStart2Path, encrypt, flattenPinned, readLayout } from '../src/start2-core.mjs';
import { buildPinnedList, describeLayout } from '../src/layout.mjs';

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL ${name}\n       ${e.message}`);
  }
}

console.log('startmenu-pinned-organizer self-test / 自检\n');

// ---------------------------------------------------------------- codec tests

const MAGIC = Buffer.from('0123456789abcdef');
const HCONST = Buffer.from('fedcba9876543210');

check('encrypt/decrypt round-trip keeps plaintext identical', () => {
  const plain = JSON.stringify({ pinnedList: [{ id: 'W~C:\\Example\\App.exe', pinnedBy: 4 }] });
  const bin = encrypt(plain, { magic: MAGIC, headerConst: HCONST, timestamp: 1700000000000 });
  assert.equal(decrypt(bin), plain);
});

check('header magic and const survive a round-trip', () => {
  const bin = encrypt('{"pinnedList":[]}', { magic: MAGIC, headerConst: HCONST, timestamp: 1700000000000 });
  assert.deepEqual(bin.subarray(0, 16), MAGIC);
  assert.deepEqual(bin.subarray(16, 32), HCONST);
});

check('totalLen field matches the real ciphertext length', () => {
  const plain = 'x'.repeat(5000);
  const bin = encrypt(plain, { magic: MAGIC, headerConst: HCONST, timestamp: 1700000000000 });
  const total = bin.readUInt32LE(0x28);
  // Layout: head(44) + padding(512, split around the ciphertext) + ciphertext.
  assert.equal(total, bin.length - 44);
  // Ciphertext is PKCS#7-padded, so it is a multiple of 16 and covers the payload.
  const ctLen = total - 512;
  assert.equal(ctLen % 16, 0);
  assert.ok(ctLen >= Buffer.byteLength(plain));
  assert.equal(decrypt(bin), plain);
});

check('unicode payloads survive (CJK folder names)', () => {
  const plain = JSON.stringify({ pinnedList: [{ id: '{x}', pinType: 2, name: '浏览器', items: [] }] });
  const bin = encrypt(plain, { magic: MAGIC, headerConst: HCONST, timestamp: 1700000000000 });
  assert.equal(decrypt(bin), plain);
});

check('different timestamps produce different ciphertext', () => {
  const plain = '{"pinnedList":[]}';
  const a = encrypt(plain, { magic: MAGIC, headerConst: HCONST, timestamp: 1700000000000 });
  const b = encrypt(plain, { magic: MAGIC, headerConst: HCONST, timestamp: 1700000001000 });
  assert.notDeepEqual(a.subarray(44), b.subarray(44));
});

check('buildLayout is self-consistent', () => {
  const json = { pinnedList: [{ id: 'W~C:\\Example\\App.exe', pinnedBy: 4 }], otherState: 1 };
  const { plain, bin } = buildLayout(json, { magic: MAGIC, headerConst: HCONST, timestamp: 1700000000000 });
  assert.equal(decrypt(bin), plain);
  assert.deepEqual(JSON.parse(plain).otherState, 1, 'unknown top-level keys must be preserved');
});

check('flattenPinned walks folders and standalone pins', () => {
  const list = [
    { id: 'A', pinnedBy: 4 },
    { id: '{f}', pinType: 2, name: 'Group', items: [{ id: 'B' }, { id: 'C' }] },
  ];
  const flat = flattenPinned(list);
  assert.equal(flat.length, 3);
  assert.equal(flat.filter((f) => f.folder === 'Group').length, 2);
});

// ------------------------------------------------------------ plan-builder tests

const APPS = [
  { Name: 'Chrome', AppID: 'Chrome' },
  { Name: 'Edge', AppID: 'MSEdge' },
  { Name: 'Notepad', AppID: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App' },
  { Name: 'Uninstall Tool', AppID: 'C:\\Tools\\uninst.exe' },
];

check('plan groups entries into folders and pins standalone items', () => {
  const plan = { standalone: ['Notepad'], groups: [{ name: 'Browsers', items: ['Chrome', 'Edge'] }] };
  const { pinnedList, report } = buildPinnedList(plan, APPS, { pinnedList: [] });
  assert.equal(report.totalPins, 3);
  assert.equal(report.folders, 1);
  assert.equal(pinnedList[0].id, 'P~Microsoft.WindowsNotepad_8wekyb3d8bbwe!App');
  assert.equal(pinnedList[1].name, 'Browsers');
  assert.equal(pinnedList[1].items.length, 2);
  assert.ok(pinnedList[1].id.startsWith('{') && pinnedList[1].id.endsWith('}'));
});

check('AppID-style entries are passed through with the right prefix', () => {
  const plan = { standalone: ['C:\\Tools\\uninst.exe'] };
  const { pinnedList } = buildPinnedList(plan, APPS, { pinnedList: [] });
  assert.equal(pinnedList[0].id, 'W~C:\\Tools\\uninst.exe');
});

check('exclude patterns filter by display name', () => {
  const plan = { groups: [{ name: 'Tools', items: ['Chrome', 'Uninstall Tool'] }], exclude: ['^Uninstall'] };
  const { pinnedList } = buildPinnedList(plan, APPS, { pinnedList: [] });
  assert.equal(pinnedList[0].items.length, 1);
});

check('unknown names are reported, never silently pinned', () => {
  const plan = { standalone: ['Does Not Exist'] };
  const { report, pinnedList } = buildPinnedList(plan, APPS, { pinnedList: [] });
  assert.equal(report.missing.length, 1);
  assert.equal(pinnedList.length, 0);
});

check('keepUnlisted preserves pins absent from the plan (default)', () => {
  const current = { pinnedList: [{ id: 'W~Chrome', pinnedBy: 4 }, { id: 'W~MSEdge', pinnedBy: 4 }] };
  const { pinnedList, report } = buildPinnedList({ groups: [{ name: 'B', items: ['Chrome'] }] }, APPS, current);
  const ids = flattenPinned(pinnedList).map((f) => f.id);
  assert.ok(ids.includes('W~MSEdge'), 'unlisted pin should be kept');
  assert.equal(report.preservedUnlisted, 1);
});

check('drop-unlisted removes pins absent from the plan', () => {
  const current = { pinnedList: [{ id: 'W~Chrome', pinnedBy: 4 }, { id: 'W~MSEdge', pinnedBy: 4 }] };
  const { report } = buildPinnedList(
    { keepUnlisted: false, groups: [{ name: 'B', items: ['Chrome'] }] },
    APPS,
    current,
  );
  assert.equal(report.dropped.length, 1);
});

check('existing folder ids are reused so the folder is not recreated', () => {
  const current = {
    pinnedList: [{ id: '{existing-folder}', pinType: 2, name: 'Browsers', items: [{ id: 'W~Chrome', pinnedBy: 4 }] }],
  };
  const { pinnedList } = buildPinnedList({ groups: [{ name: 'Browsers', items: ['Chrome', 'Edge'] }] }, APPS, current);
  assert.equal(pinnedList[0].id, '{existing-folder}');
});

check('an entry cannot be pinned twice', () => {
  const plan = { standalone: ['Chrome'], groups: [{ name: 'B', items: ['Chrome'] }] };
  const { report } = buildPinnedList(plan, APPS, { pinnedList: [] });
  assert.equal(report.duplicateIds.length, 1);
  assert.equal(report.totalPins, 1);
});

check('describeLayout renders folders and standalone pins', () => {
  const text = describeLayout([
    { id: '{f}', pinType: 2, name: 'G', items: [{ id: 'W~Chrome' }] },
    { id: 'W~MSEdge' },
  ]);
  assert.match(text, /\[G\] \(1\)/);
  assert.match(text, /MSEdge/);
});

// --------------------------------------------------- optional live-file checks

const live = defaultStart2Path();
if (fs.existsSync(live)) {
  console.log(`\nlive file found / 发现本机文件: ${live}`);
  check('live start2.bin decrypts to JSON with a pinnedList', () => {
    const { json } = readLayout(live);
    assert.ok(Array.isArray(json.pinnedList), 'pinnedList must be an array');
  });
  check('live layout survives an encrypt/decrypt round-trip', () => {
    const { json, magic, headerConst } = readLayout(live);
    const { plain, bin } = buildLayout(json, { magic, headerConst, timestamp: 1700000000000 });
    assert.equal(decrypt(bin), plain);
    const back = JSON.parse(decrypt(bin));
    assert.equal(back.pinnedList.length, json.pinnedList.length);
  });
} else {
  console.log(`\nno live start2.bin on this machine — skipped live checks (${live})`);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
