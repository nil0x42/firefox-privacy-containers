import { createId } from "../domain/ids.js";
import { getConfigBundle, saveConfigBundle } from "./config-client.js";
import {
  TRANSACTION_KEY,
  TRANSACTION_VERSION,
  createContainerIdMap,
  getRecoveryAction,
  remapConfig,
} from "./config-transfer.js";
import { requestDecision } from "./dom.js";
import { withContainerStateLock } from "./container-order.js";
import { importShortcutSnapshot } from "./shortcut-assignments.js";

export function getContainerStateFingerprint(containers) {
  return JSON.stringify(containers.map(({ cookieStoreId, sourceCookieStoreId, name, color, icon }) =>
    [cookieStoreId || sourceCookieStoreId, name, color, icon]));
}

function appearance({ name, color, icon }) {
  return { name, color, icon };
}

export async function applySameProfileContainers(imported, live) {
  const liveById = new Map(live.map((container) => [container.cookieStoreId, container]));
  const originalOrder = [...liveById.keys()];
  const desiredOrder = imported.map((container) => container.sourceCookieStoreId);
  const updated = [];
  let moved = false;

  async function restore() {
    await Promise.allSettled(updated.map((container) =>
      browser.contextualIdentities.update(container.cookieStoreId, appearance(container))));
    if (moved) await browser.contextualIdentities.move(originalOrder, 0).catch(() => undefined);
  }

  try {
    for (const container of imported) {
      const current = liveById.get(container.sourceCookieStoreId);
      if (!current) throw new Error("A Firefox container changed before it could be updated.");
      if (current.name === container.name && current.color === container.color &&
          current.icon === container.icon) continue;
      await browser.contextualIdentities.update(current.cookieStoreId, appearance(container));
      updated.push(current);
    }
    if (desiredOrder.some((id, index) => id !== originalOrder[index])) {
      await browser.contextualIdentities.move(desiredOrder, 0);
      moved = true;
    }
    const applied = await browser.contextualIdentities.query({});
    if (getContainerStateFingerprint(applied) !== getContainerStateFingerprint(imported)) {
      throw new Error("Firefox containers changed while the import was being applied.");
    }
    return restore;
  } catch (error) {
    await restore();
    throw error;
  }
}

function saveTransaction(transaction) {
  return browser.storage.local.set({ [TRANSACTION_KEY]: transaction });
}

async function finishTransaction(action, shortcutResult) {
  await browser.storage.local.remove(TRANSACTION_KEY);
  return { action, complete: true, shortcutResult };
}

async function removeContainer(cookieStoreId) {
  try {
    await browser.contextualIdentities.remove(cookieStoreId);
    return true;
  } catch {
    // Firefox may have removed it before the last journal update.
    const live = await browser.contextualIdentities.query({});
    return !live.some((entry) => entry.cookieStoreId === cookieStoreId);
  }
}

async function confirmRetry(remaining) {
  const names = remaining.map((container) => container.name || container.cookieStoreId).join(", ");
  const decision = await requestDecision({
    title: "Container cleanup is incomplete",
    messages: [`The configuration was imported, but Firefox could not remove ${names}.`],
    actions: [
      { value: "close", label: "Close" },
      { value: "retry", label: "Retry cleanup", className: "primary" },
    ],
  });
  return decision === "retry";
}

export async function recoverImportTransaction(transaction, { interactive = true, platform } = {}) {
  const currentAction = async () => getRecoveryAction(transaction, await getConfigBundle());
  const action = await currentAction();
  if (action === "none") return { action, complete: true };
  if (action === "ambiguous") return { action, complete: false };
  if (action === "abandon") return finishTransaction(action);

  // Before commit only the newly created containers belong to the rollback.
  // After commit only the previous containers belong to the cleanup.
  const field = action === "cleanup" ? "remainingOldContainers" : "createdContainers";
  while (transaction[field].length) {
    for (const container of transaction[field]) {
      if (await currentAction() !== action) return finishTransaction("abandon");
      if (await removeContainer(container.cookieStoreId)) {
        transaction[field] = transaction[field].filter((entry) => entry !== container);
        await saveTransaction(transaction);
      }
    }
    const remaining = transaction[field];
    if (!remaining.length) break;
    if (action === "rollback" || !interactive || !await confirmRetry(remaining)) {
      return { action, complete: false, failed: remaining };
    }
  }

  let shortcutResult;
  if (action === "cleanup" && transaction.shortcuts) {
    if (await currentAction() !== action) return finishTransaction("abandon");
    shortcutResult = await importShortcutSnapshot(transaction.shortcuts, platform);
  }
  return finishTransaction(action, shortcutResult);
}

export async function recoverPendingImport() {
  const pending = async () => (await browser.storage.local.get(TRANSACTION_KEY))[TRANSACTION_KEY];
  if (!await pending()) return null;
  return withContainerStateLock(async () => {
    // Another options page may have completed the import while we waited.
    const transaction = await pending();
    if (!transaction) return null;
    const { os } = await browser.runtime.getPlatformInfo();
    return recoverImportTransaction(transaction, { platform: os });
  });
}

export async function replaceContainersFromImport(imported, snapshot, shortcuts, platform) {
  const transaction = {
    version: TRANSACTION_VERSION,
    phase: "creating",
    writerId: createId("import"),
    initialRevision: snapshot.revision,
    targetRevision: snapshot.revision + 1,
    createdContainers: [],
    remainingOldContainers: snapshot.containers,
    shortcuts,
  };
  await saveTransaction(transaction);
  try {
    for (const container of imported.containers) {
      const created = await browser.contextualIdentities.create(appearance(container));
      transaction.createdContainers.push(created);
      await saveTransaction(transaction);
    }

    transaction.phase = "commit-pending";
    await saveTransaction(transaction);
    const idMap = createContainerIdMap(imported.containers, transaction.createdContainers);
    await saveConfigBundle(snapshot.revision, remapConfig(imported.config, idMap), transaction.writerId);
    transaction.phase = "cleanup";
    await saveTransaction(transaction);
  } catch (error) {
    // A lost reply can follow a successful write. Check the stored revision before rollback.
    const recovery = await recoverImportTransaction(transaction, { interactive: false, platform })
      .catch(() => ({ complete: false }));
    if (!recovery.complete) {
      throw new Error(`${error.message} Reopen this page to finish import recovery.`);
    }
    if (recovery.action === "cleanup") return recovery;
    throw error;
  }
  return recoverImportTransaction(transaction, { platform });
}
