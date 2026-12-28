import assert from "node:assert/strict";
import test from "node:test";
import { cookieEntry, cookieKey, validateCookie } from "../domain/cookies.js";
import { filterEntries, parseDomains, selectRange, siteTargets } from "../domain/site-data.js";
import { getContainerChoices } from "../options/picker.js";
import { operationSummary } from "../options/site-actions.js";
import { getCookies } from "../utils/cookies.js";
import {
  assertLiveStores, clearSites, deleteEntries, prepareDeletion, readSiteData, readStorageValues, saveEntry,
} from "../utils/site-data.js";
import { pageStorage, pageTarget } from "../utils/web-storage.js";
import { cookie, DEFAULT, siteBrowser, WORK } from "./site-data-browser.js";

const filters = { stores: [], domains: [], types: [], subdomains: true, search: "" };

test("domain input accepts pasted host lists and rejects ambiguous or broader targets", () => {
  assert.deepEqual(parseDomains("  .Example.test., EXAMPLE.test\nbücher.test;localhost  "),
    ["example.test", "xn--bcher-kva.test", "localhost"]);
  assert.deepEqual(parseDomains("127.0.0.1, [::1], 2001:0db8::1"), ["127.0.0.1", "::1", "2001:db8::1"]);
  for (const invalid of ["", ".", "..site", "a..b", "a..", "*", "*.example.test", "a/b", "a\\b", "a?b",
    "a#b", "https://example.test", "user@site", "site:80", "[::1]:80", "[::1", "%65xample.test",
    "site,*.other", "127.1", "0127.0.0.1", "2130706433"]) {
    assert.deepEqual(parseDomains(invalid), [], invalid);
  }
});

test("filters combine alternatives within a field, respect DNS labels and count each type", () => {
  const entries = [
    { type: "cookie", host: "example.test", name: "flag", storeId: DEFAULT },
    { type: "session", host: "api.example.test", name: "View", storeId: WORK },
    { type: "local", host: "notexample.test", name: "flag", storeId: WORK },
    { type: "cache", host: "other.test", name: "assets", storeId: WORK },
  ];
  assert.deepEqual(filterEntries(entries, filters).visible, entries);
  const scope = { ...filters, domains: ["example.test", "other.test"], stores: [WORK, DEFAULT] };
  assert.deepEqual(filterEntries(entries, { ...scope, types: ["session", "cache"] }), {
    visible: [entries[1], entries[3]], counts: { cookie: 1, session: 1, cache: 1 },
    hosts: 2, stores: 1,
  });
  assert.deepEqual(filterEntries(entries, { ...scope, subdomains: false }).visible, [entries[0], entries[3]]);
  assert.deepEqual(filterEntries(entries, { ...scope, search: "  VIEW " }).visible, [entries[1]]);
  assert.deepEqual(filterEntries(entries, { ...scope, stores: [WORK], search: "EXAMPLE" }).visible, [entries[1]]);
});

test("whole-site targets are explicit per store, even for sites with no tab", () => {
  const stores = [DEFAULT, WORK];
  const sites = [
    { host: "api.example.test", storeId: DEFAULT, origin: "https://api.example.test:8443" },
    { host: "api.example.test", storeId: DEFAULT },
    { host: "notexample.test", storeId: WORK },
    { host: "::1", storeId: WORK, origin: "http://[::1]:8000" },
  ];
  const scope = { ...filters, domains: ["example.test", "::1"] };
  assert.deepEqual(siteTargets(filters, stores, sites), []);
  assert.deepEqual(siteTargets(scope, stores, sites), [
    { storeId: DEFAULT, hostnames: ["[::1]", "api.example.test", "api.example.test:8443", "example.test"] },
    { storeId: WORK, hostnames: ["[::1]", "[::1]:8000", "example.test"] },
  ]);
  assert.deepEqual(siteTargets({ ...scope, stores: [DEFAULT], subdomains: false }, stores, sites),
    [{ storeId: DEFAULT, hostnames: ["[::1]", "example.test"] }]);
});

test("range selection works backwards, ignores stale rows and can uncheck a range", () => {
  const selected = new Set();
  const entries = [1, 2, 3, 4];
  selectRange(entries, selected, 4, 2, true);
  assert.deepEqual([...selected], [2, 3, 4]);
  selectRange(entries, selected, 2, 3, false);
  selectRange(entries, selected, 22, 1, true);
  selectRange(entries, selected, 1, 22, false);
  assert.deepEqual([...selected], [4, 1]);
});

test("cookie writes keep identity, reject duplicates and refuse stale edits", async (t) => {
  const { api, jar } = siteBrowser(t);
  const base = cookie();
  const variants = [
    {}, { storeId: WORK }, { domain: ".example.test", hostOnly: false }, { path: "/app" },
    { firstPartyDomain: "other.test" },
    { partitionKey: { topLevelSite: "https://example.test", hasCrossSiteAncestor: true } },
    { partitionKey: { topLevelSite: "https://example.test", hasCrossSiteAncestor: false } },
  ].map(cookie);
  assert.equal(new Set(variants.map(cookieKey)).size, variants.length);
  for (const item of variants) assert.equal(await saveEntry(api, cookieEntry(item)), "");
  assert.match(await saveEntry(api, cookieEntry(base)), /already exists/);
  const update = cookieEntry({ ...base, value: "blue", httpOnly: true, sameSite: "lax" });
  assert.equal(await saveEntry(api, update, base), "");
  assert.match(await saveEntry(api, update, base), /changed/);
  const results = await deleteEntries(api, [cookieEntry(base), ...variants.slice(3).map(cookieEntry)]);
  assert.deepEqual(results.map((result) => result.status), ["changed", "deleted", "deleted", "deleted", "deleted"]);
  assert.deepEqual(jar.map((item) => item.value), ["orange", "orange", "blue"]);
  assert.throws(() => getCookies(api, ""), /container/);
});

test("invalid cookie attributes and Firefox failures never expose the value", async (t) => {
  const { api, jar } = siteBrowser(t);
  for (const change of [{ name: "a b" }, { value: "a;b" }, { path: "wrong" }, { session: false },
    { session: false, expirationDate: 1 }, { name: "__Host-id", path: "/sub" },
    { name: "__Secure-id", secure: false }, { sameSite: "no_restriction", secure: false }]) {
    assert.ok(validateCookie(cookie(change)));
    assert.ok(await saveEntry(api, cookieEntry(cookie(change))));
  }
  assert.equal(jar.length, 0);
  const entry = cookieEntry(cookie());
  api.cookies.set = async () => {};
  assert.match(await saveEntry(api, entry), /did not save/);
  jar.push(cookie());
  assert.equal((await deleteEntries(api, [entry]))[0].status, "failed");
  api.cookies.set = async () => { throw new Error("orange"); };
  assert.doesNotMatch(await saveEntry(api, entry, entry.cookie), /orange/);
  assert.equal((await deleteEntries(api, [entry]))[0].status, "failed");
  jar.length = 0;
  assert.equal((await deleteEntries(api, [entry]))[0].status, "missing");
});

test("a cookie changed during a batch is checked again before its turn", async (t) => {
  const { api, jar } = siteBrowser(t);
  jar.push(cookie(), cookie({ name: "color" }));
  const entries = jar.map((item) => cookieEntry({ ...item }));
  const set = api.cookies.set;
  api.cookies.set = async (details) => {
    await set(details);
    jar[0].value = "new";
  };
  const results = await deleteEntries(api, entries);
  assert.deepEqual(results.map(({ status }) => status), ["deleted", "changed"]);
  assert.equal(jar[0].value, "new");
});

test("bulk deletion overlaps independent hosts without launching every request", async (t) => {
  const { api, jar } = siteBrowser(t);
  for (let i = 0; i < 12; i++) jar.push(cookie({ domain: `site${i}.test` }));
  const entries = jar.map(cookieEntry);
  const { getAll } = api.cookies;
  const ready = Promise.withResolvers();
  const started = [];
  api.cookies.getAll = async (query) => {
    started.push(query.domain);
    await ready.promise;
    return getAll(query);
  };
  const pending = deleteEntries(api, entries);
  assert.ok(started.length > 1 && started.length < entries.length);
  ready.resolve();
  const results = await pending;
  assert.ok(results.every(({ status }) => status === "deleted"));
  assert.equal(jar.length, 0);
});

test("reading is scoped to normal HTTP tabs, with one local store and cache per origin", async (t) => {
  const { api, window, tabs, caches, jar, calls } = siteBrowser(t);
  const base = tabs[0];
  tabs.push({ ...base, id: 9 }, { ...base, id: 10, discarded: true }, { ...base, id: 11, incognito: true },
    { ...base, id: 12, url: "about:blank" }, { ...base, id: 13, cookieStoreId: WORK },
    { ...base, id: 14, url: "https://outside.test/" });
  jar.push(cookie(), cookie({ domain: "outside.test" }), cookie({ storeId: WORK }));
  window.localStorage.setItem("hello", "private text");
  window.sessionStorage.setItem("hello", "private text");
  caches.add("assets");
  const data = await readSiteData(api, [DEFAULT], { domains: ["example.test"], subdomains: true });
  assert.deepEqual(calls, [{ tabId: 8, operation: "list" }, { tabId: 9, operation: "list" }]);
  assert.deepEqual(data.entries.map((entry) => entry.type), ["cookie", "local", "session", "cache", "session"]);
  assert.doesNotMatch(JSON.stringify(data), /private text/);
  assert.equal(data.unavailable[0].reason, "Unloaded tab");
  assert.deepEqual(data.pages.map(({ types }) => types), [["local", "session", "cache"], ["session"]]);
  assert.equal(pageTarget(null), null);
  const controller = new window.AbortController();
  controller.abort();
  await assert.rejects(readSiteData(api, [DEFAULT], null, controller.signal), { name: "AbortError" });
});

test("shared storage retries only missing areas and keeps sessions distinct", async (t) => {
  const { api, window, tabs, caches } = siteBrowser(t);
  const base = tabs[0];
  tabs.push({ ...base, id: 9 }, { ...base, id: 10 }, { ...base, id: 11 },
    { ...base, id: 12, cookieStoreId: WORK });
  window.localStorage.setItem("theme", "dark");
  window.sessionStorage.setItem("view", "details");
  caches.add("assets");
  const reads = new Map();
  const execute = api.scripting.executeScript;
  api.scripting.executeScript = async (details) => {
    const id = details.target.tabId;
    reads.set(id, details.args[3]);
    if (id === 8) throw new Error("tab closed");
    const frames = await execute(details);
    if (id === 9) frames[0].result.keys.cache = null;
    return frames;
  };
  const data = await readSiteData(api, [DEFAULT, WORK]);
  const all = ["local", "session", "cache"];
  assert.deepEqual(reads.get(8), all);
  assert.deepEqual(reads.get(9), all);
  assert.deepEqual(reads.get(10), ["session", "cache"]);
  assert.deepEqual(reads.get(11), ["session"]);
  assert.deepEqual(reads.get(12), all);
  assert.deepEqual(data.pages.map(({ tabId }) => tabId), [9, 10, 11, 12]);
  const ids = (type) => data.entries.filter((item) => item.type === type).map((item) => item.page.tabId);
  assert.deepEqual(ids("local"), [9, 12]);
  assert.deepEqual(ids("cache"), [10, 12]);
  assert.deepEqual(ids("session"), [9, 10, 11, 12]);
});

test("cookie results are usable if the list of open tabs is unavailable", async (t) => {
  const { api, jar } = siteBrowser(t);
  api.tabs.query = async () => { throw new Error("unavailable"); };
  jar.push(cookie(), cookie({ storeId: WORK }));
  const { entries, unavailable } = await readSiteData(api, [WORK]);
  assert.deepEqual(entries.map((entry) => entry.storeId), [WORK]);
  assert.deepEqual(unavailable, [{ storeId: WORK, reason: "Open pages unavailable" }]);
});

test("leaving the manager stops additional reads before deletion confirmation", async (t) => {
  const { api, window, tabs, calls } = siteBrowser(t);
  window.sessionStorage.setItem("draft", "one");
  for (let id = 9; id < 20; id++) tabs.push({ ...tabs[0], id });
  const { entries } = await readSiteData(api, [DEFAULT]);
  const controller = new window.AbortController();
  const execute = api.scripting.executeScript;
  api.scripting.executeScript = (details) => {
    controller.abort();
    return execute(details);
  };
  await assert.rejects(prepareDeletion(api, entries, controller.signal), { name: "AbortError" });
  const reads = calls.filter((entry) => entry.operation === "read");
  assert.ok(reads.length > 0 && reads.length < tabs.length);
  assert.equal(window.sessionStorage.getItem("draft"), "one");
});

test("storage writes guard missing keys, changed values, reloads and container switches", async (t) => {
  const { api, window, tabs, calls } = siteBrowser(t);
  window.localStorage.setItem("view", "list");
  const { entries } = await readSiteData(api, [DEFAULT]);
  const [entry] = entries;
  const update = { ...entry, value: "grid" };
  assert.equal((await readStorageValues(api, entries)).get(entry), "list");
  assert.match(await saveEntry(api, update), /already exists/);
  assert.equal(await saveEntry(api, update, "list"), "");
  assert.match(await saveEntry(api, update, "list"), /changed/);
  assert.match(await saveEntry(api, { ...update, storeId: WORK }), /open page/);
  assert.equal(await saveEntry(api, { ...update, name: "", value: "" }), "");
  assert.equal(window.localStorage.getItem(""), "");
  window.localStorage.removeItem("view");
  assert.equal((await readStorageValues(api, entries)).get(entry), null);
  window.localStorage.setItem("view", "grid");
  entry.page.timeOrigin--;
  assert.match(await saveEntry(api, { ...entry, value: "no" }, "grid"), /Could not save/);
  assert.equal((await deleteEntries(api, [entry]))[0].status, "failed");
  const before = calls.length;
  tabs[0].cookieStoreId = WORK;
  assert.equal(await pageStorage(api, entry.page, "read"), null);
  tabs.length = 0;
  assert.equal(await pageStorage(api, entry.page, "read"), null);
  assert.equal(calls.length, before);
  assert.equal(window.localStorage.getItem("view"), "grid");
});

test("confirmation snapshots prevent deleting keys changed under the prompt", async (t) => {
  const { api, window, caches } = siteBrowser(t);
  window.localStorage.setItem("first", "1");
  window.localStorage.setItem("second", "2");
  window.sessionStorage.setItem("third", "3");
  caches.add("images");
  caches.add("other");
  const { entries } = await readSiteData(api, [DEFAULT]);
  const selection = await prepareDeletion(api, entries.filter(({ name }) => name !== "other"));
  window.localStorage.setItem("first", "new");
  window.localStorage.removeItem("second");
  window.sessionStorage.setItem("another", "4");
  const results = await deleteEntries(api, selection);
  assert.deepEqual(results.map((result) => result.status), ["changed", "missing", "deleted", "deleted"]);
  assert.equal(window.localStorage.getItem("first"), "new");
  assert.equal(window.sessionStorage.getItem("another"), "4");
  assert.deepEqual([...caches], ["other"]);
  const cache = entries.find((entry) => entry.name === "other");
  assert.equal((await readStorageValues(api, [cache])).size, 0);
  assert.deepEqual(await pageStorage(api, cache.page, "read", [cache]), ["failed"]);
  assert.deepEqual(await pageStorage(api, cache.page, "other", [entries[0]]), ["failed"]);
  assert.deepEqual([...caches], ["other"]);
});

test("inaccessible pages, missing permission and unavailable stores do not widen a deletion", async (t) => {
  const { api, window, containers, removals } = siteBrowser(t);
  window.localStorage.setItem("x", "1");
  window.caches.keys = async () => { throw new Error("denied"); };
  const { entries, unavailable } = await readSiteData(api, [DEFAULT]);
  assert.equal(unavailable[0].type, "cache");
  const choices = getContainerChoices(containers);
  await assertLiveStores(api, choices, [DEFAULT, WORK, WORK]);
  containers[0].name = "New name";
  await assert.rejects(assertLiveStores(api, choices, [WORK]), /changed/);
  containers.length = 0;
  await assert.rejects(assertLiveStores(api, choices, [WORK]), /changed/);
  api.cookies.getAll = api.scripting.executeScript = async () => { throw new Error("denied"); };
  const failed = await readSiteData(api, [DEFAULT]);
  assert.deepEqual(failed.unavailable.map(({ reason }) => reason), ["Cookies unavailable", "Page unavailable"]);
  assert.equal((await deleteEntries(api, await prepareDeletion(api, entries)))[0].status, "failed");
  assert.equal((await deleteEntries(api, [cookieEntry(cookie())]))[0].status, "failed");
  for (const targets of [[], [{ storeId: DEFAULT, hostnames: [] }], [{ storeId: "", hostnames: ["x"] }],
    [{ storeId: DEFAULT, hostnames: [""] }]]) {
    await assert.rejects(clearSites(api, targets, ["storage"], []), /domain/);
  }
  assert.deepEqual(removals, []);
  api.browsingData.remove = async () => { throw new Error("denied"); };
  const results = await clearSites(api, [{ storeId: DEFAULT, hostnames: ["example.test"] }],
    ["indexedDB", "cookie", "cache"], [], failed.unavailable);
  const summary = operationSummary(results, choices);
  assert.equal(summary.message, "3 failed");
  assert.match(summary.issues.join(" "), /IndexedDB/);
});

test("site cleanup uses only explicit hosts and stores and supplements session removal before Firefox 146", async (t) => {
  const { api, window, jar, removals } = siteBrowser(t);
  window.sessionStorage.setItem("page", "one");
  jar.push(cookie(), cookie({ storeId: WORK }), cookie({ domain: "other.test" }));
  const { entries } = await readSiteData(api, [DEFAULT, WORK]);
  const targets = [{ storeId: DEFAULT, hostnames: ["example.test"] }];
  await clearSites(api, targets, ["storage", "cookie", "indexedDB"], entries);
  const options = { cookieStoreId: DEFAULT, hostnames: ["example.test"] };
  assert.deepEqual(removals, [
    { options, types: { localStorage: true } },
    { options, types: { indexedDB: true } },
  ]);
  assert.equal(window.sessionStorage.length, 1);
  assert.deepEqual(jar.map((item) => item.domain), ["example.test", "other.test"]);
  api.runtime.getBrowserInfo = async () => ({ version: "142.0" });
  await clearSites(api, targets, ["storage"], entries);
  assert.equal(window.sessionStorage.length, 0);
  assert.equal(removals.length, 3);
});
