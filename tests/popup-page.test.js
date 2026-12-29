import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createBackgroundApp } from "../background/app.js";
import { createConfigBundle } from "../domain/config.js";
import { JSDOM } from "jsdom";
import { main } from "../popup/popup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const popupHtml = fs.readFileSync(
  path.join(__dirname, "..", "popup", "popup.html"),
  "utf8",
);

test("renders and runs popup actions for the active web tab", async () => {
  const dom = new JSDOM(popupHtml, {
    url: "moz-extension://test/popup/popup.html",
  });
  const documentValue = dom.window.document;
  const cookieEntries = [{ name: "one" }, { name: "two" }];
  const createdTabs = [];
  const executedScripts = [];
  const bundle = createConfigBundle({
    proxies: [{
      id: "proxy-1",
      title: "Burp",
      username: "test-user",
      password: "example-only",
      type: "http",
      host: "127.0.0.1",
      port: 8080,
      bypass: {
        customHostsEnabled: true,
        customHosts: ["example.com"],
      },
    }],
    containerSettings: {
      "firefox-container-1": {
        proxyId: "proxy-1",
        headers: [
          { id: "container-header-1", name: "X-Scope", value: "work" },
          { id: "container-header-2", name: "X-Shared", value: "container" },
        ],
        pwnFoxColorEnabled: true,
      },
    },
    globalHeaders: [
      { id: "global-header-1", name: "X-Shared", value: "global" },
    ],
    hostRules: [{
      id: "host-rule-1",
      name: "Example sites",
      enabled: true,
      mode: "blacklist",
      patterns: ["example.com"],
      exceptions: ["firefox-container-1"],
    }],
  }, { revision: 2, writer: "test" });
  const containers = [{
    color: "blue",
    cookieStoreId: "firefox-container-1",
    icon: "briefcase",
    iconUrl: "resource://usercontext-content/briefcase.svg",
    name: "Work",
  }];

  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.browser = {
    permissions: { contains: async () => true },
    runtime: {
      getURL: (value) => `moz-extension://test/${value}`,
      openOptionsPage: async () => undefined,
      async sendMessage(message) {
        assert.equal(message.type, "tab:context");
        const response = await app.handleRuntimeMessage(message);
        assert.doesNotMatch(JSON.stringify(response), /test-user|example-only|customHosts/);
        return globalThis.structuredClone(response);
      },
    },
    storage: { local: { get: async () => ({ config: bundle }) } },
    contextualIdentities: {
      async query() {
        return containers;
      },
    },
    cookies: {
      async getAll() {
        return cookieEntries;
      },
    },
    scripting: {
      async executeScript(details) {
        executedScripts.push(details);
      },
    },
    tabs: {
      async create(details) {
        createdTabs.push(details);
        return { id: 18, ...details };
      },
      async query() {
        return [{
          active: true,
          cookieStoreId: "firefox-container-1",
          id: 17,
          title: "Example page",
          url: "https://example.com/path",
        }];
      },
    },
  };

  const app = createBackgroundApp();
  try {
    await main();

    assert.strictEqual(
      documentValue.getElementById("target-title").textContent,
      "Example page",
    );
    assert.strictEqual(
      documentValue.getElementById("target-meta").textContent,
      "example.com",
    );
    assert.match(documentValue.getElementById("tab-context").textContent, /Work/);
    assert.match(documentValue.getElementById("tab-context").textContent, /Burp/);
    assert.match(
      documentValue.getElementById("tab-context").textContent,
      /Direct — host bypass via Burp/,
    );
    assert.match(
      documentValue.getElementById("tab-context").textContent,
      /HTTP · 127\.0\.0\.1:8080/,
    );
    assert.match(
      documentValue.getElementById("tab-context").textContent,
      /Example sitesAllowed/,
    );
    assert.match(documentValue.getElementById("tab-context").textContent, /Cookies2/);
    const headers = documentValue.querySelector(".context-headers");
    assert.match(headers.textContent, /Headers · 3/);
    assert.match(headers.textContent, /X-Shared:container/);
    assert.doesNotMatch(headers.textContent, /X-Shared:global/);
    assert.match(headers.textContent, /X-PwnFox-Color:blue/);

    const containerLink = documentValue.querySelector(
      '.context-link[href*="#containers"]',
    );
    containerLink.click();
    containerLink.onclick(new dom.window.MouseEvent("click", {
      button: 0,
      ctrlKey: true,
    }));
    containerLink.onauxclick(new dom.window.MouseEvent("auxclick", {
      button: 1,
    }));
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    assert.strictEqual(createdTabs.length, 3);
    createdTabs.forEach((details) => {
      assert.deepStrictEqual(details, {
        active: false,
        url: "moz-extension://test/options/app.html#containers?focus=firefox-container-1",
      });
    });
    assert.strictEqual(documentValue.getElementById("tab-context").isConnected, true);

    const actionButtons = [
      ...documentValue.querySelectorAll(".action-trigger"),
    ];
    assert.strictEqual(actionButtons.length, 3);
    assert.strictEqual(actionButtons.every((button) => !button.disabled), true);

    actionButtons[0].click();
    await new Promise((resolve) => {
      setImmediate(resolve);
    });

    assert.strictEqual(executedScripts.length, 1);
    assert.deepStrictEqual(executedScripts[0].target, { tabId: 17 });
    assert.strictEqual(typeof executedScripts[0].func, "function");
    assert.strictEqual(
      documentValue.getElementById("status").textContent,
      "Paste blocking bypassed for example.com.",
    );
    assert.strictEqual(actionButtons.every((button) => !button.disabled), true);

    const link = documentValue.querySelector(".site-data-link");
    assert.equal(link.textContent, "Manage site data");
    link.click();
    assert.deepEqual(createdTabs.at(-1), {
      active: true,
      url: "moz-extension://test/options/app.html#site-data?focus=17",
    });
    link.onauxclick(new dom.window.MouseEvent("auxclick", { button: 1 }));
    assert.deepEqual(createdTabs.at(-1), { active: false, url: link.href });
    for (const button of actionButtons.slice(1)) {
      button.click();
      await new Promise((resolve) => { setImmediate(resolve); });
    }
    assert.deepEqual(executedScripts.map(({ func }) => func.name),
      ["allowPasteOnPage", "allowSelectOnPage", "enableInputsOnPage"]);

    const [active] = await globalThis.browser.tabs.query();
    globalThis.browser.tabs.query = async () => [{ ...active, incognito: true }];
    await main();
    assert.equal(documentValue.querySelector(".site-data-link"), null);
    assert.equal(documentValue.querySelectorAll(".action-trigger").length, 3);

    globalThis.browser.tabs.query = async () => [active];
    globalThis.browser.runtime.sendMessage = async () => { throw new Error("Unavailable"); };
    await main();
    assert.match(documentValue.getElementById("tab-context").textContent, /RouteUnavailable/);
    assert.match(documentValue.getElementById("tab-context").textContent, /Cookies2/);
    assert.ok(documentValue.querySelector(".site-data-link"));

    globalThis.browser.permissions.contains = async () => false;
    await main();
    assert.match(documentValue.getElementById("status").textContent, /Site access is off.*Site Data/);
    assert.match(documentValue.getElementById("tab-context").textContent, /CookiesUnavailable/);
    assert.ok(documentValue.querySelector(".site-data-link"));

    globalThis.browser.tabs.query = async () => [{ ...active, cookieStoreId: undefined }];
    await main();
    assert.equal(documentValue.querySelector(".site-data-link"), null);
    assert.match(documentValue.getElementById("tab-context").textContent, /CookiesUnavailable/);
  } finally {
    dom.window.close();
    delete globalThis.browser;
    delete globalThis.document;
    delete globalThis.window;
  }
});
