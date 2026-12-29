import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { actionButton, element } from "../options/dom.js";
import { createSiteData } from "../options/site-data.js";
import { cookie, DEFAULT, siteBrowser, WORK } from "./site-data-browser.js";

const html = readFileSync(new URL("../options/app.html", import.meta.url), "utf8");
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

function mount(t) {
  const fixture = siteBrowser(t, html);
  const { window } = fixture;
  const { document } = window;
  const q = (selector) => document.querySelector(selector);
  const all = (selector) => [...document.querySelectorAll(selector)];
  const click = (selector) => q(selector).click();
  const field = (label) => q('#site-editor [aria-label="' + label + '"]');
  const locks = [];
  Object.assign(window.HTMLDialogElement.prototype, {
    show() { this.open = true; },
    showModal() { this.open = true; this.modal = true; },
    close() { this.open = false; },
  });
  const media = {
    matches: false,
    addEventListener(_name, listener) { this.listener = listener; },
    removeEventListener() { this.listener = null; },
  };
  window.matchMedia = () => media;
  q(".header-action-cluster").append(element("button", "header-primary-action"));
  const manager = createSiteData(q("main"), {
    renderTag({ name, className, onRemove }) {
      const tag = element("span", className, name);
      if (onRemove) tag.append(actionButton("×", onRemove));
      return tag;
    },
    withContainerStateLock(task) {
      locks.push("write");
      return task();
    },
  });
  function input(control, value) {
    control.value = value;
    control.dispatchEvent(new window.Event("input", { bubbles: true }));
    control.dispatchEvent(new window.Event("change", { bubbles: true }));
  }
  function key(control, value) {
    control.dispatchEvent(new window.KeyboardEvent("keydown", { key: value, cancelable: true }));
  }
  function add(where, value) {
    const control = q(where + " input");
    control.focus();
    input(control, value);
    key(control, "Enter");
    control.blur();
  }
  return { ...fixture, manager, q, all, click, field, input, key, add, media, locks };
}

test("limited site access is visible and granting it reloads the same filters", async (t) => {
  const { api, manager, q, add, jar } = mount(t);
  let allowed = false;
  const requests = [];
  api.permissions.contains = async () => allowed;
  api.permissions.request = async (request) => {
    requests.push(request);
    return allowed;
  };
  await manager.refresh();
  add("#site-domains", "example.test");
  assert.equal(q("#site-access").hidden, false);
  assert.match(q("#site-empty").textContent, /Check site access/);
  assert.doesNotMatch(q("#site-empty").textContent, /Clear sites/);
  assert.deepEqual(requests, []);
  await q("#site-access button").onclick();
  assert.deepEqual(requests, [{ origins: ["*://*/*"] }]);
  assert.equal(q("#site-access").hidden, false);

  allowed = true;
  jar.push(cookie({ domain: "example.test" }), cookie({ domain: "elsewhere.test" }));
  await q("#site-access button").onclick();
  assert.equal(q("#site-access").hidden, true);
  assert.doesNotMatch(q("#site-empty").textContent, /Check site access/);
  assert.equal(q(".site-host").textContent, "example.test");
  assert.equal(q("tbody").rows.length, 1);
});

test("filters support keyboard navigation, pasted hosts, tag removal and reset", async (t) => {
  const { jar, window, manager, q, input, key, add, click, all } = mount(t);
  jar.push(cookie({ domain: "api.example.test" }), cookie({ name: "<title>", storeId: WORK }),
    cookie({ domain: "second.test" }), cookie({ domain: "notexample.test" }));
  window.localStorage.setItem("choice", "value");
  await manager.refresh();
  assert.equal(q("#site-clear").disabled, true);
  assert.equal(all("tbody tr").length, 5);
  add("#site-domains", "example.test");
  assert.equal(q("#site-domains .picker-token-tag").textContent, "example.test×");
  assert.equal(q(".picker-shell.is-open"), null);
  assert.equal(all("tbody tr").length, 3);
  click("#site-subdomains");
  assert.equal(all("tbody tr").length, 2);
  add("#site-stores", "work");
  assert.equal(q(".site-name").textContent, "<title>");
  assert.equal(q("tbody title"), null);
  const stores = q("#site-stores input");
  stores.focus();
  key(stores, "ArrowDown");
  key(stores, "ArrowUp");
  key(stores, "Escape");
  assert.equal(stores.getAttribute("aria-expanded"), "false");
  key(stores, "Backspace");
  assert.equal(all("tbody tr").length, 2);
  click("#site-domains .picker-token-tag button");
  const domains = q("#site-domains input");
  const paste = (text) => domains.onpaste({ preventDefault() {}, clipboardData: { getData: () => text } });
  paste("https://example.test\nother.test");
  assert.equal(q("#site-domains .picker-token-tag"), null);
  paste("example.test, second.test\nexample.test");
  assert.equal(all("#site-domains .picker-token-tag").length, 2);
  domains.blur();
  assert.equal(all("tbody tr").length, 3);
  click('[data-type="local"]');
  assert.equal(q(".site-name").textContent, "choice");
  assert.equal(q('[data-type="cookie"] span').textContent, "2");
  click('[data-type="cookie"]');
  assert.equal(all("tbody tr").length, 3);
  input(q("#site-search"), "titLE");
  assert.equal(all("tbody tr").length, 1);
  assert.equal(q("#site-clear").disabled, true);
  click("#site-reset");
  assert.equal(q("#site-search").value, "");
  assert.equal(q("#site-subdomains").checked, true);
  assert.equal(all("tbody tr").length, 5);
  assert.equal(q("#site-pages").hidden, true);
  assert.ok(manager.dispose());
  assert.equal(q(".site-data"), null);
});

test("value previews are plain text and truncation never reaches the viewer or editor", async (t) => {
  const { manager, q, all, window, jar, caches, click, field } = mount(t);
  const text = "<b>" + "x".repeat(75) + "🌿\nsecond line";
  jar.push(cookie({ name: "a", value: "c".repeat(81) }));
  window.localStorage.setItem("b", text);
  window.sessionStorage.setItem("c", "");
  caches.add("d");
  await manager.refresh();
  await settle();
  assert.deepEqual(all(".site-value").map((cell) => cell.textContent),
    ["c".repeat(79) + "…", "<b>" + "x".repeat(75) + "…", "(empty string)", "—"]);
  assert.equal(q(".site-value b"), null);
  assert.doesNotMatch(q("tbody").innerHTML, /second line/);
  all(".site-value")[1].click();
  await settle();
  assert.equal(q(".entry-value").textContent, text);
  click("#site-editor .primary");
  assert.equal(field("Value").value, text);
  click("#site-editor [type=submit]");
  await settle();
  assert.equal(window.localStorage.getItem("b"), text);
  all(".site-value")[3].click();
  assert.equal(q(".entry-value"), null);
  assert.equal(q("#site-editor .primary"), null);
});

test("only displayed keys are read in one bounded batch per page and stale results are discarded", async (t) => {
  const { manager, api, window, q, all, input, click } = mount(t);
  for (let i = 1; i <= 100; i++) window.localStorage.setItem("key" + i, "x".repeat(10000));
  window.sessionStorage.setItem("key101", "y".repeat(80));
  const first = Promise.withResolvers();
  const reads = [];
  const execute = api.scripting.executeScript;
  api.scripting.executeScript = async (request) => {
    const frames = await execute(request);
    if (request.args[2] === "read") {
      const values = frames[0].result;
      reads.push([values.length, values[0].value.length]);
      if (reads.length === 1) await first.promise;
    }
    return frames;
  };
  await manager.refresh();
  await settle();
  assert.equal(all("tbody tr").length, 100);
  input(q("#site-search"), "key");
  click("#site-next");
  await settle();
  assert.deepEqual(reads, [[100, 81], [1, 80]]);
  assert.equal(q(".site-value").textContent, "y".repeat(80));
  first.resolve();
  await settle();
  assert.equal(q(".site-value").textContent, "y".repeat(80));
});

test("global and shift selection span pages, survive sorting and drop hidden rows", async (t) => {
  const { jar, manager, q, all, click, window, input } = mount(t);
  for (let i = 1; i <= 105; i++) jar.push(cookie({ name: "key" + i }));
  await manager.refresh();
  assert.equal(q("#site-pages").hidden, false);
  assert.equal(all("tbody tr").length, 100);
  const first = q("tbody tr");
  input(q("#site-search"), "key");
  assert.equal(q("tbody tr"), first, "typing leaves unchanged rows in place");
  all("tbody input")[98].click();
  click("#site-next");
  all("tbody input")[1].dispatchEvent(new window.MouseEvent("click", { shiftKey: true, bubbles: true }));
  assert.match(q("#site-count").textContent, /4 selected of 105/);
  assert.ok(q("#site-all").indeterminate);
  click("#site-prev");
  click('[data-sort="name"]');
  click('[data-sort="name"]');
  assert.equal(q("[aria-sort]").getAttribute("aria-sort"), "descending");
  assert.equal(q(".site-name").textContent, "key105");
  assert.equal(all("tbody input:checked").length, 4);
  click("#site-all");
  assert.match(q("#site-count").textContent, /105 selected/);
  assert.ok(q("#site-clear").hidden);
  input(q("#site-search"), "key10");
  assert.match(q("#site-count").textContent, /7 selected of 7/);
  assert.equal(q(".site-name").textContent, "key105");
  assert.equal(all(".site-name").at(-1).textContent, "key10");
  input(q("#site-search"), "");
  assert.match(q("#site-count").textContent, /7 selected of 105/);
  click("#site-deselect");
  assert.ok(q("#site-delete").hidden);
  click("#site-all");
  click("#site-all");
  assert.equal(all("tbody input:checked").length, 0);
  const cells = all("tbody td:first-child");
  cells[0].click();
  cells[3].dispatchEvent(new window.MouseEvent("click", { bubbles: true, shiftKey: true }));
  assert.equal(all("tbody input:checked").length, 4);
});

test("refresh and individual edits keep the visible page until its last entry is deleted", async (t) => {
  const { api, jar, manager, q, click, field, input } = mount(t);
  for (let i = 1; i <= 101; i++) jar.push(cookie({ name: "key" + i }));
  await manager.refresh();
  click("#site-next");
  click("tbody input");
  const row = q(".site-name");
  api.permissions.contains = async () => false;
  const refreshing = manager.refresh();
  assert.equal(q(".site-name"), row);
  await refreshing;
  assert.equal(q("#site-access").hidden, false);
  assert.equal(q(".site-name").textContent, "key101");
  assert.equal(q("tbody input").checked, false);

  click(".site-name");
  click("#site-editor .primary");
  await settle();
  input(field("Value"), "updated");
  click("#site-editor [type=submit]");
  await settle();
  assert.equal(jar.find(({ name }) => name === "key101").value, "updated");
  assert.equal(q(".site-name").textContent, "key101");
  click("tbody input");
  click("#site-delete");
  await settle();
  click("#decision-actions .danger");
  await settle();
  assert.equal(q("#site-pages").hidden, true);
  assert.equal(q(".site-name").textContent, "key1");
});

test("page reads start alongside cookie queries and stop when leaving Site Data", async (t) => {
  const { api, manager, q, calls, tabs } = mount(t);
  for (let id = 9; id < 24; id++) tabs.push({ ...tabs[0], id });
  const cookies = Promise.withResolvers();
  const pages = Promise.withResolvers();
  api.cookies.getAll = () => cookies.promise;
  const execute = api.scripting.executeScript;
  api.scripting.executeScript = async (args) => {
    const result = await execute(args);
    await pages.promise;
    return result;
  };
  const pending = manager.refresh();
  await settle();
  assert.ok(calls.length > 0 && calls.length < tabs.length);
  const started = calls.length;
  assert.ok(manager.dispose());
  pages.resolve();
  cookies.resolve([cookie()]);
  await pending;
  assert.equal(calls.length, started);
  assert.equal(q(".site-data"), null);
});

test("a direct link reuses the initial containers and refresh gets fresh identities", async (t) => {
  const { api, manager, q } = mount(t);
  const initial = await api.contextualIdentities.query({});
  let queries = 0;
  api.contextualIdentities.query = async () => { queries++; return initial; };
  await manager.refresh("8", initial);
  assert.match(q("#site-stores").textContent, /Default/);
  assert.equal(queries, 0);
  await manager.refresh();
  assert.equal(queries, 1);
});

test("the popup target restricts the initial read, even after a failure", async (t) => {
  const { api, manager, q, jar, tabs, calls, click, all } = mount(t);
  const queries = [];
  const getAll = api.cookies.getAll;
  api.cookies.getAll = (query) => {
    queries.push(query);
    return getAll(query);
  };
  jar.push(cookie(), cookie({ storeId: WORK }), cookie({ domain: "other.test" }));
  tabs.push({ cookieStoreId: WORK, url: tabs[0].url, id: 9 });
  await manager.refresh("99");
  assert.equal(calls.length, 0);
  assert.match(q("#site-empty").textContent, /unavailable/);
  assert.equal(q("#site-search").disabled, true);
  await manager.refresh();
  assert.equal(calls.length, 0);
  await manager.refresh("8");
  assert.deepEqual(queries, [{ storeId: DEFAULT, domain: "example.test", firstPartyDomain: null, partitionKey: {} }]);
  assert.deepEqual(calls.map((item) => item.tabId), [8]);
  assert.match(q("#site-stores").textContent, /Default/);
  assert.match(q("#site-domains").textContent, /example.test/);
  assert.equal(all("tbody tr").length, 1);
  click("#site-reset");
  await settle();
  assert.equal(all("tbody tr").length, 3);
  assert.deepEqual(calls.map((item) => item.tabId), [8, 8, 9]);
});

test("expanding popup filters reads only requested stores and hosts, then narrows locally", async (t) => {
  const { api, window, manager, jar, tabs, calls, q, all, add, click } = mount(t);
  const stores = [];
  const getAll = api.cookies.getAll;
  api.cookies.getAll = (query) => {
    stores.push(query.storeId);
    return getAll(query);
  };
  jar.push(cookie(), cookie({ storeId: WORK }), cookie({ domain: "second.test" }));
  tabs.push({ ...tabs[0], id: 9, cookieStoreId: WORK }, { ...tabs[0], id: 10, url: "https://other.test/" });
  await manager.refresh("8");
  add("#site-domains", "api.example.test");
  await settle();
  assert.deepEqual(stores, [DEFAULT], "adding a known subdomain needs no refresh");
  click("#site-domains .picker-token-tag:last-of-type button");
  add("#site-domains", "second.test");
  await settle();
  assert.equal(window.document.activeElement, q("#site-domains input"));
  assert.deepEqual(stores, [DEFAULT, DEFAULT]);
  assert.deepEqual(calls.map((item) => item.tabId), [8, 8]);
  assert.equal(all("tbody tr").length, 2);
  add("#site-stores", "work");
  await settle();
  assert.equal(window.document.activeElement, q("#site-stores input"));
  assert.deepEqual(stores, [DEFAULT, DEFAULT, DEFAULT, WORK]);
  assert.deepEqual(calls.map((item) => item.tabId), [8, 8, 8, 9]);
  assert.equal(all("tbody tr").length, 3);
  click("#site-domains .picker-token-tag button");
  await settle();
  assert.equal(all("tbody tr").length, 1);
  assert.equal(stores.length, 4);
  click("#site-domains .picker-token-tag button");
  await settle();
  assert.ok(calls.some((item) => item.tabId === 10));
});

test("cookie details show the value immediately and edits preserve identity and reject stale saves", async (t) => {
  const { manager, q, window, jar, click, input, field, media, locks } = mount(t);
  jar.push(cookie({ domain: ".example.test", hostOnly: false, value: "private", path: "/app" }));
  await manager.refresh();
  click(".site-name");
  assert.equal(q(".entry-value").textContent, "private");
  assert.deepEqual([...q(".entry-actions").children].map((button) => button.textContent), ["Edit", "Delete"]);
  media.matches = true;
  media.listener();
  assert.ok(q("#site-editor").modal);
  click("#site-editor .primary");
  assert.equal(field("Value").value, "private");
  assert.equal(field("Name"), null);
  assert.equal(field("Domain"), null);
  assert.equal(field("Path"), null);
  input(field("Value"), "updated");
  input(field("SameSite"), "strict");
  window.confirm = () => false;
  assert.equal(manager.dispose(), false);
  click("#site-subdomains");
  assert.equal(q("#site-subdomains").checked, true);
  assert.equal(window.dispatchEvent(new window.Event("beforeunload", { cancelable: true })), false);
  click("#site-editor [type=submit]");
  await settle();
  assert.equal(q("#site-editor").open, false);
  assert.equal(jar[0].value, "updated");
  assert.equal(jar[0].sameSite, "strict");
  assert.equal(jar[0].domain, ".example.test");
  assert.equal(jar[0].path, "/app");
  assert.deepEqual(locks, ["write"]);
  click(".site-name");
  click("#site-editor .primary");
  await settle();
  jar[0].value = "changed";
  click("#site-editor [type=submit]");
  await settle();
  assert.match(q("#site-editor .inline-error").textContent, /changed/);
  assert.equal(jar[0].value, "changed");
  q("#site-editor").dispatchEvent(new window.Event("cancel"));
  assert.equal(q("#site-editor").open, false);
});

test("storage details and edits use the same value and never overwrite a later change", async (t) => {
  const { manager, q, window, click, field, input } = mount(t);
  window.sessionStorage.setItem("view", "cards");
  await manager.refresh();
  click(".site-name");
  await settle();
  assert.equal(q(".entry-value").textContent, "cards");
  window.sessionStorage.setItem("view", "list");
  click("#site-editor .primary");
  assert.equal(field("Value").value, "cards");
  input(field("Value"), "tiles");
  click("#site-editor [type=submit]");
  await settle();
  assert.match(q("#site-editor .inline-error").textContent, /changed/);
  assert.equal(window.sessionStorage.getItem("view"), "list");
});

test("a missing storage key cannot be mistaken for an empty value", async (t) => {
  const { manager, q, api, click, window } = mount(t);
  window.localStorage.setItem("view", "cards");
  const execute = api.scripting.executeScript;
  api.scripting.executeScript = (request) => {
    if (request.args[2] === "read") window.localStorage.removeItem("view");
    return execute(request);
  };
  await manager.refresh();
  await settle();
  assert.equal(q(".site-value").textContent, "Unavailable");
  click(".site-value");
  await settle();
  assert.match(q("#site-editor .inline-error").textContent, /unavailable/);
  assert.equal(q("#site-editor .primary"), null);
});

test("unavailable pages follow the active scope and data types", async (t) => {
  const { manager, q, tabs, add, click } = mount(t);
  tabs.push({ cookieStoreId: WORK, url: "https://example.test/", discarded: true, id: 9 });
  await manager.refresh();
  assert.match(q("#site-unavailable").textContent, /Work .* Tab 9 .* Unloaded tab/);
  click('[data-type="cookie"]');
  assert.ok(q("#site-unavailable").hidden);
  click('[data-type="session"]');
  assert.equal(q("#site-unavailable").hidden, false);
  add("#site-stores", "Default");
  assert.ok(q("#site-unavailable").hidden);
});

test("new entries require an explicit destination and keep storage values intact", async (t) => {
  const { manager, q, field, jar, input, add, window, click, all } = mount(t);
  await manager.refresh();
  manager.create();
  assert.equal(field("Container").value, "");
  input(field("Container"), WORK);
  input(field("Domain"), "example.test");
  input(field("Name"), "locale");
  input(field("Value"), "en");
  click("#site-editor [type=submit]");
  await settle();
  assert.equal(jar[0].storeId, WORK);
  assert.equal(jar[0].name, "locale");
  assert.equal(jar[0].value, "en");
  add("#site-stores", "Default");
  add("#site-domains", "example.test");
  manager.create();
  assert.equal(field("Container").value, DEFAULT);
  assert.equal(field("Domain").value, "example.test");
  all(".entry-flags input")[2].click();
  assert.ok(field("Expires (local time)").required);
  input(field("Type"), "local");
  assert.equal(q("#site-editor fieldset").disabled, true);
  assert.equal(field("Origin").selectedOptions[0].textContent, "https://example.test");
  input(field("Name"), "color");
  input(field("Value"), "blue");
  click("#site-editor [type=submit]");
  await settle();
  assert.equal(window.localStorage.getItem("color"), "blue");
  click(".site-name");
  await settle();
  assert.equal(q(".entry-value").textContent, "blue");
  click("#site-editor .primary");
  input(field("Value"), "red");
  click("#site-editor [type=submit]");
  await settle();
  assert.equal(window.localStorage.getItem("color"), "red");
  click('[data-type="session"]');
  manager.create();
  assert.equal(field("Type").value, "session");
  assert.match(field("Origin").selectedOptions[0].textContent, /Tab 8/);
  input(field("Name"), "a");
  click("#site-editor [type=submit]");
  await settle();
  assert.equal(window.sessionStorage.getItem("a"), "");
});

test("selected deletion waits for confirmation, skips changes and reports partial results", async (t) => {
  const { manager, q, jar, window, caches, click, locks, removals } = mount(t);
  window.localStorage.setItem("color", "blue");
  caches.add("styles");
  jar.push(cookie({ hostOnly: false, domain: ".example.test" }));
  await manager.refresh();
  click("#site-all");
  click("#site-delete");
  await settle();
  assert.match(q("#decision-title").textContent, /3 entries/);
  assert.match(q("#decision-copy").textContent, /shared with subdomains/);
  click("#decision-actions button");
  await settle();
  assert.deepEqual(locks, []);
  click("#site-delete");
  await settle();
  window.localStorage.setItem("color", "red");
  click("#decision-actions .danger");
  await settle();
  assert.equal(caches.size, 0);
  assert.equal(jar.length, 0);
  assert.equal(window.localStorage.getItem("color"), "red");
  assert.match(q("#site-feedback").textContent, /2 deleted .* 1 changed or missing/);
  assert.equal(q("#site-all").checked, false);
  assert.deepEqual(removals, []);
  click(".site-name");
  await settle();
  click("#site-editor .danger");
  await settle();
  assert.match(q("#decision-title").textContent, /this entry/);
  click("#decision-actions .danger");
  await settle();
  assert.equal(window.localStorage.length, 0);
});

test("creation never suggests another site when a domain has no accessible page", async (t) => {
  const { manager, q, field, add, click, tabs } = mount(t);
  tabs[0].title = "Catalog";
  await manager.refresh();
  add("#site-stores", "Default");
  add("#site-domains", "closed.test");
  click('[data-type="session"]');
  manager.create();
  assert.equal(field("Origin").value, "");
  assert.equal(field("Origin").options.length, 1);
  assert.match(field("Origin").textContent, /No matching/);
  assert.equal(q("#site-editor form").checkValidity(), false);
  click("#site-editor .status-close-button");
  click("#site-domains .picker-token-tag button");
  manager.create();
  assert.match(field("Origin").selectedOptions[0].textContent, /Tab 8 · Catalog/);
});

test("whole-site cleanup asks for optional access only on confirmation and never falls back", async (t) => {
  const { manager, q, all, jar, add, click, api, removals, locks } = mount(t);
  let requests = 0;
  let granted = false;
  api.permissions.request = async (request) => {
    requests++;
    assert.deepEqual(request, { permissions: ["browsingData"] });
    return granted;
  };
  jar.push(cookie({ storeId: WORK, domain: "sub.example.test" }), cookie());
  await manager.refresh();
  add("#site-stores", "work");
  add("#site-domains", "example.test, closed.test");
  click("#site-clear");
  assert.match(q("#decision-copy").textContent, /Work · closed.test, example.test, sub.example.test/);
  assert.doesNotMatch(q("#decision-copy").textContent, /Default/);
  assert.equal(q('[value="indexedDB"]').checked, false);
  assert.equal(requests, 0);
  click("#decision-actions .danger");
  assert.equal(requests, 1);
  await settle();
  assert.equal(jar.length, 2);
  assert.deepEqual(locks, []);
  assert.match(q("#site-feedback").textContent, /declined/);
  click('[data-type="cookie"]');
  click("#site-clear");
  assert.deepEqual(all(".site-clear-types :checked").map((node) => node.value), ["cookie"]);
  click("#decision-actions .danger");
  await settle();
  assert.equal(requests, 1);
  assert.equal(jar.length, 1);
  assert.equal(jar[0].storeId, DEFAULT);
  click('[data-type="cookie"]');
  click('[data-type="session"]');
  click("#site-clear");
  assert.ok(q("#decision-actions .danger").disabled);
  click('[value="indexedDB"]');
  granted = true;
  click("#decision-actions .danger");
  await settle();
  assert.equal(requests, 2);
  assert.deepEqual(removals, [{
    options: { cookieStoreId: WORK, hostnames: ["closed.test", "example.test"] },
    types: { indexedDB: true },
  }]);
});
