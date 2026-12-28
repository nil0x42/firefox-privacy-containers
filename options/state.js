import { createConfigMeta, createDefaultConfig, normalizeConfigBundle } from "../domain/config.js";
import { clone } from "../domain/values.js";

export function createOptionsState() {
  const defaultConfig = createDefaultConfig();
  return {
    activeTab: "containers",
    colorChoices: [],
    commands: [],
    config: defaultConfig,
    containers: [],
    iconChoices: [],
    pendingIdentitySaves: new Map(),
    pendingRemoteBundle: null,
    pendingSaveMessage: "Saved.",
    persistedConfig: clone(defaultConfig),
    persistedMeta: createConfigMeta(),
    saveBlockedReason: "",
    draftVersion: 0,
    dirty: false,
    containerReorderInFlight: false,
    transferBusy: false,
    transferInstanceId: "",
    transferPlatform: "",
    saveInFlight: false,
    savePromise: Promise.resolve(),
    saveTimer: 0,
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
  function setPersistedBundle(bundle) {
    state.persistedConfig = bundle.config;
    state.persistedMeta = bundle.meta;
  }

  function syncDraftWithPersistedBundle(bundle) {
    setPersistedBundle(bundle);
    state.config = clone(state.persistedConfig);
    state.draftVersion += 1;
    state.dirty = false;
    state.saveBlockedReason = "";
  }

  function applyRemoteBundle(bundle) {
    if (bundle.meta.revision <= state.persistedMeta.revision) {
      return "ignored";
    }

    if (!state.dirty && !state.saveInFlight) {
      syncDraftWithPersistedBundle(bundle);
      onRemoteBundleApplied();
      return "applied";
    }

    setPersistedBundle(bundle);
    setConflictStatus();
    return "conflict";
  }

  function receiveRemoteBundle(bundle) {
    const normalizedBundle = normalizeConfigBundle(bundle);
    if (normalizedBundle.meta.revision <= state.persistedMeta.revision) {
      return "ignored";
    }

    if (!state.saveInFlight) {
      return applyRemoteBundle(normalizedBundle);
    }

    if (
      !state.pendingRemoteBundle ||
      normalizedBundle.meta.revision >
        state.pendingRemoteBundle.meta.revision
    ) {
      state.pendingRemoteBundle = normalizedBundle;
    }
    return "deferred";
  }

  function reconcilePendingRemoteBundle() {
    const bundle = state.pendingRemoteBundle;
    state.pendingRemoteBundle = null;
    return bundle ? applyRemoteBundle(bundle) : "ignored";
  }

  function markDraftDirty() {
    state.dirty = true;
    state.draftVersion += 1;
  }

  function scheduleConfigSave(delay, message) {
    state.pendingSaveMessage = message || "Saved.";
    markDraftDirty();

    if (state.saveBlockedReason) {
      setStatus(state.saveBlockedReason, true);
      return;
    }

    setStatus("Saving...", false);
    if (state.saveTimer) {
      timerApi.clearTimeout(state.saveTimer);
    }
    if (delay <= 0) {
      state.saveTimer = 0;
      flushConfigSave().catch((error) => setStatus(error.message, true));
      return;
    }

    state.saveTimer = timerApi.setTimeout(() => {
      flushConfigSave().catch((error) => setStatus(error.message, true));
    }, delay);
  }

  async function flushConfigSave() {
    if (state.saveBlockedReason) {
      throw new Error(state.saveBlockedReason);
    }
    if (state.saveTimer) {
      timerApi.clearTimeout(state.saveTimer);
      state.saveTimer = 0;
    }
    if (state.saveInFlight) {
      await state.savePromise;
      return state.dirty ? flushConfigSave() : state.savePromise;
    }
    if (!state.dirty) {
      return state.savePromise;
    }

    state.saveInFlight = true;
    const snapshot = clone(state.config);
    const expectedRevision = state.persistedMeta.revision;
    const requestedDraftVersion = state.draftVersion;
    const successMessage = state.pendingSaveMessage;
    setStatus("Saving...", false);
    state.dirty = false;

    state.savePromise = saveConfigBundle(expectedRevision, snapshot)
      .then((savedBundle) => {
        setPersistedBundle(savedBundle);
        if (state.draftVersion === requestedDraftVersion) {
          state.config = clone(savedBundle.config);
        }
        if (state.draftVersion === requestedDraftVersion && !state.dirty) {
          setStatus(successMessage, false);
        } else {
          setStatus("Saving...", false);
        }
      })
      .catch((error) => {
        if (error?.code === "CONFIG_CONFLICT") {
          setConflictStatus();
        }
        state.dirty = true;
        throw error;
      })
      .finally(() => {
        state.saveInFlight = false;
        reconcilePendingRemoteBundle();
      });

    await state.savePromise;
    return state.dirty ? flushConfigSave() : state.savePromise;
  }

  function persistConfigNow(message) {
    markDraftDirty();
    state.pendingSaveMessage = message || "Saved.";
    return flushConfigSave();
  }

  function discardPendingConfigDraft() {
    if (state.saveTimer) {
      timerApi.clearTimeout(state.saveTimer);
      state.saveTimer = 0;
    }
    state.dirty = false;
    state.saveBlockedReason = "";
  }

  return {
    discardPendingConfigDraft,
    flushConfigSave,
    markDraftDirty,
    persistConfigNow,
    receiveRemoteBundle,
    scheduleConfigSave,
    setPersistedBundle,
    syncDraftWithPersistedBundle,
  };
}
