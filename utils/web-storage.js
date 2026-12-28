import { urlHostname } from "../domain/hosts.js";
import { parseWebUrl } from "../domain/tabs.js";

export function pageTarget(tab) {
  if (!tab || tab.incognito || !tab.cookieStoreId) return null;
  const url = parseWebUrl(tab.url);
  if (!url) return null;
  const host = urlHostname(url);
  if (!host) return null;
  return {
    storeId: tab.cookieStoreId,
    host,
    origin: url.origin,
    tabId: tab.id,
    title: tab.title?.trim(),
    discarded: Boolean(tab.discarded),
  };
}

// Serialized by scripting.executeScript. Keep the origin check and the write
// in the same document, even on Firefox versions without documentIds.
async function accessStorage(origin, timeOrigin, operation, entries, limit) {
  if (window.location.origin !== origin || window !== window.top ||
      (timeOrigin != null && window.performance.timeOrigin !== timeOrigin)) {
    return null;
  }

  function storage(type) {
    return type === "local" ? window.localStorage : window.sessionStorage;
  }

  if (operation === "list") {
    const keys = {};
    for (const type of entries) {
      try {
        if (type === "cache") {
          if (window.isSecureContext) keys.cache = await window.caches.keys();
        } else {
          const area = storage(type);
          keys[type] = Array.from({ length: area.length }, (_, i) => area.key(i));
        }
      } catch {
        keys[type] = null;
      }
    }
    return { keys, timeOrigin: window.performance.timeOrigin };
  }

  const results = [];
  for (const { type, name, value, previous } of entries) {
    try {
      if (type === "cache" && operation === "delete") {
        results.push(await window.caches.delete(name) ? "deleted" : "missing");
        continue;
      }
      if (type !== "local" && type !== "session") {
        results.push("failed");
        continue;
      }
      const area = storage(type);
      const current = area.getItem(name);
      if (operation === "read") {
        results.push({ value: limit && current ? current.slice(0, limit) : current });
      } else if (operation === "delete" && current === null) {
        results.push("missing");
      } else if (previous !== undefined && current !== previous) {
        results.push("changed");
      } else if (operation === "delete") {
        area.removeItem(name);
        results.push(area.getItem(name) === null ? "deleted" : "failed");
      } else if (operation === "save" && previous !== undefined && typeof value === "string") {
        area.setItem(name, value);
        results.push(area.getItem(name) === value ? "saved" : "failed");
      } else results.push("failed");
    } catch {
      results.push("failed");
    }
  }
  return results;
}

export async function pageStorage(browserApi, target, operation, entries = [], limit = null) {
  if (target.discarded) return null;
  try {
    if (operation !== "list") {
      if (target.timeOrigin == null) return null;
      const current = pageTarget(await browserApi.tabs.get(target.tabId));
      if (!current || current.discarded || current.storeId !== target.storeId ||
          current.origin !== target.origin) return null;
    }
    const injection = { tabId: target.tabId };
    if (target.documentId) injection.documentIds = [target.documentId];
    const [frame] = await browserApi.scripting.executeScript({
      target: injection,
      injectImmediately: true,
      func: accessStorage,
      args: [target.origin, target.timeOrigin ?? null, operation, entries, limit],
    });
    if (frame?.frameId !== 0 || frame.error || !frame.result) return null;
    if (operation === "list") return { ...frame.result, documentId: frame.documentId };
    return frame.result;
  } catch {
    // The page may have navigated, closed, or refused access.
  }
  return null;
}
