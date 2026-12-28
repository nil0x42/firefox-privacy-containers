import { createDefaultConfig, normalizeConfigBundle } from "../domain/config.js";
import { clone } from "../domain/values.js";

export function createOptionsState() {
  return {
    activeTab: "containers",
    colorChoices: [],
    commands: [],
    config: createDefaultConfig(),
    containers: [],
    iconChoices: [],
    pendingIdentitySaves: new Map(),
    revision: 0,
    saveBlockedReason: "",
    savePromise: null,
    dirty: false,
    containerReorderInFlight: false,
    transferBusy: false,
    transferInstanceId: "",
    transferPlatform: "",
    dismissedStatusSignature: "",
    lastStatusSignature: "",
    statusIsError: false,
  };
}

export function createConfigDraftController({
  state,
  saveConfigBundle,
  setStatus,
  setConflictStatus,
  onRemoteBundleApplied = () => undefined,
  timerApi,
}) {
  let pendingRemoteBundle = null;
  let saveTimer = 0;
  let pendingMessage = "Saved.";

  function applyBundle(bundle) {
    state.revision = bundle.meta.revision;
    state.config = bundle.config;
    state.saveBlockedReason = "";
  }

  function syncDraftWithPersistedBundle(bundle) {
    if (state.dirty || state.savePromise) return receiveRemoteBundle(bundle);
    if (bundle.meta.revision >= state.revision) applyBundle(bundle);
  }

  function receiveRemoteBundle(bundle) {
    const { revision } = bundle.meta;
    if (!Number.isInteger(revision) || revision <= state.revision) return "ignored";

    // storage.onChanged can arrive before the reply to our own save. Only
    // normalize a newer revision once we know it came from somewhere else.
    if (state.savePromise) {
      if (!pendingRemoteBundle || revision > pendingRemoteBundle.meta.revision) {
        pendingRemoteBundle = bundle;
      }
      return "deferred";
    }
    if (state.dirty) {
      state.revision = revision;
      setConflictStatus();
      return "conflict";
    }
    applyBundle(normalizeConfigBundle(bundle));
    onRemoteBundleApplied();
    return "applied";
  }

  function cancelSaveTimer() {
    if (saveTimer) timerApi.clearTimeout(saveTimer);
    saveTimer = 0;
  }

  function markDraftDirty(message = "Saved.") {
    state.dirty = true;
    pendingMessage = message;
  }

  function scheduleConfigSave(delay, message) {
    markDraftDirty(message);
    cancelSaveTimer();
    if (state.saveBlockedReason) {
      setStatus(state.saveBlockedReason, true);
      return;
    }
    const save = () => flushConfigSave().catch((error) => setStatus(error.message, true));
    if (delay > 0) {
      setStatus("Saving...", false);
      saveTimer = timerApi.setTimeout(save, delay);
    } else save();
  }

  async function saveDraft() {
    const snapshot = clone(state.config);
    state.dirty = false;
    setStatus("Saving...", false);
    try {
      const saved = await saveConfigBundle(state.revision, snapshot);
      state.revision = saved.meta.revision;
      if (!state.dirty) {
        state.config = saved.config;
        setStatus(pendingMessage, false);
      }
    } catch (error) {
      state.dirty = true;
      if (error?.code === "CONFIG_CONFLICT") setConflictStatus();
      throw error;
    }
  }

  function finishSave() {
    state.savePromise = null;
    const remote = pendingRemoteBundle;
    pendingRemoteBundle = null;
    if (remote) receiveRemoteBundle(remote);
  }

  async function flushConfigSave() {
    while (state.dirty || state.savePromise) {
      cancelSaveTimer();
      if (state.saveBlockedReason) throw new Error(state.saveBlockedReason);
      state.savePromise ??= saveDraft().finally(finishSave);
      await state.savePromise;
    }
  }

  function persistConfigNow(message) {
    markDraftDirty(message);
    return flushConfigSave();
  }

  function discardPendingConfigDraft() {
    cancelSaveTimer();
    state.dirty = false;
    state.saveBlockedReason = "";
  }

  return {
    discardPendingConfigDraft,
    flushConfigSave,
    persistConfigNow,
    receiveRemoteBundle,
    scheduleConfigSave,
    syncDraftWithPersistedBundle,
  };
}
