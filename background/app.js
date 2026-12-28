import * as constants from "./constants.js";
import { createBackgroundState } from "./state.js";
import { createTabIndex } from "./tab-index.js";
import { createRequestContextCache } from "./request-context-cache.js";
import { createContainerCache } from "./container-cache.js";
import { createTabActions } from "./tab-actions.js";
import { createRuntimeManager } from "./runtime-manager.js";
import { createBlockedPageStore } from "./blocked-page-store.js";
import { createBadgeManager } from "./badges.js";
import { createShortcutManager } from "./shortcuts.js";
import { createRequestHandlers } from "./request-handlers.js";
import { createLifecycleController } from "./lifecycle.js";
import { createEventBinder } from "./events.js";
import { createConfigService } from "./config-service.js";

export function createBackgroundApp({ browser = globalThis.browser } = {}) {
  const state = createBackgroundState();
  const tabIndex = createTabIndex({ state });
  const containerCache = createContainerCache({ browser, state });
  const requestContextCache = createRequestContextCache({ state });
  const tabActions = createTabActions({ browser });
  const badges = createBadgeManager({ browser, state, tabIndex });
  const runtimeManager = createRuntimeManager({ state, badges });
  const configService = createConfigService({
    browser,
    writerId: constants.BACKGROUND_WRITER_ID,
    prepareChange: runtimeManager.prepareConfigChange,
  });
  const blockedPageStore = createBlockedPageStore({
    browser,
    constants,
    containerCache,
    state,
    tabActions,
  });
  const requestHandlers = createRequestHandlers({
    blockedPageStore,
    containerCache,
    constants,
    requestContextCache,
    state,
    waitForRoutingReady: () =>
      lifecycle.initialize().then(() => state.routingReady),
  });
  const shortcuts = createShortcutManager({
    browser,
    containerCache,
    state,
    tabActions,
  });
  const lifecycle = createLifecycleController({
    badges,
    browser,
    containerCache,
    configService,
    runtimeManager,
    shortcuts,
    state,
    tabIndex,
  });
  const events = createEventBinder({
    badges,
    blockedPageStore,
    browser,
    configService,
    lifecycle,
    requestHandlers,
    shortcuts,
    state,
    tabIndex,
  });

  return {
    bindBrowserEvents: events.bindBrowserEvents,
    createBlockedPageEntry: blockedPageStore.createBlockedPageEntry,
    configService,
    enforceHostRules: requestHandlers.enforceHostRules,
    getBlockedPageContextPayload: blockedPageStore.getBlockedPageContextPayload,
    getBlockedPageEntry: blockedPageStore.getBlockedPageEntry,
    handleRuntimeMessage: events.handleRuntimeMessage,
    initialize: lifecycle.initialize,
    openBlockedUrlInContainer: blockedPageStore.openBlockedUrlInContainer,
    rebuildRuntime: runtimeManager.rebuildRuntime,
    removeBlockedPageEntriesForTab: blockedPageStore.removeBlockedPageEntriesForTab,
    setContainerCache: containerCache.setContainerCache,
    setTrackedTabs: tabIndex.setTrackedTabs,
    setProxy: requestHandlers.setProxy,
    state,
    updateAllBadges: badges.updateAllBadges,
    updateBadgesForContainers: badges.updateBadgesForContainers,
  };
}

if (globalThis.browser) {
  const app = createBackgroundApp();
  // Event-page listeners must be registered synchronously during startup.
  app.bindBrowserEvents();
  app.initialize().catch((error) => {
    console.error("Failed to initialize Privacy Containers", error);
  });
}
