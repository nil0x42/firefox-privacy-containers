import { getContainerSlots } from "../domain/containers.js";
import { cookieEntry } from "../domain/cookies.js";
import { formatHostname } from "../domain/hosts.js";
import { DATA_TYPES, matchesDomain } from "../domain/site-data.js";
import { deleteCookies, getCookies, saveCookie } from "./cookies.js";
import { pageStorage, pageTarget } from "./web-storage.js";

// Bound concurrent calls to Firefox across tabs and sites.
async function mapBatches(items, task, signal) {
  const results = [];
  for (let i = 0; i < items.length; i += 6) {
    signal?.throwIfAborted();
    results.push(...await Promise.all(items.slice(i, i + 6).map(task)));
  }
  return results;
}

export async function assertLiveStores(api, choices, storeIds) {
  const live = getContainerSlots(await api.contextualIdentities.query({}));
  for (const id of new Set(storeIds)) {
    const current = live.find((item) => item.cookieStoreId === id);
    if (!current || current.name !== choices.get(id)?.name) {
      throw new Error("Containers changed. Refresh before continuing.");
    }
  }
}

export async function readSiteData(api, storeIds, scope = null, signal) {
  const entries = [];
  const pages = [];
  const sites = [];
  const unavailable = [];
  const stores = new Set(storeIds);
  const inScope = (site) => !scope || matchesDomain(site.host, scope.domains, scope.subdomains);
  signal?.throwIfAborted();

  async function readPages() {
    let open;
    try {
      open = await api.tabs.query({});
    } catch {
      for (const storeId of stores) unavailable.push({ storeId, reason: "Open pages unavailable" });
      return [];
    }
    const tabs = open.map(pageTarget)
      .filter((site) => site && stores.has(site.storeId));
    sites.push(...tabs);
    const snapshots = tabs.filter(inScope).map((target) => ({ target }));
    const groups = Map.groupBy(snapshots, ({ target }) =>
      JSON.stringify([target.storeId, target.origin]));
    const sessions = [];

    // Read shared keys once per origin and store. If a page is inaccessible,
    // let the next tab try just the storage areas that are still missing.
    await mapBatches([...groups.values()], async (group) => {
      let types = ["local", "session", "cache"];
      for (const snapshot of group) {
        if (types.length === 1) {
          sessions.push(snapshot);
          continue;
        }
        signal?.throwIfAborted();
        const result = await pageStorage(api, snapshot.target, "list", types);
        snapshot.result = result;
        if (result) types = types.filter((type) => type === "session" || result.keys[type] === null);
      }
    }, signal);
    await mapBatches(sessions, async (snapshot) => {
      snapshot.result = await pageStorage(api, snapshot.target, "list", ["session"]);
    }, signal);
    return snapshots;
  }

  async function readCookies(storeId) {
    try {
      const domain = scope?.domains.length === 1 ? scope.domains[0] : "";
      const cookies = await getCookies(api, storeId, { domain });
      const hosts = new Set();
      for (const cookie of cookies) {
        if (cookie.storeId !== storeId) continue;
        const entry = cookieEntry(cookie);
        hosts.add(entry.host);
        if (inScope(entry)) entries.push(entry);
      }
      for (const host of hosts) sites.push({ storeId, host });
    } catch {
      unavailable.push({ storeId, type: "cookie", reason: "Cookies unavailable" });
    }
  }

  const [snapshots] = await Promise.all([readPages(), mapBatches(storeIds, readCookies, signal)]);
  signal?.throwIfAborted();
  for (const { target, result } of snapshots) {
    if (!result) {
      unavailable.push({ ...target, reason: target.discarded ? "Unloaded tab" : "Page unavailable" });
      continue;
    }
    const page = { ...target, timeOrigin: result.timeOrigin, documentId: result.documentId, types: [] };
    pages.push(page);
    for (const [type, keys] of Object.entries(result.keys)) {
      if (!keys) {
        unavailable.push({ ...target, type, reason: `${DATA_TYPES[type]} unavailable` });
        continue;
      }
      page.types.push(type);
      for (const name of keys) {
        if (name !== null) entries.push({ type, name, storeId: page.storeId, host: page.host, page });
      }
    }
  }
  return { entries, pages, sites, unavailable };
}

export async function readValue(api, entry) {
  if (entry.type === "cookie") return entry.cookie.value;
  if (entry.type === "cache") return null;
  const [result] = await pageStorage(api, entry.page, "read", [
    { type: entry.type, name: entry.name },
  ]) || [];
  if (result?.value == null) throw new Error("This key is unavailable. Refresh to check the page.");
  return result.value;
}

export async function saveEntry(api, entry, previous) {
  if (entry.type === "cookie" && entry.storeId === entry.cookie.storeId) {
    return saveCookie(api, entry.cookie, previous);
  }
  const { type, name, value, page } = entry;
  if (!page || page.storeId !== entry.storeId || page.host !== entry.host || !page.types.includes(type) ||
      !["local", "session"].includes(type)) {
    return "Choose an open page in this container.";
  }
  const [result] = await pageStorage(api, page, "save", [
    { type, name, value, previous: previous ?? null },
  ]) || [];
  if (result === "saved") return "";
  if (result === "changed") {
    return previous == null ? "This key already exists. Edit it instead." :
      "This key changed. Refresh and try again.";
  }
  return "Could not save this key. Check that the page is open and has space available.";
}

// Keep values only for the confirmation. A key changed while the prompt was
// open must not be deleted with the rest of the selection.
export async function prepareDeletion(api, entries, signal) {
  const keys = entries.filter(({ type, previous }) =>
    (type === "local" || type === "session") && previous === undefined);
  const snapshots = new Map();
  await mapBatches([...Map.groupBy(keys, (entry) => entry.page)], async ([page, group]) => {
    const values = await pageStorage(api, page, "read", group.map(({ type, name }) => ({ type, name })));
    group.forEach((entry, i) => snapshots.set(entry, values?.[i]));
  }, signal);
  signal?.throwIfAborted();
  return entries.map((entry) => {
    if (!snapshots.has(entry)) return entry;
    const value = snapshots.get(entry)?.value;
    return value === undefined ? { ...entry, failed: true } : { ...entry, previous: value };
  });
}

export async function deleteEntries(api, entries) {
  // Process sites concurrently, checking each cookie on a host just before
  // deleting it. A document can check and delete its selected keys in one call.
  const groups = Map.groupBy(entries, (entry) => {
    if (entry.failed) return null;
    if (entry.type === "cookie") return `${entry.storeId}:${entry.host}`;
    const { page } = entry;
    return page && page.storeId === entry.storeId && page.host === entry.host ? page : null;
  });
  const outcomes = await mapBatches([...groups], async ([target, group]) => {
    if (!target) return group.map((entry) => ({ entry, status: "failed" }));
    let results;
    try {
      results = typeof target === "string"
        ? await deleteCookies(api, group)
        : await pageStorage(api, target, "delete", group.map(({ type, name, previous }) =>
          ({ type, name, previous }),
        ));
    } catch {
      results = null;
    }
    return group.map((entry, i) => ({ entry, status: results?.[i] || "failed" }));
  });
  return outcomes.flat();
}

export async function clearSites(api, targets, types, entries, unavailable = []) {
  if (!targets.length || targets.some(({ storeId, hostnames }) =>
    !storeId || !hostnames.length || hostnames.some((host) => !host))) {
    throw new Error("Choose a domain and container before clearing site data.");
  }
  const clearStorage = types.includes("storage");
  const clearDatabases = types.includes("indexedDB");
  // Firefox 146 added session storage to browsingData's localStorage option.
  const listedTypes = types.filter((type) => type === "cookie" || type === "cache");
  if (clearStorage && parseInt((await api.runtime.getBrowserInfo()).version, 10) < 146) {
    listedTypes.push("session");
  }
  const covered = (entry) => targets.some((target) => target.storeId === entry.storeId &&
    (entry.host == null || target.hostnames.includes(formatHostname(entry.host))));
  const selected = entries.filter((entry) => listedTypes.includes(entry.type) && covered(entry));

  const results = await deleteEntries(api, selected);
  for (const page of unavailable.filter(covered)) {
    for (const type of listedTypes) {
      if (page.type ? page.type !== type : type === "cookie") continue;
      results.push({ entry: { ...page, type, host: page.host || "All selected hosts" }, status: "failed" });
    }
  }
  for (const { storeId, hostnames } of targets) {
    for (const [type, enabled] of [["localStorage", clearStorage], ["indexedDB", clearDatabases]]) {
      if (!enabled) continue;
      const entry = { type, storeId, host: hostnames.join(", ") };
      try {
        await api.browsingData.remove({ cookieStoreId: storeId, hostnames }, { [type]: true });
        results.push({ entry, status: "cleared" });
      } catch {
        results.push({ entry, status: "failed" });
      }
    }
  }
  return results;
}
