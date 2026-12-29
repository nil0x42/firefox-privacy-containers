import { JSDOM } from "jsdom";
import { cookieKey } from "../domain/cookies.js";

export const DEFAULT = "firefox-default";
export const WORK = "firefox-container-1";

export function cookie(overrides = {}) {
  return {
    storeId: DEFAULT, domain: "example.test", hostOnly: true, path: "/", name: "theme",
    value: "orange", secure: true, httpOnly: false, session: true, sameSite: "unspecified",
    firstPartyDomain: "", ...overrides,
  };
}

// A single web origin for exercising the same isolated function Firefox injects.
export function siteBrowser(t, html = "") {
  const { window } = new JSDOM(html, { url: "https://example.test/" });
  const previous = { window: globalThis.window, document: globalThis.document, browser: globalThis.browser };
  t.after(() => {
    window.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });

  const tabs = [{ id: 8, url: window.location.href, cookieStoreId: DEFAULT }];
  const containers = [{ cookieStoreId: WORK, name: "Work" }];
  const jar = [];
  const caches = new Set();
  const removals = [];
  const calls = [];
  window.isSecureContext = true;
  window.caches = {
    keys: async () => [...caches],
    delete: async (name) => caches.delete(name),
  };
  const api = {
    contextualIdentities: { query: async () => containers },
    tabs: {
      query: async () => tabs,
      get: async (id) => tabs.find((tab) => tab.id === id),
    },
    cookies: {
      async getAll({ storeId }) {
        return jar.filter((item) => item.storeId === storeId).map((item) => ({ ...item }));
      },
      async set({ url, domain, ...details }) {
        const updated = {
          ...details,
          hostOnly: !domain,
          domain: domain ? `.${domain}` : new URL(url).hostname,
          session: !details.expirationDate,
        };
        const index = jar.findIndex((item) => cookieKey(item) === cookieKey(updated));
        if (index >= 0) jar.splice(index, 1);
        if (details.expirationDate !== 1) jar.push(updated);
      },
    },
    scripting: {
      async executeScript({ target, func, args }) {
        calls.push({ tabId: target.tabId, operation: args[2] });
        return [{ frameId: 0, result: await func(...args) }];
      },
    },
    browsingData: {
      async remove(options, types) { removals.push({ options, types }); },
    },
    permissions: { contains: async () => true, request: async () => true },
    runtime: { getBrowserInfo: async () => ({ version: "146.0" }) },
  };
  Object.assign(globalThis, { browser: api, window, document: window.document });
  return { api, window, tabs, containers, jar, caches, removals, calls };
}
