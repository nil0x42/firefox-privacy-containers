import { createId } from "../domain/ids.js";
import { getOptionsSnapshot, saveConfigBundle } from "./config-client.js";
import * as ConfigTransfer from "./config-transfer.js";
import {
  applySameProfileContainers, getContainerStateFingerprint, replaceContainersFromImport,
} from "./container-import.js";
import { notifyBackgroundContainersChanged, withContainerStateLock } from "./container-order.js";
import { requestDecision } from "./dom.js";
import { getCommandConflictLabel, importShortcutSnapshot } from "./shortcut-assignments.js";

async function getMetadata() {
  const [stored, platform] = await Promise.all([
    browser.storage.local.get(ConfigTransfer.INSTANCE_KEY),
    browser.runtime.getPlatformInfo(),
  ]);
  let sourceInstanceId = stored[ConfigTransfer.INSTANCE_KEY];
  if (!sourceInstanceId) {
    sourceInstanceId = createId("instance");
    await browser.storage.local.set({ [ConfigTransfer.INSTANCE_KEY]: sourceInstanceId });
  }
  return { sourceInstanceId, sourcePlatform: platform.os };
}

function shortcutFingerprint(commands) {
  return JSON.stringify(commands.map(({ name, shortcut }) => [name, shortcut || ""])
    .sort(([a], [b]) => a.localeCompare(b)));
}

function sameSnapshot(a, b) {
  return a.meta.revision === b.meta.revision &&
    getContainerStateFingerprint(a.containers) === getContainerStateFingerprint(b.containers) &&
    shortcutFingerprint(a.commands) === shortcutFingerprint(b.commands);
}

const CHANGED = "Firefox containers, configuration, or shortcuts changed during the operation. Please try again.";

// Reuse the second read when retrying an export. An import always checks
// the exact snapshot the user confirmed, without silently changing targets.
async function readStableSnapshot() {
  let snapshot = await getOptionsSnapshot();
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await getOptionsSnapshot();
    if (sameSnapshot(current, snapshot)) return current;
    snapshot = current;
  }
  throw new Error(CHANGED);
}

async function chooseMismatchImport(match) {
  const difference = match.differences.length
    ? `Differences: ${match.differences.join(", ")}.`
    : "The imported containers do not match Firefox.";
  return requestDecision({
    title: "Imported containers differ from Firefox",
    messages: [
      difference,
      "Import shared settings only to keep Firefox containers, local shortcuts, and container data. Container assignments are omitted and imported Host Rules remain disabled.",
      "Replacing containers closes their tabs, deletes cookies, sessions and site storage, and may break container mappings used by other extensions.",
    ],
    actions: [
      { value: "cancel", label: "Cancel" },
      { value: "unlinked", label: "Import shared settings only" },
      {
        value: "replace",
        label: "Replace Firefox containers",
        className: "danger",
      },
    ],
  });
}

async function chooseShortcutImportMode(imported, platform) {
  const incompatible = ConfigTransfer.getIncompatibleShortcutNames(
    imported.shortcuts,
    imported.sourcePlatform,
    platform,
  );
  if (!incompatible.length) {
    return "import";
  }
  return requestDecision({
    title: "Shortcuts are not compatible",
    messages: [
      "Some shortcuts from this file are not compatible with this operating system. You can import the configuration without changing local shortcuts.",
    ],
    actions: [
      { value: "cancel", label: "Cancel" },
      { value: "skip", label: "Import without shortcuts", className: "primary" },
    ],
  });
}

function downloadConfiguration(documentValue) {
  const blob = new Blob([`${JSON.stringify(documentValue, null, 2)}\n`], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `privacy-containers-config-${new Date()
    .toISOString()
    .slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

async function applyImport(imported, snapshot, action, shortcuts, platform) {
  if (!sameSnapshot(snapshot, await getOptionsSnapshot())) throw new Error(CHANGED);
  const { containers, meta: { revision } } = snapshot;
  if (action === "replace" || action === "empty") {
    return replaceContainersFromImport(imported, { revision, containers }, shortcuts, platform);
  }
  if (action === "unlinked") {
    await saveConfigBundle(revision, ConfigTransfer.prepareUnlinkedConfig(imported.config));
    return {};
  }

  let rollback;
  try {
    let config = imported.config;
    if (action === "same-profile") {
      rollback = await applySameProfileContainers(imported.containers, containers);
    } else {
      const ids = ConfigTransfer.createContainerIdMap(imported.containers, containers);
      config = ConfigTransfer.remapConfig(config, ids);
    }
    await saveConfigBundle(revision, config);
  } catch (error) {
    await rollback?.();
    throw error;
  }
  const shortcutResult = shortcuts && await importShortcutSnapshot(shortcuts, platform);
  return { shortcutResult };
}

export function createTransferActions({ state, flushPendingChanges, refresh, setStatus }) {
  function getShortcutFailureMessage(result) {
    if (!result?.failedNames?.length) {
      return "";
    }
    const labels = result.failedNames.map((name) =>
      getCommandConflictLabel(name, state.commands, state.containers),
    );
    const restoreNote = result.restoreFailedNames.length
      ? " Some previous shortcuts could not be restored."
      : "";
    return `${labels.length} shortcut${labels.length === 1 ? "" : "s"} could not be applied and were skipped: ${labels.join(", ")}.${restoreNote}`;
  }

  function showImportRecovery(result) {
    if (!result.complete) {
      const message = result.action === "ambiguous"
        ? "An interrupted import needs attention. Firefox could not confirm which containers to keep."
        : "An interrupted import still has cleanup pending. Reopen this page to retry.";
      setStatus(message, true);
      return;
    }
    const shortcutWarning = getShortcutFailureMessage(result.shortcutResult);
    const message = result.action === "rollback"
      ? "Interrupted import rolled back safely."
      : result.action === "abandon"
      ? "Interrupted cleanup stopped. The previous containers were kept."
      : "Interrupted import completed safely.";
    setStatus(shortcutWarning ? `${message} ${shortcutWarning}` : message, result.action === "abandon");
  }

  async function exportFile() {
    setStatus("Preparing export...", false);
    const [snapshot, metadata] = await withContainerStateLock(() =>
      Promise.all([readStableSnapshot(), getMetadata()]));
    const documentValue = ConfigTransfer.createExportDocument(
      snapshot.config, snapshot.containers, snapshot.commands, undefined, metadata,
    );
    const hasCredentials = ConfigTransfer.hasProxyCredentials(documentValue.config);
    if (hasCredentials) {
      const decision = await requestDecision({
        title: "Export configuration?",
        messages: [
          "The JSON file contains proxy credentials in plain text. Store it securely.",
        ],
        actions: [
          { value: "cancel", label: "Cancel" },
          { value: "export", label: "Export JSON", className: "primary" },
        ],
      });
      if (decision !== "export") {
        setStatus("");
        return;
      }
    }
    downloadConfiguration(documentValue);
    setStatus(
      hasCredentials
        ? "Configuration exported. Keep the JSON file secure."
        : "Configuration exported.",
      false,
    );
  }

  async function importFile(file) {
    setStatus("Checking configuration...", false);
    const [source, snapshot] = await Promise.all([file.text(), getOptionsSnapshot()]);
    const imported = ConfigTransfer.parseImportText(source, {
      supportedColors: state.colorChoices.map((choice) => choice.color),
      supportedIcons: state.iconChoices.map((choice) => choice.icon),
      commandNames: snapshot.commands.map((command) => command.name),
    });
    const { sourceInstanceId, sourcePlatform } = await withContainerStateLock(getMetadata);
    const match = ConfigTransfer.analyzeContainerMatch(
      imported.containers, snapshot.containers, imported.sourceInstanceId, sourceInstanceId,
    );
    const action = match.mode === "mismatch" ? await chooseMismatchImport(match) : match.mode;
    if (action === "cancel") return setStatus("");
    const mode = action === "unlinked" ? "skip" : await chooseShortcutImportMode(imported, sourcePlatform);
    if (mode === "cancel") return setStatus("");

    setStatus("Importing configuration...", false);
    const shortcuts = mode === "skip" ? null : imported.shortcuts;
    // Keep the lock free while the user is deciding. Recheck all targets
    // inside the lock immediately before changing Firefox.
    const result = await withContainerStateLock(() =>
      applyImport(imported, snapshot, action, shortcuts, sourcePlatform));
    const warnings = [];
    try {
      await notifyBackgroundContainersChanged();
    } catch {
      warnings.push("Background shortcuts could not be refreshed immediately.");
    }
    try {
      await refresh();
    } catch {
      warnings.push("Reload this page to refresh the options.");
    }
    const shortcutWarning = getShortcutFailureMessage(result.shortcutResult);
    if (shortcutWarning) warnings.push(shortcutWarning);
    if (result.complete === false) {
      warnings.push("Some previous Firefox containers remain. Reopen this page to resume cleanup.");
    }
    if (result.action === "abandon") {
      warnings.push("The configuration changed during import, so the previous containers were kept.");
    }

    let message = "Configuration imported.";
    if (action === "unlinked") {
      message = "Shared settings imported. Local shortcuts were kept and imported Host Rules remain disabled.";
    } else {
      if (action === "same-profile") message += " Existing Firefox containers were updated in place.";
      if (mode === "skip") message += " Local shortcuts were left unchanged.";
    }
    setStatus([message, ...warnings].join(" "), warnings.length > 0);
  }

  async function run(task) {
    const app = document.getElementById("app");
    const header = document.querySelector(".sticky-header-surface");
    if (app.inert) return;
    app.inert = header.inert = true;
    try {
      await flushPendingChanges();
      await task();
    } finally {
      app.inert = header.inert = false;
    }
  }

  return {
    showImportRecovery,
    exportConfiguration: () => run(exportFile),
    async importConfiguration(file) {
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) throw new Error("The selected configuration file is too large.");
      await run(() => importFile(file));
    },
  };
}
