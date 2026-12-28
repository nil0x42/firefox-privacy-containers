import { CONFIG_KEY, createDefaultConfig } from "../../domain/config.js";
import { getConfigBundle, saveConfigBundle } from "../../options/config-client.js";
import { withContainerStateLock } from "../../options/container-order.js";
import * as ConfigTransfer from "../../options/config-transfer.js";
import { getOpenContainerSlotCommandName } from "../../domain/shortcuts.js";
import { cookieEntry } from "../../domain/cookies.js";
import { getCookies } from "../../utils/cookies.js";
import { deleteEntries } from "../../utils/site-data.js";
import { testSiteData } from "./site-data.js";

const settings = await fetch(browser.runtime.getURL("tests/firefox/settings.json")).then((reply) => reply.json());
const passed = [];
const tabs = new Set();
let current = "initialization";

function equal(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

async function waitFor(predicate, message) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const value = await predicate();
    if (value) return value;
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
  throw new Error(`Timed out: ${message}`);
}

async function test(name, task) {
  current = name;
  await task();
  passed.push(name);
}

async function save(change) {
  const bundle = await getConfigBundle();
  change(bundle.config);
  return saveConfigBundle(bundle.meta.revision, bundle.config);
}

async function createTab(url, cookieStoreId = "firefox-default") {
  const tab = await browser.tabs.create({ url, cookieStoreId, active: false });
  tabs.add(tab.id);
  return tab;
}

async function page(name, cookieStoreId, hostname = "localhost") {
  const target = new URL(settings.target);
  target.hostname = hostname;
  const url = `${target.origin}/page?case=${name}`;
  const tab = await createTab(url, cookieStoreId);
  const request = await waitFor(async () => {
    const latest = await browser.tabs.get(tab.id);
    if (latest.url !== url || latest.status !== "complete") return null;
    const [result] = await browser.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const node = document.getElementById("request");
        return node ? JSON.parse(node.textContent) : null;
      },
    });
    return result.result;
  }, `load ${name}`);
  return { tab: await browser.tabs.get(tab.id), request };
}

function extensionView(url) {
  return browser.extension.getViews().find((view) => view.location.href === url);
}

async function observations() {
  return fetch(`${settings.control}/requests`).then((reply) => reply.json());
}

try {
  const admin = await browser.contextualIdentities.create({ name: "Test admin", color: "blue", icon: "fingerprint" });
  const user = await browser.contextualIdentities.create({ name: "Test user", color: "orange", icon: "briefcase" });

  await test("configuration persists and rejects stale writes", async () => {
    const previous = await getConfigBundle();
    const config = createDefaultConfig();
    config.proxies = [{ id: "test-proxy", title: "Local test proxy", type: "http", host: "127.0.0.1", port: settings.proxyPort, doNotProxyLocal: false }];
    config.globalHeaders = [{ name: "X-Test-Global", value: "global" }, { name: "X-Test-Role", value: "global" }];
    config.containerSettings = {
      [admin.cookieStoreId]: { proxyId: "test-proxy", headers: [{ name: "X-Test-Role", value: "admin" }], pwnFoxColorEnabled: true },
      [user.cookieStoreId]: { headers: [{ name: "X-Test-Role", value: "user" }] },
    };
    const saved = await saveConfigBundle(previous.meta.revision, config);
    const stored = await browser.storage.local.get(CONFIG_KEY);
    equal(stored[CONFIG_KEY].meta.revision, saved.meta.revision, "persisted revision");
    equal(stored[CONFIG_KEY].config.proxies[0].port, settings.proxyPort, "persisted proxy");
    let rejected = false;
    try {
      await saveConfigBundle(previous.meta.revision, config);
    } catch (error) {
      equal(error.code, "CONFIG_CONFLICT", "stale save error");
      rejected = true;
    }
    equal(rejected, true, "stale write rejected");
  });

  await test("container cookies stay separate on real requests", async () => {
    for (const [container, value] of [[admin, "admin"], [user, "user"]]) {
      await browser.cookies.set({ url: settings.target, name: "session", value, storeId: container.cookieStoreId });
    }
    const first = await page("admin-session", admin.cookieStoreId);
    const second = await page("user-session", user.cookieStoreId);
    equal(first.request.headers.cookie, "session=admin", "admin cookies");
    equal(second.request.headers.cookie, "session=user", "user cookies");
    equal((await page("default-session")).request.headers.cookie, undefined, "default cookies");
  });

  await test("global and per-container headers reach the server", async () => {
    const { request } = await page("headers", admin.cookieStoreId);
    equal(request.headers["x-test-global"], "global", "global header");
    equal(request.headers["x-test-role"], "admin", "container override");
    equal(request.headers["x-pwnfox-color"], "blue", "PwnFox header");
    const direct = await page("default-headers");
    equal(direct.request.headers["x-test-role"], "global", "default header");
    equal(direct.request.headers["x-pwnfox-color"], undefined, "no PwnFox header outside admin");
  });

  await test("only the assigned container uses the HTTP proxy", async () => {
    equal((await page("proxied", admin.cookieStoreId)).request.route, "http", "assigned route");
    equal((await page("direct", user.cookieStoreId)).request.route, "direct", "unassigned route");
  });

  await test("localhost bypass takes effect immediately", async () => {
    await save((config) => { config.proxies[0].doNotProxyLocal = true; });
    const context = () => browser.runtime.sendMessage({
      type: "tab:context", url: settings.target, cookieStoreId: admin.cookieStoreId,
    });
    const direct = await context();
    equal(direct.container.name, admin.name, "popup container");
    equal(direct.route.kind, "direct", "popup shows bypass");
    equal(direct.route.reason, "local-host", "popup bypass reason");
    equal(direct.headers.find(({ name }) => name === "X-Test-Role").value, "admin", "popup headers");
    equal((await page("bypassed", admin.cookieStoreId)).request.route, "direct", "localhost bypass");
    await save((config) => { config.proxies[0].doNotProxyLocal = false; });
    equal((await context()).route.kind, "proxy", "popup shows restored proxy");
    equal((await page("bypass-disabled", admin.cookieStoreId)).request.route, "http", "restored proxy");
  });

  await test("unavailable proxy never falls back to direct", async () => {
    await save((config) => { config.proxies[0].port = 1; });
    const url = `${settings.target}/page?case=proxy-down`;
    let failure;
    const listener = (details) => { if (details.url === url) failure = details.error; };
    browser.webRequest.onErrorOccurred.addListener(listener, { urls: ["<all_urls>"] });
    try {
      await createTab(url, admin.cookieStoreId);
      await waitFor(() => failure, "proxy failure event");
      equal((await observations()).some((request) => request.url.includes("case=proxy-down")), false, "no direct leak");
    } finally {
      browser.webRequest.onErrorOccurred.removeListener(listener);
      await save((config) => { config.proxies[0].port = settings.proxyPort; });
    }
  });

  let blocked;
  let blockedUrl;
  await test("Host Rules block navigation before reaching the server", async () => {
    await save((config) => {
      config.hostRules = [{ id: "test-rule", name: "Test target", enabled: true, mode: "blacklist", patterns: ["localhost"], exceptions: [admin.cookieStoreId, user.cookieStoreId] }];
    });
    blockedUrl = `${settings.target}/page?case=host-blocked`;
    blocked = await createTab(blockedUrl);
    const view = await waitFor(async () => {
      const tab = await browser.tabs.get(blocked.id);
      if (!tab.url?.startsWith(browser.runtime.getURL("blocked/blocked.html"))) return null;
      const candidate = extensionView(tab.url);
      return candidate?.document.querySelectorAll(".blocked-action-button").length === 2 && candidate;
    }, "blocked page and container choices");
    equal(view.document.getElementById("blocked-url").value, blockedUrl, "original URL on blocked page");
    equal((await observations()).some((request) => request.url.includes("case=host-blocked")), false, "blocked request did not reach server");
  });

  await test("blocked links reopen in an allowed container", async () => {
    const tab = await browser.tabs.get(blocked.id);
    const view = extensionView(tab.url);
    const link = [...view.document.querySelectorAll(".blocked-action-button")].find((node) => node.textContent.includes("Test user"));
    equal(Boolean(link), true, "allowed user link");
    link.click();
    const reopened = await waitFor(async () => (await browser.tabs.query({})).find((entry) => entry.url === blockedUrl && entry.cookieStoreId === user.cookieStoreId && entry.status === "complete"), "reopened tab");
    tabs.add(reopened.id);
    await waitFor(async () => (await observations()).some((request) => request.url.includes("case=host-blocked") && request.headers["x-test-role"] === "user"), "reopened request");
    equal((await browser.tabs.query({})).some((entry) => entry.id === blocked.id), false, "original blocked tab removed");
  });

  await test("cookie cleanup preserves other containers", async () => {
    const { tab } = await page("clear-cookies", admin.cookieStoreId);
    const cookies = await getCookies(browser, tab.cookieStoreId, { url: tab.url });
    const results = await deleteEntries(browser, cookies.map(cookieEntry));
    equal(results.length, 1, "admin cookie matched");
    equal(results[0].status, "deleted", "admin cookie removed");
    equal((await page("cleared", admin.cookieStoreId)).request.headers.cookie, undefined, "admin session cleared");
    equal((await page("preserved", user.cookieStoreId)).request.headers.cookie, "session=user", "user session preserved");
  });

  await testSiteData({ test, page, equal, admin, user, createTab, extensionView, waitFor });

  await test("options page renders saved settings and navigates sections", async () => {
    const url = browser.runtime.getURL("options/app.html");
    const tab = await createTab(url);
    await browser.tabs.update(tab.id, { active: true });
    const view = await waitFor(() => {
      const candidate = extensionView(url);
      return candidate?.document.getElementById(`containers:${admin.cookieStoreId}`) && !candidate.document.hidden && candidate;
    }, "options container cards");
    equal([...view.document.querySelectorAll(".card-title-input")].some((input) => input.value === "Test admin"), true, "live container name");
    const card = () => view.document.getElementById(`containers:${admin.cookieStoreId}`);
    const query = (selector) => card().querySelector(selector);
    equal(view.document.querySelector(".container-proxy-option"), null, "proxy menus start empty");
    equal(view.document.querySelector(".container-identity-popover"), null, "appearance menus start empty");
    query(".container-proxy-trigger").click();
    equal(query('.container-proxy-option[aria-selected="true"] .container-proxy-entry-title').textContent,
      "Local test proxy", "active proxy");
    query(".picker-search-input").dispatchEvent(new view.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    equal(query(".container-proxy-option"), null, "closed menu released");
    query(".identity-trigger").click();
    const color = query(".container-identity-color-option:not(.selected)");
    const expectedColor = color.title.toLowerCase();
    color.click();
    await waitFor(async () => (await browser.contextualIdentities.get(admin.cookieStoreId)).color === expectedColor,
      "container color saved");
    equal(query(".container-identity-color-option.selected") === color, true,
      "appearance menu keeps the selected button in place after save");
    query(".identity-trigger").click();
    equal(query(".container-identity-popover"), null, "appearance menu released");
    card().style.minHeight = "200vh";
    view.scrollTo(0, 480);
    equal(view.scrollY > 0, true, "scrolled container list");
    for (const [title, section, selector] of [["Proxies", "proxies", ".proxy-card"], ["Host Rules", "host-rules", ".host-rule-card"]]) {
      const button = [...view.document.querySelectorAll(".tab-button")].find((node) => node.textContent.includes(title));
      equal(Boolean(button), true, `${title} tab`);
      button.focus({ preventScroll: true });
      await button.onclick();
      await waitFor(() => view.document.querySelector(".tab-layout")?.dataset.activeTab === section && view.document.querySelector(selector), `${title} saved settings`);
      equal(view.document.activeElement, button, "active tab keyboard focus");
      equal(view.scrollY, 0, "new section starts at the top");
    }
    const link = view.document.querySelector(".host-rule-tag-link");
    equal(link.href, `${url}#containers?focus=${admin.cookieStoreId}`, "container link target");
    link.click();
    await waitFor(() => card()?.classList.contains("is-navigation-target"), "linked container highlighted");
    equal(view.location.href, link.href, "link stays in the same options tab");
    await browser.tabs.remove(tab.id);
  });

  await test("shortcut labels and help stay visible in a narrow options viewport", async () => {
    const frame = document.createElement("iframe");
    frame.width = "320";
    frame.height = "900";
    frame.src = browser.runtime.getURL("options/app.html#containers");
    document.body.append(frame);
    const doc = await waitFor(() => {
      const current = frame.contentDocument;
      return current?.querySelector(".container-card") && current;
    }, "narrow container settings");
    const labels = doc.querySelectorAll(".shortcut-entry-label");
    equal(labels.length > 0, true, "shortcut labels");
    for (const label of labels) {
      const help = label.querySelector(".help-button").getBoundingClientRect();
      equal(label.scrollWidth <= label.clientWidth + 1, true, label.textContent);
      equal(help.width > 0 && help.right <= label.getBoundingClientRect().right + 1, true, "help button fits");
    }
    const header = doc.querySelector(".sticky-header-surface").getBoundingClientRect();
    equal(doc.querySelector(".header-primary-action").getBoundingClientRect().right <= header.right, true, "primary action fits");
    frame.remove();
  });

  await test("new cards select their title and keep their identity after a move", async () => {
    const url = browser.runtime.getURL("options/app.html#proxies");
    const tab = await createTab(url);
    await browser.tabs.update(tab.id, { active: true });
    const doc = await waitFor(() => {
      const current = extensionView(url)?.document;
      return current?.querySelector(".proxy-card") && !current.hidden && current;
    }, "visible proxy list");
    const cards = () => [...doc.querySelectorAll(".proxy-card")];
    const count = cards().length;
    await doc.querySelector(".header-primary-action").onclick();
    equal(cards().length, count + 1, "new proxy");
    const added = cards().at(-1);
    const title = added.querySelector(".card-title-input");
    equal(doc.activeElement, title, "title focus");
    equal(title.selectionStart, 0, "selection start");
    equal(title.selectionEnd, title.value.length, "selection end");
    await added.querySelector('[title="Move up"]').onclick();
    equal(cards().at(-2), added, "moved card kept in place");
    equal(doc.activeElement, title, "title keeps focus");
    const saved = await getConfigBundle();
    equal(saved.config.proxies.at(-2).title, title.value, "saved order");
  });

  await test("moving a container keeps its pending edits and Firefox shortcut", async () => {
    const containers = await browser.contextualIdentities.query({});
    const index = containers.findIndex(({ cookieStoreId }) => cookieStoreId === admin.cookieStoreId);
    const before = getOpenContainerSlotCommandName(index + 1);
    const after = getOpenContainerSlotCommandName(index + 2);
    const shortcut = async (command) =>
      (await browser.commands.getAll()).find(({ name }) => name === command)?.shortcut || "";
    const url = browser.runtime.getURL(`options/app.html#containers?focus=${admin.cookieStoreId}`);
    const tab = await createTab(url);
    await browser.tabs.update(tab.id, { active: true });
    const card = await waitFor(() => extensionView(url)?.document.getElementById(
      `containers:${admin.cookieStoreId}`,
    ), "container controls");
    const doc = card.ownerDocument;
    const status = doc.getElementById("status");
    const capture = card.querySelector(".shortcut-capture");
    await capture.onkeydown(new doc.defaultView.KeyboardEvent("keydown", {
      key: "F8", ctrlKey: true, altKey: true,
    }));
    equal(status.className, "ok", status.textContent);
    const original = await shortcut(before);
    equal(Boolean(original), true, "shortcut assigned");
    equal(capture.value, original, "displayed shortcut");
    const headers = card.querySelector("textarea");
    headers.value = "X-Move: saved";
    headers.dispatchEvent(new doc.defaultView.Event("input"));
    await card.querySelector('[title="Move down"]').onclick();
    equal(status.className, "ok", status.textContent);
    const saved = await getConfigBundle();
    equal(saved.config.containerSettings[admin.cookieStoreId].headers[0]?.name, "X-Move", "pending header");
    const live = await browser.contextualIdentities.query({});
    equal(live[index + 1].cookieStoreId, admin.cookieStoreId, "new position");
    equal(await shortcut(after), original, "shortcut follows the container");
    equal(await shortcut(before), "", "previous slot cleared");
    const moved = doc.getElementById(`containers:${admin.cookieStoreId}`);
    await moved.querySelector(".shortcut-clear-button").onclick();
    equal(await shortcut(after), "", "shortcut cleared from its new slot");
  });

  await test("new containers and duplicate warnings use pending names", async () => {
    const url = browser.runtime.getURL(`options/app.html#containers?focus=${user.cookieStoreId}`);
    const tab = await createTab(url);
    await browser.tabs.update(tab.id, { active: true });
    const doc = await waitFor(() => {
      const current = extensionView(url)?.document;
      return current?.querySelector(".container-card") && !current.hidden && current;
    }, "visible containers");
    const count = doc.querySelectorAll(".container-card").length;
    const pending = `Container ${count}`;
    function rename(storeId, name) {
      const card = doc.getElementById(`containers:${storeId}`);
      const input = card.querySelector(".card-title-input");
      input.value = name;
      input.dispatchEvent(new doc.defaultView.Event("input"));
      return card;
    }
    rename(admin.cookieStoreId, pending);
    const duplicate = rename(user.cookieStoreId, ` ${pending.toUpperCase()} `);
    equal(duplicate.querySelector(".inline-error:not([hidden])")?.textContent,
      `Container name already used by "${pending}".`, "visible name in warning");
    await doc.querySelector(".header-primary-action").onclick();
    equal(doc.activeElement.value, `Container ${count + 1}`, "new name skips the pending edit");
    equal((await browser.contextualIdentities.get(admin.cookieStoreId)).name, pending, "rename saved");
    equal((await browser.contextualIdentities.get(user.cookieStoreId)).name, user.name, "duplicate rejected");
  });

  await test("imports replace foreign containers and update same-profile containers in place", async () => {
    const url = browser.runtime.getURL("options/app.html#containers");
    const tab = await createTab(url);
    await browser.tabs.update(tab.id, { active: true });
    const view = await waitFor(() => {
      const candidate = extensionView(url);
      return candidate?.document.getElementById(`containers:${admin.cookieStoreId}`) && candidate;
    }, "import controls");
    const config = createDefaultConfig();
    config.containerSettings = { source: { pwnFoxColorEnabled: true } };
    const data = ConfigTransfer.createExportDocument(config, [
      { cookieStoreId: "source", name: "Imported", color: "red", icon: "briefcase" },
    ]);
    function importFile(documentValue) {
      const input = view.document.getElementById("config-import-input");
      const files = new view.DataTransfer();
      files.items.add(new view.File([JSON.stringify(documentValue)], "import.json"));
      input.files = files.files;
      input.dispatchEvent(new view.Event("change"));
    }
    const status = view.document.getElementById("status");
    const replace = async (beforeClick) => {
      importFile(data);
      const button = await waitFor(() => view.document.querySelector("#decision-dialog[open] .danger"),
        "replacement confirmation");
      await beforeClick?.();
      button.click();
      await waitFor(() => !view.document.getElementById("app").inert, "import finished");
    };
    const before = await getConfigBundle();
    await replace(() => withContainerStateLock(() =>
      browser.contextualIdentities.update(user.cookieStoreId, { name: "Changed during confirmation" })));
    equal(status.className, "error", status.textContent);
    equal((await getConfigBundle()).meta.revision, before.meta.revision, "stale import stopped");
    equal((await browser.contextualIdentities.get(user.cookieStoreId)).name,
      "Changed during confirmation", "concurrent edit kept");

    await replace();
    equal(status.className, "ok", status.textContent);
    const live = await browser.contextualIdentities.query({});
    equal(live.length, 1, "old containers removed");
    equal(live[0].name, "Imported", "new container kept");
    const saved = await getConfigBundle();
    equal(saved.config.containerSettings[live[0].cookieStoreId]?.pwnFoxColorEnabled, true, "remapped setting");
    const stored = await browser.storage.local.get([ConfigTransfer.TRANSACTION_KEY, ConfigTransfer.INSTANCE_KEY]);
    equal(stored[ConfigTransfer.TRANSACTION_KEY], undefined, "finished transaction cleared");

    importFile(ConfigTransfer.createExportDocument(saved.config, [
      { ...live[0], name: "Renamed" },
    ], [], undefined, { sourceInstanceId: stored[ConfigTransfer.INSTANCE_KEY] }));
    await waitFor(() => !view.document.getElementById("app").inert, "same-profile import");
    equal(status.className, "ok", status.textContent);
    const renamed = await browser.contextualIdentities.get(live[0].cookieStoreId);
    equal(renamed.name, "Renamed", "same container updated");
    const updated = await getConfigBundle();
    equal(updated.config.containerSettings[renamed.cookieStoreId]?.pwnFoxColorEnabled, true, "mapping kept");
    equal(updated.meta.writer, "background", "ordinary saves retain the default writer");
  });

  const info = await browser.runtime.getBrowserInfo();
  await fetch(`${settings.control}/result`, { method: "POST", body: JSON.stringify({ passed, firefox: info.version }) });
} catch (error) {
  await fetch(`${settings.control}/result`, { method: "POST", body: JSON.stringify({ passed, error: `${current}: ${error.message}\n${error.stack}` }) });
} finally {
  await Promise.allSettled([...tabs].map((id) => browser.tabs.remove(id)));
}
