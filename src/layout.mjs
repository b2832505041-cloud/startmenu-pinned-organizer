/**
 * layout.mjs — turn a human-friendly classification plan into a start2.bin
 * pinnedList, with validation before anything is written.
 * layout.mjs — 把人类可读的分类方案转成 start2.bin 的 pinnedList，并在写入前完成校验。
 */

import crypto from 'node:crypto';
import { pinnedDisplayName, toPinnedId, isPackagedId } from './win.mjs';

/**
 * Plan schema / 方案结构:
 * {
 *   "standalone": ["File Explorer", "Settings"],          // pinned outside any folder
 *   "groups": [ { "name": "Browsers", "items": ["Chrome"] } ],
 *   "keepUnlisted": true,                                  // keep pins absent from the plan
 *   "exclude": ["^Uninstall", "^卸载", "Website$"]          // regex filters by display name
 * }
 */

function compileExcludes(patterns = []) {
  return patterns.map((p) => new RegExp(p, 'i'));
}

function isExcluded(name, excludes) {
  return excludes.some((r) => r.test(name));
}

/** Resolve one plan entry to a list of concrete AppIDs. */
function resolveEntry(entry, apps, nameMap) {
  if (entry && typeof entry === 'object') {
    const appId = entry.appId || entry.AppID;
    if (appId) return [String(appId)];
    entry = entry.name ?? entry.Name ?? '';
  }
  const key = String(entry);
  // Already an AppID / AUMID / pinned id?
  if (/^[WP]~/.test(key)) return [key.slice(2)];
  if (key.includes('!') && !key.includes(' ')) return [key];
  if (key.includes('\\') || /\.(exe|lnk|url|bat)$/i.test(key)) return [key];
  const matches = apps.filter((a) => a.Name === key);
  if (matches.length) return matches.map((a) => a.AppID);
  // Case-insensitive fallback.
  const ci = apps.filter((a) => a.Name.toLowerCase() === key.toLowerCase());
  if (ci.length) return ci.map((a) => a.AppID);
  void nameMap;
  return [];
}

/**
 * Build a new pinnedList.
 * @returns {{ pinnedList: any[], report: object }}
 */
export function buildPinnedList(plan, apps, currentLayout = {}) {
  const excludes = compileExcludes(plan.exclude || plan.excludePatterns || []);
  const keepUnlisted = plan.keepUnlisted !== false;

  // Existing pins, keyed by id, so identity (pinnedBy) and folder ids survive.
  const existing = new Map();
  const existingFolderId = new Map();
  for (const e of currentLayout.pinnedList || []) {
    if (e && e.pinType === 2) {
      if (e.name) existingFolderId.set(e.name, e.id);
      for (const it of e.items || []) existing.set(it.id, { pinnedBy: it.pinnedBy ?? 4 });
    } else if (e && e.id) {
      existing.set(e.id, { pinnedBy: e.pinnedBy ?? 4 });
    }
  }

  const used = new Set();
  const missing = [];
  const duplicateIds = [];
  const pinnedList = [];

  const pushPin = (appId) => {
    const id = toPinnedId(appId);
    if (used.has(id)) {
      duplicateIds.push(id);
      return null;
    }
    used.add(id);
    const prev = existing.get(id);
    return { id, pinnedBy: prev ? prev.pinnedBy : 4 };
  };

  for (const entry of plan.standalone || []) {
    const ids = resolveEntry(entry, apps, null);
    if (!ids.length) {
      missing.push({ where: 'standalone', entry, reason: 'no matching app / 未找到匹配应用' });
      continue;
    }
    for (const appId of ids) {
      const name = apps.find((a) => a.AppID === appId)?.Name ?? appId;
      if (isExcluded(name, excludes)) continue;
      const pin = pushPin(appId);
      if (pin) pinnedList.push(pin);
    }
  }

  for (const group of plan.groups || []) {
    const folderName = String(group.name ?? group.folder ?? '').trim();
    if (!folderName) continue;
    const items = [];
    for (const entry of group.items || group.apps || []) {
      const ids = resolveEntry(entry, apps, null);
      if (!ids.length) {
        missing.push({ where: folderName, entry, reason: 'no matching app / 未找到匹配应用' });
        continue;
      }
      for (const appId of ids) {
        const name = apps.find((a) => a.AppID === appId)?.Name ?? appId;
        if (isExcluded(name, excludes)) continue;
        const pin = pushPin(appId);
        if (pin) items.push(pin);
      }
    }
    if (!items.length) {
      missing.push({ where: folderName, entry: folderName, reason: 'folder ended up empty / 分组为空' });
      continue;
    }
    pinnedList.push({
      id: existingFolderId.get(folderName) || `{${crypto.randomUUID()}}`,
      pinnedBy: 4,
      pinType: 2,
      name: folderName,
      items,
    });
  }

  // Anything currently pinned but absent from the plan.
  const unlisted = [];
  for (const e of currentLayout.pinnedList || []) {
    if (e && e.pinType === 2) {
      for (const it of e.items || []) if (!used.has(it.id)) unlisted.push(it);
    } else if (e && e.id) {
      if (!used.has(e.id)) unlisted.push(e);
    }
  }
  if (keepUnlisted) {
    for (const it of unlisted) {
      if (used.has(it.id)) continue;
      used.add(it.id);
      pinnedList.push({ id: it.id, pinnedBy: it.pinnedBy ?? 4 });
    }
  }

  const dropped = keepUnlisted ? [] : unlisted;
  const totalPins = pinnedList.reduce((s, e) => s + (e.pinType === 2 ? e.items.length : 1), 0);

  return {
    pinnedList,
    report: {
      totalPins,
      folders: pinnedList.filter((e) => e.pinType === 2).length,
      standalone: pinnedList.filter((e) => e.pinType !== 2).length,
      missing,
      duplicateIds,
      preservedUnlisted: keepUnlisted ? unlisted.length : 0,
      dropped,
    },
  };
}

/** Render a layout as a human-readable tree. */
export function describeLayout(pinnedList, nameMap = new Map()) {
  const lines = [];
  for (const e of pinnedList) {
    if (e && e.pinType === 2) {
      lines.push(`[${e.name}] (${(e.items || []).length})`);
      for (const it of e.items || []) lines.push(`    ${pinnedDisplayName(it.id, nameMap)}  ||  ${it.id}`);
    } else if (e) {
      lines.push(`${pinnedDisplayName(e.id, nameMap)}  ||  ${e.id}`);
    }
  }
  return lines.join('\n');
}

export { isPackagedId };
