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
    tabIndex.setTrackedTabs(await browser.tabs.query({}));
  }

  async function handleContainerRemoved(cookieStoreId) {
    containerCache.removeContainerFromCache(cookieStoreId);
    // Check for settings inside the write queue, after any save in flight.
    await configService.removeContainer(cookieStoreId);
    if (state.runtime.headerRuntime.planByContainerId[cookieStoreId]) {
      runtimeManager.refreshHeaders();
    }
    await shortcuts.refreshCommandDescriptions();
  }

  async function handleContainersChangedMessage() {
    await containerCache.refreshContainerCache();
    runtimeManager.refreshHeaders();
    await shortcuts.refreshCommandDescriptions();
    return { ok: true };
  }

  async function handleContainerChanged(identity) {
    const previous = containerCache.upsertContainerCache(identity);
    const setting = state.config.containerSettings[identity.cookieStoreId];
    if (!previous || (previous.color !== identity.color && setting?.pwnFoxColorEnabled)) {
      runtimeManager.refreshHeaders();
    }
    if (!previous || previous.name !== identity.name) {
      await shortcuts.refreshCommandDescriptions();
    }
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
    handleContainerChanged,
    handleContainerRemoved,
    handleContainersChangedMessage,
    initialize,
    reconcileBrowserState,
  };
}
