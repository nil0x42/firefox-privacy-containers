import { cleanupRemovedContainer } from "../domain/config.js";

export function createLifecycleController(deps) {
    const {
      state,
      browser,
      runtimeManager,
      containerCache,
      tabIndex,
      badges,
      shortcuts,
      configService,
    } = deps;
    let initializationPromise = null;

    async function refreshTabCache() {
      const tabs = await browser.tabs.query({});
      tabIndex.setTrackedTabs(tabs);
      return tabs;
    }

    function haveContainerSlotsChanged(previousSlotIds, nextSlotIds) {
      if (previousSlotIds.length !== nextSlotIds.length) {
        return true;
      }

      return previousSlotIds.some(
        (cookieStoreId, index) => cookieStoreId !== nextSlotIds[index],
      );
    }

    function shouldRebuildHeadersForContainerUpdate(
      previousMeta,
      nextMeta,
      cookieStoreId,
    ) {
      if (!previousMeta || !nextMeta) {
        return true;
      }

      if (previousMeta.color === nextMeta.color) {
        return false;
      }

      const setting = state.config.containerSettings[cookieStoreId];
      return Boolean(setting && setting.pwnFoxColorEnabled);
    }

    async function handleContainerCacheChanged(previousSlotIds, options) {
      const parts = ["shortcuts"];
      if (options?.rebuildHeaders !== false) parts.push("headers");
      runtimeManager.refreshRuntimeParts(parts);
      const nextSlotIds = state.runtime.shortcutRuntime.containerIdBySlot;

      if (
        haveContainerSlotsChanged(previousSlotIds, nextSlotIds) ||
        Boolean(options && options.refreshCommands)
      ) {
        await shortcuts.refreshCommandDescriptions();
      }
    }

    async function handleContainerRemoved(cookieStoreId) {
      const previousSlotIds =
        state.runtime.shortcutRuntime.containerIdBySlot.slice();
      const hadSetting = Boolean(state.config.containerSettings[cookieStoreId]);
      containerCache.removeContainerFromCache(cookieStoreId);

      if (hadSetting) {
        await configService.mutate(
          (config) => cleanupRemovedContainer(config, cookieStoreId),
        );
      }

      runtimeManager.refreshRuntimeParts(["shortcuts"]);

      if (
        haveContainerSlotsChanged(
          previousSlotIds,
          state.runtime.shortcutRuntime.containerIdBySlot,
        )
      ) {
        await shortcuts.refreshCommandDescriptions();
      }
    }

    async function handleContainersChangedMessage() {
      const previousSlotIds =
        state.runtime.shortcutRuntime.containerIdBySlot.slice();
      try {
        await containerCache.refreshContainerCache();
        await handleContainerCacheChanged(previousSlotIds, {
          rebuildHeaders: true,
          refreshCommands: true,
        });
        return { ok: true };
      } catch (_) {
        return { ok: false };
      }
    }

    async function handleContainerCreated(contextualIdentity) {
      const previousSlotIds =
        state.runtime.shortcutRuntime.containerIdBySlot.slice();
      containerCache.upsertContainerCache(contextualIdentity);
      await handleContainerCacheChanged(previousSlotIds, {
        rebuildHeaders: true,
        refreshCommands: true,
      });
    }

    async function handleContainerUpdated(contextualIdentity) {
      const previousSlotIds =
        state.runtime.shortcutRuntime.containerIdBySlot.slice();
      const previousMeta = containerCache.getContainerMeta(
        contextualIdentity.cookieStoreId,
      );
      containerCache.upsertContainerCache(contextualIdentity);
      await handleContainerCacheChanged(previousSlotIds, {
        rebuildHeaders: shouldRebuildHeadersForContainerUpdate(
          previousMeta,
          containerCache.getContainerMeta(contextualIdentity.cookieStoreId),
          contextualIdentity.cookieStoreId,
        ),
        refreshCommands:
          !previousMeta || previousMeta.name !== contextualIdentity.name,
      });
    }

    async function initializeOnce() {
      state.config = (await configService.getBundle()).config;
      await Promise.all([containerCache.refreshContainerCache(), refreshTabCache()]);
      runtimeManager.rebuildRuntime();
    }

    function initialize() {
      if (!initializationPromise) {
        initializationPromise = initializeOnce().catch((error) => {
          initializationPromise = null;
          throw error;
        });
      }
      return initializationPromise;
    }

    async function reconcileBrowserState() {
      await initialize();
      await Promise.all([
        badges.updateAllBadges(),
        shortcuts.refreshCommandDescriptions(),
      ]);
    }

    return {
      handleContainerCreated,
      handleContainerRemoved,
      handleContainerUpdated,
      handleContainersChangedMessage,
      initialize,
      reconcileBrowserState,
    };
  }
