import { cookieEntry } from "../../domain/cookies.js";
import { siteTargets } from "../../domain/site-data.js";
import { withContainerStateLock } from "../../options/container-order.js";
import { getCookies } from "../../utils/cookies.js";
import { clearSites, deleteEntries, readSiteData, readStorageValues, saveEntry } from "../../utils/site-data.js";

async function onPage(tab, func, ...args) {
  const [frame] = await browser.scripting.executeScript({ target: { tabId: tab.id }, func, args });
  if (frame.error) throw frame.error;
  return frame.result;
}

export async function testSiteData({ test, page, equal, admin, user, createTab, extensionView, waitFor }) {
  const storeId = admin.cookieStoreId;
  const stores = [storeId, user.cookieStoreId];
  const scan = () => readSiteData(browser, stores);
  let first;
  let second;
  let other;

  await test("cookie writes target host-only, domain, path and partition separately", async () => {
    const base = {
      storeId, name: "color", value: "red", domain: "example.test", path: "/",
      hostOnly: true, httpOnly: true, sameSite: "lax", secure: true, session: true, firstPartyDomain: "",
    };
    const fixtures = [
      base,
      { ...base, hostOnly: false, domain: ".example.test" },
      { ...base, path: "/other", session: false, expirationDate: Math.floor(Date.now() / 1000) + 3600 },
      { ...base, partitionKey: { topLevelSite: "https://another.test", hasCrossSiteAncestor: true } },
    ];
    for (const cookie of fixtures) {
      equal(await saveEntry(browser, cookieEntry(cookie)), "",
        `create ${cookie.partitionKey ? "partitioned" : cookie.domain + cookie.path} cookie`);
    }
    const colors = async () => (await getCookies(browser, storeId)).filter((item) => item.name === "color");
    const cookies = await colors();
    equal(cookies.length, 4, "distinct color cookies");
    const domain = cookies.find((item) => !item.hostOnly);
    equal(await saveEntry(browser, cookieEntry({ ...domain, value: "blue" }), domain), "", "edit domain cookie");
    const after = await colors();
    equal(after.filter((item) => item.value === "red").length, 3, "other cookies unchanged");
    const results = await deleteEntries(browser, after.filter((item) => !item.hostOnly || item.partitionKey).map(cookieEntry));
    equal(results.every((result) => result.status === "deleted"), true, "selected cookies removed");
    const kept = await colors();
    equal(kept.length, 2, "two cookies left");
    equal(kept.every((item) => item.hostOnly && !item.partitionKey), true, "host-only unpartitioned cookies kept");
    const ipv6 = cookieEntry({ ...base, domain: "[::1]", name: "locale", sameSite: "unspecified" });
    equal(await saveEntry(browser, ipv6), "", "create IPv6 cookie");
    equal((await deleteEntries(browser, [ipv6]))[0].status, "deleted", "delete IPv6 cookie");
  });

  await test("local storage is shared while session storage belongs to a tab", async () => {
    first = (await page("storage-one", storeId)).tab;
    second = (await page("storage-two", storeId)).tab;
    other = (await page("storage-other", user.cookieStoreId)).tab;
    for (const [tab, text] of [[first, "one"], [second, "two"], [other, "other"]]) {
      await onPage(tab, (value) => {
        window.localStorage.setItem("theme", value);
        window.sessionStorage.setItem("tab", value);
      }, text);
    }
    const { entries } = await scan();
    equal(entries.filter((row) => row.type === "local").length, 2, "one local key per store");
    equal(entries.filter((row) => row.type === "session").length, 3, "three tab-specific keys");
    const local = entries.find((row) => row.type === "local" && row.storeId === storeId);
    const session = entries.find((row) => row.type === "session" && row.page.tabId === first.id);
    equal((await readStorageValues(browser, [local])).get(local), "two", "shared local value");
    equal(await saveEntry(browser, { ...local, value: "shared" }, "two"), "", "local edit");
    equal(await onPage(first, () => window.localStorage.getItem("theme")), "shared", "edit visible in sibling tab");
    equal(await saveEntry(browser, { ...session, name: "saved", value: "new" }), "", "create session key");
    equal((await deleteEntries(browser, [session]))[0].status, "deleted", "delete one session key");
    equal(await onPage(second, () => window.sessionStorage.getItem("tab")), "two", "sibling tab preserved");
    equal(await onPage(other, () => window.localStorage.getItem("theme")), "other", "other container preserved");
  });

  await test("site data is available while an open page is still loading", async () => {
    const tab = await createTab(new URL("/loading", other.url).href, user.cookieStoreId);
    await waitFor(async () => (await browser.tabs.get(tab.id)).title === "Storage ready", "storage ready");
    const { entries } = await scan();
    const entry = entries.find((row) => row.page?.tabId === tab.id && row.name === "early");
    equal((await readStorageValues(browser, [entry])).get(entry), "ready", "early session key");
    equal((await browser.tabs.get(tab.id)).status, "loading", "page still loading");
    await browser.tabs.remove(tab.id);
  });

  await test("named caches are removed only from the selected origin and container", async () => {
    for (const tab of [first, other]) {
      await onPage(tab, async () => {
        await window.caches.open("assets");
        await window.caches.open("offline");
      });
    }
    const { entries } = await scan();
    const caches = entries.filter((row) => row.type === "cache");
    equal(caches.length, 4, "caches deduplicated across tabs");
    const selected = caches.filter((row) => row.storeId === storeId && row.name === "assets");
    equal((await deleteEntries(browser, selected))[0].status, "deleted", "cache removed");
    equal(await onPage(second, () => window.caches.has("assets")), false, "removed in same origin");
    equal(await onPage(second, () => window.caches.has("offline")), true, "other cache preserved");
    equal(await onPage(other, () => window.caches.has("assets")), true, "other container preserved");
  });

  await test("whole-site removal scopes local and session storage and IndexedDB to one store", async () => {
    for (const tab of [first, other]) {
      await onPage(tab, () => new Promise((resolve, reject) => {
        const request = window.indexedDB.open("example", 1);
        request.onsuccess = () => {
          request.result.close();
          resolve();
        };
        request.onerror = () => reject(request.error);
      }));
    }
    const { entries, sites } = await scan();
    const targets = siteTargets({ stores: [storeId], domains: ["localhost"], subdomains: false }, stores, sites);
    const results = await clearSites(browser, targets, ["storage", "indexedDB"], entries);
    equal(results.some((item) => item.status === "failed"), false, "all requests completed");
    const hasDb = (tab) => onPage(tab, async () =>
      (await window.indexedDB.databases()).some((db) => db.name === "example"));
    equal(await hasDb(first), false, "database removed");
    equal(await hasDb(other), true, "other database preserved");
    equal(await onPage(first, () => window.localStorage.length), 0, "local storage cleared");
    equal(await onPage(second, () => window.sessionStorage.length), 0, "session storage cleared");
    equal(await onPage(other, () => window.localStorage.length), 1, "other local storage preserved");
    equal(await onPage(other, () => window.sessionStorage.length), 1, "other session storage preserved");
    equal(await onPage(first, () => window.caches.has("offline")), true, "cache kept");
  });

  async function openManager(tab) {
    const url = browser.runtime.getURL("options/app.html#site-data");
    const manager = await createTab(tab ? `${url}?focus=${tab.id}` : url);
    await browser.tabs.update(manager.id, { active: true });
    const view = await waitFor(() => {
      const candidate = extensionView(url);
      return candidate?.document.querySelector(".site-data[aria-busy=false] tbody tr") && candidate;
    }, "prefiltered Site Data");
    const get = (selector) => view.document.querySelector(selector);
    const set = (node, value) => {
      node.value = value;
      node.dispatchEvent(new view.Event("input", { bubbles: true }));
      node.dispatchEvent(new view.Event("change", { bubbles: true }));
    };
    const saved = (message) => waitFor(() => get("#site-feedback").textContent.includes(message), message);
    function pick(where, value) {
      const input = get(where + " input");
      input.focus();
      set(input, value);
      input.dispatchEvent(new view.KeyboardEvent("keydown", { key: "Enter" }));
    }
    return { get, set, saved, pick, close: () => browser.tabs.remove(manager.id) };
  }

  await test("expanding the popup filters keeps the picker ready for the next selection", async () => {
    // Another options page can be waiting for confirmation of a transfer.
    const { get, pick, close } = await withContainerStateLock(() => openManager(other));
    for (const [where, value] of [["#site-domains", "example.test"], ["#site-stores", admin.name]]) {
      pick(where, value);
      await waitFor(() => get(".site-data[aria-busy=false]"), "expanded filters");
      const input = get(where + " input");
      equal(input.ownerDocument.activeElement, input, "keyboard focus");
      equal(input.getAttribute("aria-expanded"), "true", "open picker");
      equal(get(where).querySelectorAll(".picker-token-tag").length, 2, "both filters retained");
    }
    await close();
  });

  await test("the options manager edits one tab and confirms a filtered selection", async () => {
    const { get, set, saved, close } = await openManager(other);
    const field = (name) => get(`#site-editor [aria-label="${name}"]`);
    equal(get("#site-stores .host-rule-tag-text").textContent, user.name, "selected container");
    equal(get("#site-domains .host-rule-tag-text").textContent, "localhost", "selected domain");
    equal(get("#status").textContent, "", "no missing card warning");
    get('[data-type="session"]').click();
    get(".header-primary-action").click();
    const origin = [...field("Origin").options].find((item) => item.textContent.startsWith(`Tab ${other.id} ·`));
    set(field("Origin"), origin.value);
    set(field("Name"), "ui-preference");
    const value = "cards ".repeat(20);
    set(field("Value"), value);
    get("#site-editor [type=submit]").click();
    await saved("Entry created");
    set(get("#site-search"), "ui-preference");
    await waitFor(() => get(".site-value")?.textContent === value.slice(0, 79) + "…", "truncated session value");
    get(".site-value").click();
    await waitFor(() => get(".entry-value")?.textContent === value, "full value visible on opening details");
    get("#site-editor .primary").click();
    await waitFor(() => field("Value"), "edit key");
    equal(field("Value").value, value, "full value in editor");
    set(field("Value"), "list");
    get("#site-editor [type=submit]").click();
    await saved("Changes saved");
    await waitFor(() => get(".site-value")?.textContent === "list", "updated value in table");
    const readKey = () => onPage(other, () => window.sessionStorage.getItem("ui-preference"));
    equal(await readKey(), "list", "saved value in selected tab");
    get("#site-all").click();
    get("#site-delete").click();
    await waitFor(() => get("#decision-dialog").open, "confirmation");
    equal(await readKey(), "list", "not deleted before confirmation");
    get("#decision-actions .danger").click();
    await saved("1 deleted");
    equal(await readKey(), null, "selected key removed");
    equal(await onPage(other, () => window.sessionStorage.getItem("tab")), "other", "unselected key kept");
    await close();
  });

  await test("an exact host purge leaves subdomains intact and a closed site can be cleared", async () => {
    const sub = (await page("subdomain", user.cookieStoreId, "shop.localhost")).tab;
    await onPage(sub, () => {
      window.localStorage.setItem("color", "blue");
      window.sessionStorage.setItem("color", "red");
    });
    const { entries, sites } = await scan();
    const exact = (domain) => siteTargets({
      stores: [user.cookieStoreId], domains: [domain], subdomains: false,
    }, stores, sites);
    await clearSites(browser, exact("localhost"), ["storage"], entries);
    equal(await onPage(sub, () => window.localStorage.getItem("color")), "blue", "subdomain local key kept");
    equal(await onPage(sub, () => window.sessionStorage.getItem("color")), "red", "subdomain session key kept");
    await browser.tabs.remove(sub.id);
    await clearSites(browser, exact("shop.localhost"), ["storage"], entries);
    const reopened = (await page("reopened-subdomain", user.cookieStoreId, "shop.localhost")).tab;
    equal(await onPage(reopened, () => window.localStorage.length), 0, "saved storage removed");
  });

  await test("reloading a tab invalidates pending writes even at the same origin", async () => {
    const tab = (await page("reload-key", user.cookieStoreId)).tab;
    await onPage(tab, () => window.sessionStorage.setItem("before", "keep"));
    const { entries } = await scan();
    const key = entries.find((entry) => entry.page?.tabId === tab.id && entry.name === "before");
    await browser.tabs.reload(tab.id);
    await waitFor(async () => {
      if ((await browser.tabs.get(tab.id)).status !== "complete") return false;
      return (await onPage(tab, () => window.performance.timeOrigin)) !== key.page.timeOrigin;
    }, "new document");
    equal(Boolean(await saveEntry(browser, { ...key, value: "after" }, "keep")), true, "stale edit rejected");
    equal((await deleteEntries(browser, [key]))[0].status, "failed", "stale deletion rejected");
    equal(await onPage(tab, () => window.sessionStorage.getItem("before")), "keep", "key preserved");
    await browser.tabs.remove(tab.id);
  });

  await test("select all across two containers, domains and three types preserves everything outside the filters", async () => {
    const hosts = ["localhost", "example.test", "other.test"];
    for (const id of [...stores, "firefox-default"]) {
      for (const host of hosts) {
        await browser.cookies.set({ url: `https://${host}/`, name: "view", value: "list", storeId: id });
      }
    }
    for (const tab of [first, other]) {
      await onPage(tab, () => {
        window.localStorage.setItem("locale", "en");
        window.sessionStorage.setItem("color", "blue");
      });
    }
    const { get, pick, saved, close } = await openManager();
    pick("#site-stores", admin.name);
    pick("#site-stores", user.name);
    pick("#site-domains", "localhost, example.test");
    for (const type of ["cookie", "local", "session"]) get(`[data-type="${type}"]`).click();
    equal(get("#site-count").textContent.endsWith("2 domains · 2 containers"), true, "filter scope");
    get("#site-all").click();
    get("#site-delete").click();
    await waitFor(() => get("#decision-dialog").open, "multi-site confirmation");
    await onPage(first, () => window.localStorage.setItem("locale", "fr"));
    get("#decision-actions .danger").click();
    await saved("1 changed or missing");
    equal(await onPage(first, () => window.localStorage.getItem("locale")), "fr", "changed key skipped");
    equal(await onPage(other, () => window.localStorage.length), 0, "matching local key deleted");
    for (const tab of [first, other]) {
      equal(await onPage(tab, () => window.sessionStorage.length), 0, "matching session deleted");
      equal(await onPage(tab, () => window.caches.has("offline")), true, "excluded cache preserved");
      const kept = (await getCookies(browser, tab.cookieStoreId)).filter((item) => hosts.includes(item.domain));
      equal(kept.length, 1, "only unselected test host kept");
      equal(kept[0].domain, "other.test", "unselected host name");
    }
    const remaining = await getCookies(browser, "firefox-default");
    equal(remaining.filter((item) => item.name === "view").length, 3, "Default kept");
    await close();
  });

  await test("refresh keeps the page and scroll position but drops stale selections", async () => {
    await onPage(other, () => {
      for (let i = 1; i <= 230; i++) window.localStorage.setItem("page-key-" + i, "value");
    });
    const { get, set, close } = await openManager(other);
    set(get("#site-search"), "page-key-");
    get("#site-next").click();
    get("tbody input").click();
    const scroll = get(".site-scroll");
    scroll.scrollTop = 320;
    equal(scroll.scrollTop, 320, "table scrolled");
    await get('[title="Refresh site data"]').onclick();
    equal(get(".site-name").textContent, "page-key-101", "second page");
    equal(scroll.scrollTop, 320, "unchanged scroll position");
    equal(get("#site-delete").hidden, true, "no previous selection");
    await close();
  });
}
