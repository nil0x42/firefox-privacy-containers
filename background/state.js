export function createEmptyRequestContextCacheSlot() {
    return {
      requestId: "",
      cookieStoreId: "",
      method: "",
      url: "",
      context: null,
    };
  }

export function createBackgroundState(Shared) {
    const config = Shared.createDefaultConfig();
    return {
      badgeTextByTabId: new Map(),
      config,
      tabCookieStoreIdByTabId: new Map(),
      tabIdsByCookieStoreId: new Map(),
      containers: [],
      containerMetaById: new Map(),
      blockedPageEntries: new Map(),
      requestContextCachePrimary: createEmptyRequestContextCacheSlot(),
      requestContextCacheSecondary: createEmptyRequestContextCacheSlot(),
      routingReady: false,
      runtime: Shared.compileRuntime(config, []),
    };
  }
