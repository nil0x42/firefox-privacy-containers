import { createDefaultConfig } from "../domain/config.js";
import { compileRuntime } from "./runtime-manager.js";

export function createBackgroundState() {
  const config = createDefaultConfig();
  return {
    badgeTextByTabId: new Map(),
    config,
    tabCookieStoreIdByTabId: new Map(),
    tabIdsByCookieStoreId: new Map(),
    containersById: new Map(),
    blockedPageEntries: new Map(),
    requestContextCachePrimary: { requestId: "", context: null },
    requestContextCacheSecondary: { requestId: "", context: null },
    routingReady: false,
    runtime: compileRuntime(config),
  };
}
