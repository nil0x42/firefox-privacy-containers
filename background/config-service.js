import * as Config from "../domain/config.js";
import { OPTIONS_UI_KEY, normalizeActiveTab } from "../domain/ui-state.js";

export function createConfigService({
  browser,
  writerId,
  prepareChange = () => null,
}) {
  let currentBundle = null;
  let initialization = null;
  let writeQueue = Promise.resolve();

  function enqueue(task) {
    const result = writeQueue.then(task, task);
    writeQueue = result.catch(() => undefined);
    return result;
  }

  async function commitBundle(bundle) {
    const change = prepareChange(bundle);
    await browser.storage.local.set({ [Config.CONFIG_KEY]: bundle });
    currentBundle = bundle;
    if (!change) {
      return bundle;
    }

    change.commit();
    try {
      await change.reconcile();
    } catch (error) {
      console.error("Failed to reconcile committed configuration", error);
    }
    return bundle;
  }

  function isPermanentInitializationError(error) {
    return (
      error?.code === "CONFIG_INVALID" ||
      error?.code === "CONFIG_VERSION_UNSUPPORTED"
    );
  }

  function initialize() {
    if (!initialization) {
      initialization = (async () => {
        const values = await browser.storage.local.get([
          Config.CONFIG_KEY,
          OPTIONS_UI_KEY,
        ]);
        const hasStoredConfig = Object.hasOwn(values, Config.CONFIG_KEY);
        const hasStoredUi = Object.hasOwn(values, OPTIONS_UI_KEY);
        const stored = values[Config.CONFIG_KEY];
        const bundle = hasStoredConfig
          ? Config.normalizeConfigBundle(stored)
          : Config.createConfigBundle(Config.createDefaultConfig(), {
              revision: 0,
              writer: writerId,
            });
        const updates = {};

        if (!hasStoredUi) {
          const legacyUi = stored?.config?.ui || stored?.ui;
          if (legacyUi?.activeTab) {
            updates[OPTIONS_UI_KEY] = {
              activeTab: normalizeActiveTab(legacyUi.activeTab),
            };
          }
        }

        if (!hasStoredConfig || JSON.stringify(stored) !== JSON.stringify(bundle)) {
          updates[Config.CONFIG_KEY] = bundle;
        }
        if (Object.keys(updates).length) {
          await browser.storage.local.set(updates);
        }
        currentBundle = bundle;
        return bundle;
      })().catch((error) => {
        if (!isPermanentInitializationError(error)) {
          initialization = null;
        }
        throw error;
      });
    }
    return initialization;
  }

  async function getBundle() {
    return currentBundle || initialize();
  }

  async function update(getNextConfig, writer = writerId) {
    await initialize();
    return enqueue(() => {
      const config = getNextConfig(currentBundle);
      if (config === currentBundle.config) return currentBundle;
      const validation = Config.validateConfig(config);
      if (!validation.valid) {
        const error = new Error(validation.errors.join("\n"));
        error.code = "CONFIG_INVALID";
        error.validationErrors = validation.errors;
        throw error;
      }

      // Match createConfigBundle's field order for the startup migration check.
      return commitBundle({
        meta: Config.createConfigMeta({
          revision: currentBundle.meta.revision + 1,
          updatedAt: new Date().toISOString(),
          writer,
        }),
        config: validation.config,
      });
    });
  }

  function save(expectedRevision, config, importId) {
    return update((bundle) => {
      if (bundle.meta.revision !== expectedRevision) {
        const error = new Error(
          `Config revision mismatch: expected ${expectedRevision}, got ${bundle.meta.revision}`,
        );
        error.code = "CONFIG_CONFLICT";
        error.bundle = bundle;
        throw error;
      }
      return config;
    }, importId);
  }

  function removeContainer(cookieStoreId) {
    return update(({ config }) => Config.cleanupRemovedContainer(config, cookieStoreId));
  }

  return { getBundle, initialize, removeContainer, save };
}
