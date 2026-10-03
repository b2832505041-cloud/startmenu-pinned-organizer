/**
 * win.mjs — Windows-side helpers: app inventory, shortcut scanning, process control.
 * win.mjs — Windows 侧辅助：应用清单、快捷方式扫描、进程控制。
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PS_CANDIDATES = ['powershell.exe', 'pwsh.exe', 'powershell', 'pwsh'];

function findPowerShell() {
  for (const exe of PS_CANDIDATES) {
    const r = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.Major'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (!r.error && r.status === 0) return exe;
  }
  return 'powershell.exe';
}

export const POWERSHELL = process.platform === 'win32' ? findPowerShell() : null;

function assertWindows() {
  if (process.platform !== 'win32') {
    throw new Error('This skill only runs on Windows. / 本技能仅支持 Windows。');
  }
}

/**
 * Run a PowerShell snippet that writes its result to a UTF-8 file, then read it
 * back as a string. Going through a file avoids the code-page corruption that
 * hits CJK output captured straight from stdout.
 */
export function runPowerShellToFile(script, { timeout = 180000 } = {}) {
  assertWindows();
  const tmp = path.join(os.tmpdir(), `smo-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
  const wrapped = [
    '$ErrorActionPreference = "Stop"',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$OutputEncoding = [System.Text.Encoding]::UTF8',
    `$__out = ${JSON.stringify(tmp)}`,
    `& { ${script} } | Out-File -LiteralPath $__out -Encoding utf8`,
  ].join('\n');
  try {
    const r = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', wrapped], {
      encoding: 'utf8',
      windowsHide: true,
      timeout,
      maxBuffer: 64 * 1024 * 1024,
    });
    if (r.error) throw r.error;
    if (r.status !== 0) {
      throw new Error(`PowerShell failed (exit ${r.status}): ${(r.stderr || '').trim().slice(0, 800)}`);
    }
    return fs.existsSync(tmp) ? fs.readFileSync(tmp, 'utf8').replace(/^\uFEFF/, '') : '';
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Inventory of launchable Start-menu entries: [{ Name, AppID }].
 * Uses the StartLayout module's Get-StartApps (Windows PowerShell 5.1).
 */
export function listStartApps() {
  const text = runPowerShellToFile('Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Depth 3');
  const trimmed = text.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed);
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  return arr
    .filter((a) => a && a.AppID)
    .map((a) => ({ Name: String(a.Name ?? ''), AppID: String(a.AppID) }));
}

/** Build a lower-cased AppID -> display name map. */
export function buildNameMap(apps) {
  const map = new Map();
  for (const a of apps) map.set(a.AppID.toLowerCase(), a.Name);
  return map;
}

/** Friendly name for a pinned id, falling back to the file/basename. */
export function pinnedDisplayName(id, nameMap = new Map()) {
  const bare = String(id).replace(/^[WP]~/, '');
  const hit = nameMap.get(bare.toLowerCase());
  if (hit) return hit;
  const base = bare.split('\\').pop();
  return base.replace(/\.(exe|lnk|url|bat)$/i, '');
}

/** True when an id looks like a UWP AppUserModelID rather than a file path. */
export function isPackagedId(id) {
  return String(id).replace(/^[WP]~/, '').includes('!');
}

/** Prefix a raw AppID with the W~/P~ marker start2.bin expects. */
export function toPinnedId(appId) {
  const raw = String(appId);
  if (/^[WP]~/.test(raw)) return raw;
  return (raw.includes('!') ? 'P~' : 'W~') + raw;
}

/** The Start-menu folders that hold .lnk shortcuts for all/local users. */
export function startMenuDirs() {
  const programData = process.env.ProgramData || 'C:\\ProgramData';
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return [
    path.join(programData, 'Microsoft', 'Windows', 'Start Menu'),
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu'),
  ];
}

/**
 * Resolve every .lnk/.url under the Start-menu folders, reporting whether the
 * target still exists. Read-only; used before any cleanup.
 */
export function scanShortcuts() {
  const script = `
$sh = New-Object -ComObject WScript.Shell
$dirs = @(${startMenuDirs().map((d) => `'${d.replace(/'/g, "''")}'`).join(',')})
foreach ($d in $dirs) {
  if (-not (Test-Path -LiteralPath $d)) { continue }
  Get-ChildItem -LiteralPath $d -Recurse -Force -File -ErrorAction SilentlyContinue | ForEach-Object {
    $target = ''
    $args = ''
    if ($_.Extension -eq '.lnk') {
      try { $t = $sh.CreateShortcut($_.FullName); $target = $t.TargetPath; $args = $t.Arguments } catch { $target = '' }
    } elseif ($_.Extension -eq '.url') {
      $line = Select-String -LiteralPath $_.FullName -Pattern '^URL=' -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($line) { $target = ($line.Line -replace '^URL=', '') }
    }
    $exists = $null
    if ($target) {
      if ($target -match '^[a-zA-Z]+://') { $exists = $null } else { $exists = Test-Path -LiteralPath $target }
    }
    [pscustomobject]@{
      Path = $_.FullName
      Name = $_.Name
      Ext = $_.Extension
      Target = $target
      Args = $args
      TargetExists = $exists
    }
  }
} | ConvertTo-Json -Depth 4
`;
  const text = runPowerShellToFile(script).trim();
  if (!text) return [];
  const parsed = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : [parsed];
}

/** True when StartMenuExperienceHost is currently running. */
export function isStartMenuHostRunning() {
  if (process.platform !== 'win32') return false;
  const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq StartMenuExperienceHost.exe', '/NH'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  return /StartMenuExperienceHost\.exe/i.test(r.stdout || '');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Stop StartMenuExperienceHost so it cannot flush its in-memory layout over
 * ours. Windows restarts it automatically on the next Start-menu open.
 */
export function stopStartMenuHost() {
  if (process.platform !== 'win32') return false;
  try {
    execFileSync('taskkill', ['/IM', 'StartMenuExperienceHost.exe', '/F'], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Stop the host, wait, run `fn`, then give the host time to come back.
 * Returns { value, hostRunningAfter }.
 */
export async function withStartMenuHostStopped(fn, { stopWaitMs = 1500, restartWaitMs = 4000 } = {}) {
  stopStartMenuHost();
  await sleep(stopWaitMs);
  const value = await fn();
  await sleep(restartWaitMs);
  return { value, hostRunningAfter: isStartMenuHostRunning() };
}
