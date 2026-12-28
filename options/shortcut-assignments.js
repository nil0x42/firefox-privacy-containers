import * as ConfigTransfer from "./config-transfer.js";

let pendingWrites = 0;

export function onShortcutChange(listener) {
  browser.commands.onChanged.addListener(() => {
    if (!pendingWrites) listener();
  });
}

export async function readShortcuts(names) {
  const commands = await browser.commands.getAll();
  const byName = new Map(commands.map(({ name, shortcut }) => [name, shortcut || ""]));
  return new Map(Array.from(names, (name) => [name, byName.get(name) || ""]));
}

export async function shortcutsMatch(expected) {
  if (!expected.size) return true;
  const active = await readShortcuts(expected.keys());
  return Array.from(expected).every(([name, value]) => active.get(name) === value);
}

// Release old keys before assigning new ones, so swaps cannot conflict.
// A move must succeed as a unit. Imports collect individual failures instead.
export async function writeShortcuts(current, target, { platform, failed } = {}) {
  const changed = [...target.keys()].filter((name) =>
    !ConfigTransfer.shortcutsMatch(current.get(name), target.get(name), platform));

  async function assign(name, shortcut) {
    try {
      await browser.commands.update({ name, shortcut });
    } catch (error) {
      if (!failed) throw error;
      failed.add(name);
    }
  }

  pendingWrites++;
  try {
    for (const name of changed) {
      if (current.get(name)) await assign(name, "");
    }
    for (const name of changed) {
      if (!failed?.has(name) && target.get(name)) await assign(name, target.get(name));
    }
  } finally {
    pendingWrites--;
  }
  return changed;
}

export async function importShortcutSnapshot(shortcuts, platform) {
  const target = new Map(Object.entries(shortcuts));
  if (!target.size) return { failedNames: [], restoreFailedNames: [] };
  const local = await readShortcuts(target.keys());
  const failed = new Set();
  const changed = await writeShortcuts(local, target, { platform, failed });
  const active = await readShortcuts(target.keys());
  for (const name of changed) {
    if (!ConfigTransfer.shortcutsMatch(active.get(name), target.get(name), platform)) failed.add(name);
  }

  const restoreFailedNames = [];
  for (const name of failed) {
    const shortcut = local.get(name);
    if (!shortcut || active.get(name) === shortcut) continue;
    if (active.get(name)) {
      // Keep any assignment made elsewhere while the import was running.
      restoreFailedNames.push(name);
      continue;
    }
    try {
      await browser.commands.update({ name, shortcut });
    } catch {
      restoreFailedNames.push(name);
    }
  }
  return { failedNames: [...failed], restoreFailedNames };
}
