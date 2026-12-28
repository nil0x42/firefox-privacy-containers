import {
  getOpenContainerSlotCommandName, getReopenContainerSlotCommandName, SHORTCUT_SLOT_COUNT,
} from "../domain/shortcuts.js";
import { readShortcuts, shortcutsMatch, writeShortcuts } from "./shortcut-assignments.js";

export function withContainerStateLock(task) {
  return navigator.locks.request("privacy-containers-container-state", task);
}

export async function notifyBackgroundContainersChanged() {
  const response = await browser.runtime.sendMessage({ type: "containers-changed" });
  if (!response?.ok) throw new Error("Failed to refresh background container shortcuts.");
}

async function createShortcutSwapPlan(slotA, slotB) {
  const message = "Container moved.";
  if (slotA >= SHORTCUT_SLOT_COUNT || slotB >= SHORTCUT_SLOT_COUNT) {
    const crossesBoundary = Math.min(slotA, slotB) < SHORTCUT_SLOT_COUNT;
    return {
      message: crossesBoundary
        ? `${message} Shortcut assignments only follow moves within the first ${SHORTCUT_SLOT_COUNT} positions.`
        : message,
      originalShortcuts: new Map(),
      targetShortcuts: new Map(),
    };
  }

  const openA = getOpenContainerSlotCommandName(slotA);
  const openB = getOpenContainerSlotCommandName(slotB);
  const reopenA = getReopenContainerSlotCommandName(slotA);
  const reopenB = getReopenContainerSlotCommandName(slotB);
  const originalShortcuts = await readShortcuts([openA, reopenA, openB, reopenB]);
  const targetShortcuts = new Map([
    [openA, originalShortcuts.get(openB)],
    [reopenA, originalShortcuts.get(reopenB)],
    [openB, originalShortcuts.get(openA)],
    [reopenB, originalShortcuts.get(reopenA)],
  ]);
  return { message, originalShortcuts, targetShortcuts };
}

function containerOrderMatches(containers, expected) {
  return containers.length === expected.length &&
    containers.every((item, index) => item.cookieStoreId === expected[index]);
}

async function restoreOrder(original, expected) {
  const live = await browser.contextualIdentities.query({});
  if (containerOrderMatches(live, original)) return true;
  if (!containerOrderMatches(live, expected)) return false;
  await browser.contextualIdentities.move(original, 0);
  return containerOrderMatches(await browser.contextualIdentities.query({}), original);
}

async function restoreShortcuts(original, target) {
  const current = await readShortcuts(original.keys());
  for (const [name, value] of current) {
    // A failed swap can leave a changed shortcut temporarily unassigned.
    if (!value && original.get(name) !== target.get(name)) continue;
    if (value !== original.get(name) && value !== target.get(name)) return false;
  }
  await writeShortcuts(current, original);
  return shortcutsMatch(original);
}

async function matchesState(order, shortcuts) {
  const [containers, assigned] = await Promise.all([
    browser.contextualIdentities.query({}),
    shortcutsMatch(shortcuts),
  ]);
  return assigned && containerOrderMatches(containers, order);
}

export async function applyContainerReorderTransaction({
  cookieStoreId, firefoxMoveIndex, originalOrder, expectedOrder, originalShortcuts, targetShortcuts,
}) {
  if (!await matchesState(originalOrder, originalShortcuts)) {
    return {
      committed: false,
      error: new Error("Firefox containers or shortcuts changed before the move could start."),
      mutationAttempted: false,
      restored: true,
    };
  }

  let writingShortcuts = false;
  try {
    await browser.contextualIdentities.move(cookieStoreId, firefoxMoveIndex);
    if (targetShortcuts.size) {
      if (!await shortcutsMatch(originalShortcuts)) {
        throw new Error("Firefox shortcuts changed during the move.");
      }
      writingShortcuts = true;
      await writeShortcuts(originalShortcuts, targetShortcuts);
    }
    if (!await matchesState(expectedOrder, targetShortcuts)) {
      throw new Error("Firefox did not apply the container move cleanly.");
    }
    return { committed: true, error: null, mutationAttempted: true, restored: false };
  } catch (error) {
    const shortcutsRestored = await (writingShortcuts
      ? restoreShortcuts(originalShortcuts, targetShortcuts)
      : shortcutsMatch(originalShortcuts)
    ).catch(() => false);
    const orderRestored = await restoreOrder(originalOrder, expectedOrder).catch(() => false);
    return {
      committed: false, error, mutationAttempted: true, restored: orderRestored && shortcutsRestored,
    };
  }
}

export function reorderContainer(cookieStoreId, direction) {
  return withContainerStateLock(async () => {
    const containers = await browser.contextualIdentities.query({});
    const originalOrder = containers.map((item) => item.cookieStoreId);
    const source = originalOrder.indexOf(cookieStoreId);
    const target = source + direction;
    if (source < 0 || ![-1, 1].includes(direction) || target < 0 || target >= originalOrder.length) {
      throw new Error("The container can no longer be moved in that direction.");
    }

    const expectedOrder = originalOrder.slice();
    [expectedOrder[source], expectedOrder[target]] = [originalOrder[target], originalOrder[source]];
    // Move the later identity up in both directions. Shortcut slot zero is Default.
    const plan = await createShortcutSwapPlan(source + 1, target + 1);
    const result = await applyContainerReorderTransaction({
      cookieStoreId: originalOrder[Math.max(source, target)],
      firefoxMoveIndex: Math.min(source, target),
      originalOrder,
      expectedOrder,
      originalShortcuts: plan.originalShortcuts,
      targetShortcuts: plan.targetShortcuts,
    });

    const warnings = [];
    if (result.mutationAttempted) {
      // Retry once after Firefox has settled the container order.
      try {
        await notifyBackgroundContainersChanged().catch(notifyBackgroundContainersChanged);
      } catch {
        warnings.push("Background shortcuts could not be refreshed immediately.");
      }
    }
    return { ...result, message: plan.message, warnings };
  });
}
