import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createConfigBundle } from "../domain/config.js";
import { clone } from "../domain/values.js";
import { JSDOM } from "jsdom";
import * as ConfigTransfer from "../options/config-transfer.js";
import { main } from "../options/app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const optionsHtml = fs.readFileSync(
  path.join(__dirname, "..", "options", "app.html"),
  "utf8",
);

test("initializes the options page from Firefox-owned state", async () => {
  const dom = new JSDOM(optionsHtml, {
    pretendToBeVisual: true,
    url: "moz-extension://test/options/app.html#containers?focus=firefox-container-1",
  });
  const documentValue = dom.window.document;
  const scannedStores = [];
  let platformReads = 0;
  let identityReads = 0;
  const changed = Promise.withResolvers();
  const storageValues = {
    optionsUi: { activeTab: "containers" },
  };
  let bundle = createConfigBundle({
    proxies: [{
      id: "proxy-1",
      title: "Burp",
      type: "http",
      host: "127.0.0.1",
      port: 8080,
    }],
    containerSettings: {
      "firefox-container-1": { proxyId: "proxy-1" },
      "firefox-default": { proxyId: "missing" },
    },
    hostRules: [{
      id: "host-rule-1",
      name: "Example sites",
      enabled: true,
      mode: "blacklist",
      patterns: ["example.com"],
      exceptions: ["firefox-container-1"],
    }],
  }, {
    revision: 4,
    writer: "background",
  });
  const containers = [{
    color: "blue",
    cookieStoreId: "firefox-container-1",
    icon: "briefcase",
    iconUrl: "resource://usercontext-content/briefcase.svg",
    name: "Work",
  }];

  Object.defineProperty(dom.window.navigator, "locks", {
    configurable: true,
    value: {
      request: async (_name, task) => task(),
    },
  });
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    font: "",
    measureText: (value) => ({ width: String(value).length * 8 }),
  });
  dom.window.scrollTo = () => undefined;

  const previousNavigator = Object.getOwnPropertyDescriptor(
    globalThis,
    "navigator",
  );
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: dom.window.navigator,
  });
  globalThis.window = dom.window;
  globalThis.document = documentValue;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.HTMLButtonElement = dom.window.HTMLButtonElement;
  globalThis.HTMLInputElement = dom.window.HTMLInputElement;
  globalThis.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  globalThis.Node = dom.window.Node;
  globalThis.browser = {
    permissions: { contains: async () => true },
    tabs: { query: async () => [] },
    cookies: {
      async getAll({ storeId }) {
        scannedStores.push(storeId);
        return [];
      },
    },
    commands: {
      async getAll() {
        return [];
      },
      onChanged: { addListener() {} },
      async update() {},
    },
    contextualIdentities: {
      async getSupportedColors() {
        return [{ color: "blue", colorCode: "#218bff" }, { color: "red", colorCode: "#d1242f" }];
      },
      async getSupportedIcons() {
        return [{ icon: "briefcase", iconUrl: containers[0].iconUrl }];
      },
      async query() {
        identityReads++;
        return containers.map((item) => ({ ...item }));
      },
      async update(id, draft) {
        const current = containers.find((item) => item.cookieStoreId === id);
        Object.assign(current, draft);
        changed.resolve();
        return { ...current };
      },
    },
    runtime: {
      getURL(pathname) {
        return `moz-extension://test/${pathname}`;
      },
      async getPlatformInfo() {
        platformReads++;
        return { os: "linux" };
      },
      async sendMessage(message) {
        if (message.type === "config:save") {
          bundle = createConfigBundle(message.config, {
            revision: bundle.meta.revision + 1,
            writer: "options",
          });
        } else if (message.type !== "config:get") {
          throw new Error(`Unexpected message: ${message.type}`);
        }
        return { ok: true, bundle: clone(bundle) };
      },
    },
    storage: {
      local: {
        async get(keys) {
          const requested = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(
            requested
              .filter((key) => Object.hasOwn(storageValues, key))
              .map((key) => [key, storageValues[key]]),
          );
        },
        async remove(key) {
          delete storageValues[key];
        },
        async set(values) {
          Object.assign(storageValues, values);
        },
      },
      onChanged: { addListener() {} },
    },
  };

  try {
    await main();
    assert.equal(platformReads, 0);
    assert.equal(storageValues[ConfigTransfer.INSTANCE_KEY], undefined);

    const primaryLabel = () => documentValue.querySelector(".header-primary-action-label").textContent;
    assert.equal(primaryLabel(), "Create new container");
    assert.strictEqual(documentValue.querySelectorAll(".tab-button").length, 4);
    assert.strictEqual(
      documentValue.querySelectorAll(".container-card").length,
      2,
    );
    assert.match(documentValue.getElementById("app").textContent, /Default container/);
    assert.strictEqual(
      [...documentValue.querySelectorAll(".card-title-input")]
        .some((input) => input.value === "Work"),
      true,
    );
    assert.strictEqual(
      documentValue.querySelectorAll("#config-transfer-actions button").length,
      2,
    );
    assert.strictEqual(
      documentValue
        .getElementById("containers:firefox-container-1")
        .classList.contains("is-navigation-target"),
      true,
    );

    const getTabButton = (title) => [...documentValue.querySelectorAll(".tab-button")]
      .find((button) => button.textContent.includes(title));
    const defaultCard = documentValue.getElementById("containers:firefox-default");
    assert.match(defaultCard.textContent, /Proxy blocked/);
    defaultCard.querySelector(".container-proxy-trigger").click();
    defaultCard.querySelector(".container-proxy-option.is-direct").click();
    assert.doesNotMatch(defaultCard.textContent, /Proxy blocked|still references a proxy/);
    await setImmediate();
    const nameInput = documentValue.querySelector(".container-card .card-title-input:not(:disabled)");
    nameInput.value = "Work team";
    nameInput.oninput();
    documentValue.querySelector(".identity-trigger").click();
    const color = documentValue.querySelector(".container-identity-color-option:not(.selected)");
    color.click();
    const editing = documentValue.querySelector(".container-card textarea");
    editing.value = "X-Unfinished";
    editing.focus();
    await changed.promise;
    await setImmediate();
    assert.equal(identityReads, 1);
    assert.equal(containers[0].color, "red");
    assert.equal(containers[0].name, "Work team");
    assert.equal(documentValue.activeElement, editing);
    assert.equal(editing.value, "X-Unfinished");
    assert.ok(color.isConnected);
    assert.ok(color.classList.contains("selected"));

    assert.deepEqual(scannedStores, []);
    const siteTab = getTabButton("Site Data");
    const navigationScrolls = [];
    dom.window.scrollTo = (position) => navigationScrolls.push(position);
    dom.window.scrollY = 1200;
    siteTab.focus();
    await siteTab.onclick();
    assert.deepEqual(navigationScrolls, [{ top: 0, behavior: "instant" }]);
    dom.window.scrollY = 0;
    assert.equal(documentValue.activeElement, siteTab);
    assert.equal(siteTab.getAttribute("aria-current"), "page");
    assert.deepEqual(scannedStores, ["firefox-default", "firefox-container-1"]);
    assert.deepEqual(storageValues.optionsUi, { activeTab: "containers" });
    assert.equal(documentValue.querySelector("#site-empty").hidden, false);
    assert.equal(primaryLabel(), "New entry");
    const tools = documentValue.querySelector("#config-transfer-actions");
    assert.equal(tools.children.length, 1);
    assert.equal(tools.firstChild.title, "Refresh site data");
    await tools.firstChild.onclick();
    assert.equal(scannedStores.length, 4);
    getTabButton("Proxies").click();
    await new Promise((resolve) => {
      globalThis.setTimeout(resolve, 30);
    });
    assert.strictEqual(
      documentValue.querySelector(".tab-layout").dataset.activeTab,
      "proxies",
      documentValue.getElementById("status").textContent,
    );

    assert.equal(primaryLabel(), "Create new proxy");
    const proxyContainerLink = documentValue.querySelector(
      ".proxy-card .host-rule-tag-link",
    );
    assert.equal(tools.children.length, 2);
    assert.equal(documentValue.querySelector(".site-data"), null);
    assert.ok(proxyContainerLink, documentValue.querySelector(".proxy-card").textContent);
    assert.match(proxyContainerLink.textContent, /Work team/);
    assert.strictEqual(
      proxyContainerLink.href,
      "moz-extension://test/options/app.html#containers?focus=firefox-container-1",
    );
    let download;
    documentValue.addEventListener("click", (event) => {
      if (!event.target.download) return;
      event.preventDefault();
      download = event.target.download;
    });
    await tools.querySelector('[title="Export configuration"]').onclick();
    assert.equal(platformReads, 1);
    assert.ok(storageValues[ConfigTransfer.INSTANCE_KEY]);
    assert.match(download, /privacy-containers-config-.*\.json/);
    assert.equal(documentValue.querySelector(".tab-layout").dataset.activeTab, "proxies");
    const proxyCard = documentValue.querySelector(".proxy-card");
    await getTabButton("Proxies").onclick();
    assert.ok(proxyCard.isConnected);
    const togglePassword = proxyCard.querySelector(".password-toggle-button");
    const password = proxyCard.querySelector(".password-input-wrap input");
    togglePassword.click();
    assert.equal(password.type, "text");
    const typeSelect = proxyCard.querySelector("select");
    typeSelect.value = "socks";
    typeSelect.dispatchEvent(new dom.window.Event("change"));
    assert.equal(password.type, "password");
    assert.ok(password.disabled && togglePassword.disabled);
    const proxyToggles = [...proxyCard.querySelectorAll('input[type="checkbox"]')];
    proxyToggles.slice(0, 4).forEach((toggle) => {
      toggle.checked = !toggle.checked;
      toggle.dispatchEvent(new dom.window.Event("change"));
    });
    typeSelect.value = "http";
    typeSelect.dispatchEvent(new dom.window.Event("change"));
    proxyToggles[0].checked = true;
    proxyToggles[0].dispatchEvent(new dom.window.Event("change"));
    const proxyHostInput = proxyCard.querySelector('input[placeholder="127.0.0.1"]');
    proxyHostInput.value = "";
    proxyHostInput.dispatchEvent(new dom.window.Event("input"));
    assert.match(getTabButton("Proxies").textContent, /0 active.*1 draft/);
    assert.equal(proxyCard.querySelector(".draft-status-badge").hidden, false);
    assert.match(proxyCard.querySelector(".status-note").textContent, /1 assigned container is blocked/);
    proxyHostInput.value = "127.0.0.1";
    proxyHostInput.dispatchEvent(new dom.window.Event("input"));
    assert.match(getTabButton("Proxies").textContent, /1 active$/);
    assert.equal(proxyCard.querySelector(".draft-status-badge").hidden, true);
    assert.equal(proxyCard.querySelector(".status-note").hidden, true);
    await new Promise((resolve) => {
      globalThis.setTimeout(resolve, 30);
    });
    const modifiedClick = new dom.window.MouseEvent("click", {
      button: 0,
      cancelable: true,
      ctrlKey: true,
    });
    proxyContainerLink.onclick(modifiedClick);
    assert.strictEqual(modifiedClick.defaultPrevented, false);
    for (const modifier of ["metaKey", "shiftKey", "altKey"]) {
      const event = new dom.window.MouseEvent("click", {
        button: 0,
        cancelable: true,
        [modifier]: true,
      });
      proxyContainerLink.onclick(event);
      assert.strictEqual(event.defaultPrevented, false);
    }
    const nonPrimaryClick = new dom.window.MouseEvent("click", {
      button: 1,
      cancelable: true,
    });
    proxyContainerLink.onclick(nonPrimaryClick);
    assert.strictEqual(nonPrimaryClick.defaultPrevented, false);

    proxyContainerLink.click();
    await new Promise((resolve) => {
      globalThis.setTimeout(resolve, 30);
    });
    assert.strictEqual(
      documentValue.querySelector(".tab-layout").dataset.activeTab,
      "containers",
    );
    assert.strictEqual(
      documentValue
        .getElementById("containers:firefox-container-1")
        .classList.contains("is-navigation-target"),
      true,
    );

    getTabButton("Host Rules").click();
    await new Promise((resolve) => {
      globalThis.setTimeout(resolve, 30);
    });
    assert.equal(primaryLabel(), "Create new host rule");
    const exceptionLink = documentValue.querySelector(
      ".host-rule-exceptions .host-rule-tag-link",
    );
    const modeButtons = documentValue.querySelectorAll(".host-rule-mode-button");
    const patterns = documentValue.querySelector(".host-rule-patterns-field textarea");
    const editPatterns = (value) => {
      patterns.value = value;
      patterns.dispatchEvent(new dom.window.Event("input"));
    };
    editPatterns("https://example.com");
    modeButtons[1].click();
    editPatterns("example.com");
    assert.equal(modeButtons[0].classList.contains("active"), true, "rejected mode change stays rejected");
    editPatterns("");
    assert.match(getTabButton("Host Rules").textContent, /0 active.*1 draft/);
    assert.equal(documentValue.querySelector(".draft-status-badge").hidden, false);
    editPatterns("example.com");
    const enabled = documentValue.querySelector(".host-rule-card .switch-toggle-input");
    enabled.click();
    assert.equal(patterns.disabled, true);
    assert.match(getTabButton("Host Rules").textContent, /0 active$/);
    assert.equal(documentValue.querySelector(".draft-status-badge").hidden, true);
    enabled.click();
    assert.equal(patterns.disabled, false);
    assert.match(getTabButton("Host Rules").textContent, /1 active$/);
    modeButtons[1].click();
    modeButtons[0].click();
    assert.strictEqual(exceptionLink.href, proxyContainerLink.href);
    assert.ok(
      exceptionLink.closest(".host-rule-tag").querySelector(".host-rule-tag-remove"),
    );
    exceptionLink.click();
    await new Promise((resolve) => {
      globalThis.setTimeout(resolve, 30);
    });
    assert.strictEqual(
      documentValue.querySelector(".tab-layout").dataset.activeTab,
      "containers",
    );

    getTabButton("Host Rules").click();
    await new Promise((resolve) => {
      globalThis.setTimeout(resolve, 30);
    });
    documentValue.querySelector(".host-rule-tag-remove").click();
    await new Promise((resolve) => {
      globalThis.setTimeout(resolve, 30);
    });
    assert.strictEqual(
      documentValue.querySelector(".host-rule-exceptions .host-rule-tag"),
      null,
    );

    dom.window.history.pushState(null, "", "#unknown?focus=missing");
    dom.window.dispatchEvent(new dom.window.HashChangeEvent("hashchange"));
    dom.window.history.pushState(null, "", "#proxies?focus=missing");
    dom.window.dispatchEvent(new dom.window.HashChangeEvent("hashchange"));
    await new Promise((resolve) => {
      globalThis.setTimeout(resolve, 30);
    });
    assert.match(
      documentValue.getElementById("status").textContent,
      /no longer exists/,
    );

    Object.defineProperties(documentValue, {
      hidden: { configurable: true, value: true },
      visibilityState: { configurable: true, value: "hidden" },
    });
    const hiddenTargetLink = documentValue.querySelector(
      ".proxy-card .host-rule-tag-link",
    );
    hiddenTargetLink.click();
    await new Promise((resolve) => {
      globalThis.setTimeout(resolve, 30);
    });
    dom.window.matchMedia = () => ({ matches: true });
    Object.defineProperties(documentValue, {
      hidden: { configurable: true, value: false },
      visibilityState: { configurable: true, value: "visible" },
    });
    documentValue.dispatchEvent(new dom.window.Event("visibilitychange"));
    assert.strictEqual(
      documentValue
        .getElementById("containers:firefox-container-1")
        .classList.contains("is-navigation-target"),
      true,
    );

    // A new card selects its title. Moving it keeps the original screen position.
    await getTabButton("Proxies").onclick();
    const animations = [];
    const scrolls = [];
    dom.window.HTMLElement.prototype.animate = (...args) => animations.push(args);
    dom.window.scrollBy = (x, y) => scrolls.push([x, y]);
    dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
      const index = [...documentValue.querySelectorAll(".proxy-card")].indexOf(this);
      return { top: 100 + 180 * index, height: 50, bottom: 150 + 180 * index, left: 0 };
    };
    await documentValue.querySelector(".header-primary-action").onclick();
    const created = documentValue.querySelectorAll(".proxy-card")[1];
    const title = created.querySelector(".card-title-input");
    assert.equal(documentValue.activeElement, title);
    assert.deepEqual([title.selectionStart, title.selectionEnd], [0, title.value.length]);
    await created.querySelector('[title="Move up"]').onclick();
    assert.equal(documentValue.querySelector(".proxy-card"), created);
    assert.equal(created.querySelector('[title="Move up"]').disabled, true);
    assert.equal(created.querySelector('[title="Move down"]').disabled, false);
    assert.equal(created.querySelector(".card-title-input"), title);
    assert.deepEqual(scrolls, [[0, -180]]);
    assert.equal(animations.length, 0, "reduced motion is respected");
    dom.window.matchMedia = () => ({ matches: false });
    await documentValue.querySelector('.proxy-card [title="Move down"]').onclick();
    assert.equal(documentValue.querySelectorAll(".proxy-card")[1], created);
    assert.equal(created.querySelector('[title="Move up"]').disabled, false);
    assert.equal(created.querySelector('[title="Move down"]').disabled, true);
    assert.deepEqual(scrolls.at(-1), [0, 180]);
    assert.ok(animations.length > 0);

    // Opening the new proxy from a container must wait for a successful save.
    await getTabButton("Containers").onclick();
    const previousHash = dom.window.location.hash;
    const { runtime } = globalThis.browser;
    const { sendMessage } = runtime;
    runtime.sendMessage = async (message) => message.type === "config:save"
      ? { ok: false, error: { message: "Save failed." } }
      : sendMessage(message);
    const createProxy = async () => {
      documentValue.querySelector(".container-proxy-trigger").click();
      documentValue.querySelector(".picker-create-button").click();
      await setImmediate();
    };
    await createProxy();
    assert.equal(dom.window.location.hash, previousHash);
    assert.equal(documentValue.querySelector(".tab-layout").dataset.activeTab, "containers");
    assert.match(documentValue.getElementById("status").textContent, /Save failed/);
    runtime.sendMessage = sendMessage;
    await createProxy();
    assert.equal(documentValue.querySelector(".tab-layout").dataset.activeTab, "proxies");
    const proxies = documentValue.querySelectorAll(".proxy-card");
    assert.equal(proxies.length, 3);
    assert.equal(documentValue.activeElement, proxies[2].querySelector(".card-title-input"));

    runtime.sendMessage = async (message) => message.type === "config:save"
      ? { ok: false, error: { code: "CONFIG_CONFLICT", message: "Newer revision" } }
      : sendMessage(message);
    await documentValue.querySelector(".header-primary-action").onclick();
    const notification = documentValue.getElementById("status-shell");
    const refresh = documentValue.getElementById("refresh-config");
    assert.equal(notification.hidden, false);
    assert.match(notification.textContent, /changed elsewhere/);
    assert.equal(refresh.hidden, false);
    documentValue.getElementById("dismiss-status").click();
    assert.ok(notification.hidden);
    await documentValue.querySelector(".header-primary-action").onclick();
    assert.equal(notification.hidden, false, "another blocked edit reveals the recovery action");
    runtime.sendMessage = async () => ({ ok: false });
    let confirmations = 0;
    dom.window.confirm = () => { confirmations++; return true; };
    await refresh.onclick();
    assert.equal(refresh.hidden, false);
    assert.match(notification.textContent, /try again/);
    runtime.sendMessage = sendMessage;
    await refresh.onclick();
    assert.equal(confirmations, 2, "failed reload kept the draft");
    assert.equal(refresh.hidden, true);
    assert.match(notification.textContent, /Latest configuration loaded/);
    assert.equal(documentValue.querySelectorAll(".proxy-card").length, 3);
  } finally {
    dom.window.close();
    delete globalThis.browser;
    delete globalThis.document;
    delete globalThis.HTMLElement;
    delete globalThis.HTMLButtonElement;
    delete globalThis.HTMLInputElement;
    delete globalThis.HTMLTextAreaElement;
    delete globalThis.Node;
    delete globalThis.window;
    if (previousNavigator) {
      Object.defineProperty(globalThis, "navigator", previousNavigator);
    } else {
      delete globalThis.navigator;
    }
  }
});
