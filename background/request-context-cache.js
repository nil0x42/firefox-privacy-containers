import { buildRequestContext, getEffectiveCookieStoreId } from "../domain/hosts.js";
import { normalizeText } from "../domain/values.js";

function matches(slot, requestId, details) {
  return slot.requestId === requestId &&
    slot.context.cookieStoreId === getEffectiveCookieStoreId(details.cookieStoreId) &&
    slot.context.method === normalizeText(details.method).toUpperCase() &&
    slot.context.url === normalizeText(details.url);
}

export function createRequestContextCache({ state }) {
  function getRequestContext(details) {
    const id = normalizeText(details?.requestId);
    if (!id) return buildRequestContext(details);

    const primary = state.requestContextCachePrimary;
    if (matches(primary, id, details)) return primary.context;

    // Firefox can interleave the proxy and webRequest events of two requests.
    const secondary = state.requestContextCacheSecondary;
    if (!matches(secondary, id, details)) {
      secondary.context = buildRequestContext(details);
      secondary.requestId = id;
    }
    state.requestContextCachePrimary = secondary;
    state.requestContextCacheSecondary = primary;
    return secondary.context;
  }

  return { getRequestContext };
}
