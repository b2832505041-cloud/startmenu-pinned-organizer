#!/usr/bin/env node
/**
 * cli.mjs — command line entry for startmenu-pinned-organizer.
 * cli.mjs — 「开始菜单固定区分类整理」命令行入口。
 *
 * Commands / 子命令:
 *   dump                     Decrypt and print the current pinned layout.
 *   apps [--json]            List Start-menu launchable apps (Get-StartApps).
 *   plan   -c plan.json      Preview the classification result (read-only).
 *   apply  -c plan.json [--yes]   Back up, write the new layout, restart the Start menu.
 *   backup [--out DIR]       Snapshot the current start2.bin.
 *   restore <file> [--yes]   Roll back to a snapshot.
 *   unpin  <name|appid>... [--yes]   Unpin entries without uninstalling anything.
 *   shortcuts [--json]       Scan Start-menu shortcuts and flag dead targets.
 *   clean-shortcuts [--yes]  Move dead shortcuts to the backup folder (never deletes).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildLayout,
  decrypt,
  defaultStart2Path,
  flattenPinned,
  readLayout,
  shortId,
} from './start2-core.mjs';
import {
  buildNameMap,
  isStartMenuHostRunning,
  listStartApps,
  pinnedDisplayName,
  scanShortcuts,
  startMenuDirs,
  withStartMenuHostStopped,
} from './win.mjs';
import { buildPinnedList, describeLayout } from './layout.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_BACKUP_DIR = path.resolve(HERE, '..', 'backup');

// ---------------------------------------------------------------- arg parsing

function parseArgs(argv) {
  const flags = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, inline] = a.slice(2).split('=');
      if (inline !== undefined) flags[k] = inline;
      else if (argv[i + 1] && !argv[i + 1].startsWith('-')) flags[k] = argv[++i];
      else flags[k] = true;
    } else if (a === '-c') {
      flags.config = argv[++i];
    } else {
      flags._.push(a);
    }
  }
  return flags;
}

const say = (...m) => console.log(...m);
const warn = (...m) => console.error(...m);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function backupStart2(src, backupDir = DEFAULT_BACKUP_DIR, label = '') {
  fs.mkdirSync(backupDir, { recursive: true });
  const name = `start2-${timestamp()}${label ? '-' + label : ''}.bin`;
  const dst = path.join(backupDir, name);
  fs.copyFileSync(src, dst);
  return dst;
}

/** Load apps + name map, tolerating an empty inventory. */
function loadInventory(inventory) {
  let apps = [];
  if (inventory){
    try{
      const inventoryData = readJson(inventory);
      apps = Array.isArray(inventoryData) ? inventoryData : [inventoryData];
    } catch (e) {
      warn(`警告 / Warning: 无法读取应用清单 (${inventory} 失败): ${e.message}`);
    }
  } else {
    try {
      apps = listStartApps();
    } catch (e) {
      warn(`警告 / Warning: 无法获取应用清单 (Get-StartApps 失败): ${e.message}`);
    }
  }
  return { apps, nameMap: buildNameMap(apps) };
}

// -------------------------------------------------------------------- commands

function cmdDump(flags) {
  const file = flags.file || defaultStart2Path();
  const { json, buf } = readLayout(file);
  const { nameMap } = loadInventory(flags.inventory);
  const flat = flattenPinned(json.pinnedList);
  say(`start2.bin: ${file}`);
  say(`大小 / size: ${buf.length} bytes    修改时间 / mtime: ${fs.statSync(file).mtime.toISOString()}`);
  say(`顶层条目 / top-level entries: ${(json.pinnedList || []).length}    固定应用 / pinned apps: ${flat.length}`);
  say('');
  say(describeLayout(json.pinnedList || [], nameMap));
  if (flags.json) say('\n' + JSON.stringify(json, null, 2));
}

function cmdApps(flags) {
  const { apps } = loadInventory(flags.inventory);
  if (flags.json) {
    say(JSON.stringify(apps, null, 2));
    return;
  }
  say(`共 ${apps.length} 个可启动项 / ${apps.length} launchable entries`);
  for (const a of apps) say(`  ${a.Name}  ||  ${a.AppID}`);
}

function buildPlanFromFlags(flags) {
  if (!flags.config) throw new Error('缺少 -c/--config 方案文件 / missing -c plan file');
  const raw = fs.readFileSync(flags.config, 'utf8').replace(/^\uFEFF/, '');
  const plan = JSON.parse(raw);
  if (flags['keep-unlisted'] === true) plan.keepUnlisted = true;
  if (flags['drop-unlisted'] === true) plan.keepUnlisted = false;
  return plan;
}

function prepare(flags) {
  const plan = buildPlanFromFlags(flags);
  const file = flags.file || defaultStart2Path();
  if (!fs.existsSync(file)) throw new Error(`找不到 start2.bin / not found: ${file}`);
  const { magic, headerConst, json: current } = readLayout(file);
  const { apps, nameMap } = loadInventory(flags.inventory) ;
  const { pinnedList, report } = buildPinnedList(plan, apps, current);
  const next = { ...current, pinnedList };
  return { plan, file, magic, headerConst, current, next, report, nameMap };
}

function printReport(report, nameMap) {
  say(`固定应用 / pinned apps: ${report.totalPins}    文件夹 / folders: ${report.folders}    独立项 / standalone: ${report.standalone}`);
  if (report.missing.length) {
    say(`\n未匹配的条目 / unmatched entries (${report.missing.length}):`);
    for (const m of report.missing) say(`  [${m.where}] ${JSON.stringify(m.entry)} — ${m.reason}`);
  }
  if (report.duplicateIds.length) {
    say(`\n重复项已跳过 / duplicate ids skipped (${report.duplicateIds.length}): ${report.duplicateIds.join(', ')}`);
  }
  if (report.preservedUnlisted) {
    say(`\n保留未列出项 / preserved unlisted pins: ${report.preservedUnlisted}`);
  }
  if (report.dropped.length) {
    say(`\n将被移除 / will be dropped (${report.dropped.length}):`);
    for (const d of report.dropped) say(`  ${pinnedDisplayName(d.id, nameMap)}  ||  ${d.id}`);
  }
}

function cmdPlan(flags) {
  const { next, report, nameMap, file } = prepare(flags);
  say(`目标文件 / target: ${file}\n`);
  say('=== 新布局预览 / new layout preview ===');
  say(describeLayout(next.pinnedList, nameMap));
  say('');
  printReport(report, nameMap);
  say('\n（只读预览，未写入任何内容 / read-only preview, nothing was written）');
}

async function cmdApply(flags) {
  const { next, report, magic, headerConst, file, nameMap } = prepare(flags);
  say(`目标文件 / target: ${file}\n`);
  say('=== 新布局 / new layout ===');
  say(describeLayout(next.pinnedList, nameMap));
  say('');
  printReport(report, nameMap);

  const { bin, plain } = buildLayout(next, { magic, headerConst });
  if (decrypt(bin) !== plain) {
    throw new Error('自校验失败：重新解密结果与预期不一致 / self-check failed');
  }
  say(`\n自校验通过 / self-check OK — ${bin.length} bytes, plaintext ${Buffer.byteLength(plain)} bytes`);

  if (flags.yes !== true) {
    say('\n未写入：这是预览。确认无误后加 --yes 真正应用。');
    say('Nothing written — this was a preview. Re-run with --yes to apply.');
    return;
  }

  const bak = backupStart2(file, flags.out || DEFAULT_BACKUP_DIR, 'pre-apply');
  say(`已备份 / backup saved: ${bak}`);

  const before = isStartMenuHostRunning();
  const { hostRunningAfter } = await withStartMenuHostStopped(async () => {
    fs.writeFileSync(file, bin);
  });
  say(`写入完成 / written: ${fs.statSync(file).length} bytes`);
  say(`StartMenuExperienceHost: 停止前运行=${before} 之后运行=${hostRunningAfter}`);

  // Verify by STRUCTURE, never by byte equality: the host re-serialises the file
  // as soon as it loads it (new timestamp, new padding, new ciphertext).
  try {
    const after = readLayout(file);
    const afterIds = new Set(flattenPinned(after.json.pinnedList).map((p) => p.id));
    const expectedIds = flattenPinned(next.pinnedList).map((p) => p.id);
    const lost = expectedIds.filter((id) => !afterIds.has(id));
    say(`\n回读校验 / read-back check: 顶层 ${after.json.pinnedList.length} 项，固定应用 ${afterIds.size} 个`);
    say(
      lost.length
        ? `!! 有 ${lost.length} 项未出现在回读结果中 / ${lost.length} pin(s) missing after write:\n  ${lost.join('\n  ')}`
        : '回读校验通过：预期固定项全部存在 / OK — every expected pin is present.',
    );
  } catch (e) {
    warn(`回读校验失败 / read-back check failed: ${e.message}`);
    warn(`可回滚 / you can roll back with: node src/cli.mjs restore "${bak}" --yes`);
  }

  say('\n完成。若开始菜单没有立即刷新，按 Win 键打开一次或重启资源管理器。');
  say('Done. If the Start menu looks stale, open it once or restart Explorer.');
  say('注意：写入后不要用「文件字节是否等于写入内容」判断成败——宿主会立即重新序列化。');
  say('Note: do not judge success by byte equality — the host re-serialises immediately.');
}

function cmdBackup(flags) {
  const file = flags.file || defaultStart2Path();
  const dst = backupStart2(file, flags.out || DEFAULT_BACKUP_DIR, flags.label || '');
  say(`已备份 / backup saved: ${dst}`);
  say(`来源 / source: ${file} (${fs.statSync(file).length} bytes)`);
}

async function cmdRestore(flags) {
  const src = flags._[1];
  if (!src) throw new Error('用法 / usage: restore <snapshot.bin> [--yes]');
  if (!fs.existsSync(src)) throw new Error(`找不到快照 / snapshot not found: ${src}`);
  const file = flags.file || defaultStart2Path();
  // Validate the snapshot decrypts before touching the live file.
  const buf = fs.readFileSync(src);
  let pinnedCount = '?';
  try {
    const j = JSON.parse(decrypt(buf));
    pinnedCount = flattenPinned(j.pinnedList).length;
  } catch (e) {
    throw new Error(`快照无法解密，已中止 / snapshot is not decryptable, aborting: ${e.message}`);
  }
  say(`快照 / snapshot: ${src} — 固定应用 ${pinnedCount} 个`);
  if (flags.yes !== true) {
    say('未写入：加 --yes 执行回滚。/ Nothing written — re-run with --yes to restore.');
    return;
  }
  const bak = backupStart2(file, flags.out || DEFAULT_BACKUP_DIR, 'pre-restore');
  say(`当前状态已另存 / current state saved: ${bak}`);
  const { hostRunningAfter } = await withStartMenuHostStopped(async () => {
    fs.writeFileSync(file, buf);
  });
  say(`回滚完成 / restored: ${file}`);
  say(`StartMenuExperienceHost 运行中 / running: ${hostRunningAfter}`);
}

async function cmdUnpin(flags) {
  const targets = flags._.slice(1);
  if (!targets.length) throw new Error('用法 / usage: unpin <name|appid>... [--yes]');
  const file = flags.file || defaultStart2Path();
  const { magic, headerConst, json: current } = readLayout(file);
  const { nameMap } = loadInventory(flags.inventory);

  const wanted = new Set(targets.map((t) => t.toLowerCase()));
  const keep = [];
  const removed = [];
  for (const e of current.pinnedList || []) {
    if (e && e.pinType === 2) {
      const items = (e.items || []).filter((it) => {
        const name = pinnedDisplayName(it.id, nameMap);
        const hit = wanted.has(name.toLowerCase()) || wanted.has(it.id.toLowerCase()) || wanted.has(shortId(it.id).toLowerCase());
        if (hit) removed.push({ name, id: it.id, from: e.name });
        return !hit;
      });
      if (items.length) keep.push({ ...e, items });
      else say(`空文件夹已移除 / empty folder removed: ${e.name}`);
    } else if (e) {
      const name = pinnedDisplayName(e.id, nameMap);
      const hit = wanted.has(name.toLowerCase()) || wanted.has(e.id.toLowerCase()) || wanted.has(shortId(e.id).toLowerCase());
      if (hit) removed.push({ name, id: e.id, from: null });
      else keep.push(e);
    }
  }

  if (!removed.length) {
    say('没有匹配到任何已固定项 / no pinned entry matched.');
    return;
  }
  say(`将取消固定 / will unpin (${removed.length}):`);
  for (const r of removed) say(`  ${r.name}${r.from ? `  (来自 / from ${r.from})` : ''}`);

  if (flags.yes !== true) {
    say('\n未写入：加 --yes 执行。应用本体不受影响。');
    say('Nothing written — re-run with --yes. Applications themselves are untouched.');
    return;
  }
  const next = { ...current, pinnedList: keep };
  const { bin } = buildLayout(next, { magic, headerConst });
  const bak = backupStart2(file, flags.out || DEFAULT_BACKUP_DIR, 'pre-unpin');
  say(`已备份 / backup saved: ${bak}`);
  const { hostRunningAfter } = await withStartMenuHostStopped(async () => {
    fs.writeFileSync(file, bin);
  });
  say(`已取消固定 ${removed.length} 项 / unpinned ${removed.length} entries.`);
  say(`StartMenuExperienceHost 运行中 / running: ${hostRunningAfter}`);
  try {
    const after = readLayout(file);
    const ids = new Set(flattenPinned(after.json.pinnedList).map((p) => p.id));
    const still = removed.filter((r) => ids.has(r.id));
    say(
      still.length
        ? `!! 回读发现仍有 ${still.length} 项存在 / still pinned after write: ${still.map((s) => s.name).join(', ')}`
        : '回读校验通过：目标项均已取消固定 / OK — all target entries are unpinned.',
    );
  } catch (e) {
    warn(`回读校验失败 / read-back check failed: ${e.message}`);
  }
}

function cmdShortcuts(flags) {
  const dirs = startMenuDirs();
  say('扫描目录 / scanning:');
  for (const d of dirs) say(`  ${d}`);
  const items = scanShortcuts();
  const dead = items.filter((i) => i.TargetExists === false);
  if (flags.json) {
    say(JSON.stringify({ items, dead }, null, 2));
    return;
  }
  say(`\n共 ${items.length} 个快捷方式，其中 ${dead.length} 个目标已失效。`);
  say(`${items.length} shortcuts, ${dead.length} with a missing target.`);
  if (dead.length) {
    say('\n失效项 / dead entries:');
    for (const d of dead) say(`  ${d.Path}  ->  ${d.Target || '(空/empty)'}`);
  }
}

async function cmdCleanShortcuts(flags) {
  const items = scanShortcuts();
  const dead = items.filter((i) => i.TargetExists === false);
  if (!dead.length) {
    say('没有失效快捷方式 / no dead shortcuts found.');
    return;
  }
  const outDir = path.resolve(flags.out || path.join(DEFAULT_BACKUP_DIR, `startmenu-shortcuts-${timestamp()}`));
  say(`将移动 ${dead.length} 个失效快捷方式到 / will move ${dead.length} dead shortcuts to:\n  ${outDir}`);
  for (const d of dead) say(`  ${d.Name}  ->  ${d.Target || '(空/empty)'}`);
  if (flags.yes !== true) {
    say('\n未移动：加 --yes 执行（只移动，不删除）。');
    say('Nothing moved — re-run with --yes (move only, never delete).');
    return;
  }
  for (const d of dead) {
    const rel = path.relative(path.parse(d.Path).root, d.Path);
    const dst = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.renameSync(d.Path, dst);
  }
  // Remove directories that became empty.
  let pruned = 0;
  for (const root of startMenuDirs()) {
    const stack = [root];
    while (stack.length) {
      const cur = stack.pop();
      let entries = [];
      try {
        entries = fs.readdirSync(cur, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) if (e.isDirectory()) stack.push(path.join(cur, e.name));
      if (cur !== root) {
        try {
          if (fs.readdirSync(cur).length === 0) {
            fs.rmdirSync(cur);
            pruned++;
          }
        } catch {
          /* ignore */
        }
      }
    }
  }
  say(`\n完成：移动 ${dead.length} 个，清理空目录 ${pruned} 个。`);
  say(`Done: moved ${dead.length}, removed ${pruned} empty folders.`);
}

// ------------------------------------------------------------------------ main

const USAGE = `startmenu-pinned-organizer — 给 Windows 11 开始菜单「已固定」区域分类整理
Organize the pinned area of the Windows 11 Start menu into folders.

用法 / Usage:
  sm dump                         查看当前固定布局 / show current pinned layout
  sm apps [--json]                列出可启动应用 / list launchable apps
  sm plan  -c plan.json           预览分类结果（只读）/ preview (read-only)
  sm apply -c plan.json --yes     备份并写入 / back up and apply
  sm backup [--out DIR]           备份 start2.bin / snapshot start2.bin
  sm restore <snapshot.bin> --yes 回滚 / roll back
  sm unpin <name|appid>... --yes  取消固定（不卸载）/ unpin without uninstalling
  sm shortcuts [--json]           扫描失效快捷方式 / scan dead shortcuts
  sm clean-shortcuts --yes        移走失效快捷方式 / move dead shortcuts away

通用参数 / Common flags:
  -c, --config FILE   分类方案 / classification plan (JSON)
  --file FILE         start2.bin 路径 / path (auto-detected by default)
  --out DIR           备份目录 / backup directory
  --keep-unlisted     保留方案外的固定项（默认）/ keep pins not in the plan (default)
  --drop-unlisted     丢弃方案外的固定项 / drop pins not in the plan
`;

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const flags = parseArgs(argv.slice(1));
  switch (cmd) {
    case 'dump':
      return cmdDump(flags);
    case 'apps':
      return cmdApps(flags);
    case 'plan':
      return cmdPlan(flags);
    case 'apply':
      return cmdApply(flags);
    case 'backup':
      return cmdBackup(flags);
    case 'restore':
      return cmdRestore(flags);
    case 'unpin':
      return cmdUnpin(flags);
    case 'shortcuts':
      return cmdShortcuts(flags);
    case 'clean-shortcuts':
      return cmdCleanShortcuts(flags);
    case 'help':
    case undefined:
    case '--help':
    case '-h':
      say(USAGE);
      return;
    default:
      warn(`未知命令 / unknown command: ${cmd}`);
      say(USAGE);
      process.exitCode = 1;
  }
}

main().catch((e) => {
  warn(`错误 / Error: ${e.message}`);
  process.exitCode = 1;
});
