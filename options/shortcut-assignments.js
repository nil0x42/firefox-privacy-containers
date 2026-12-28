import { getContainerSlot } from "../domain/containers.js";
import { getShortcutCommandDescription, getSlotNumberFromCommandName } from "../domain/shortcuts.js";
import { normalizeText } from "../domain/values.js";
import * as ConfigTransfer from "./config-transfer.js";

let pendingWrites = 0;

export function getCommandConflictLabel(name, commands, containers) {
  const description = normalizeText(commands.find((command) => command.name === name)?.description);
  if (description) return description;
  const slot = getSlotNumberFromCommandName(name);
  const container = slot && getContainerSlot(containers, slot);
  return getShortcutCommandDescription(name, container?.name || `container slot ${slot}`)
    || "another Privacy Containers shortcut";
}

export function getInternalShortcutConflictIssue(name, shortcut, commands, containers) {
  const requested = normalizeText(shortcut);
  if (!requested) return "";
  const conflict = commands.find((command) =>
    command.name !== name && normalizeText(command.shortcut) === requested);
  if (!conflict) return "";
  const label = getCommandConflictLabel(conflict.name, commands, containers);
  return `Shortcut "${requested}" is already used by "${label}".`;
}

export function onShortcutChange(listener) {
  browser.commands.onChanged.addListener(() => {
    if (!pendingWrites) listener();
  });
}

export async function assignShortcut(name, shortcut) {
  pendingWrites++;
  try {
    await browser.commands.update({ name, shortcut });
  } finally {
    pendingWrites--;
  }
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
      await assignShortcut(name, shortcut);
    } catch (error) {
      if (!failed) throw error;
      failed.add(name);
    }
  }

  for (const name of changed) {
    if (current.get(name)) await assign(name, "");
  }
  for (const name of changed) {
    if (!failed?.has(name) && target.get(name)) await assign(name, target.get(name));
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
      await assignShortcut(name, shortcut);
    } catch {
      restoreFailedNames.push(name);
    }
  }
  return { failedNames: [...failed], restoreFailedNames };
}
