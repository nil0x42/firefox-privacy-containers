import { compileRuntime, createDefaultConfig } from "../domain/config.js";

export function createBackgroundState() {
  const config = createDefaultConfig();
  return {
    badgeTextByTabId: new Map(),
    config,
    tabCookieStoreIdByTabId: new Map(),
    tabIdsByCookieStoreId: new Map(),
    containers: [],
    containerMetaById: new Map(),
    blockedPageEntries: new Map(),
    requestContextCachePrimary: { requestId: "", context: null },
    requestContextCacheSecondary: { requestId: "", context: null },
    routingReady: false,
    runtime: compileRuntime(config, []),
  };
}
