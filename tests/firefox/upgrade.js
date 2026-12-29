import { getConfigBundle, saveConfigBundle } from "../../options/config-client.js";

const { control, seed } = await fetch("settings.json").then((response) => response.json());
const report = { version: browser.runtime.getManifest().version };

try {
  const [{ cookieStoreId }] = await browser.contextualIdentities.query({});
  const command = "open-current-container-tab";
  if (seed) {
    const { meta, config } = await getConfigBundle();
    config.proxies = [{ id: "local", title: "Work", type: "http", host: "127.0.0.1", port: 8080 }];
    config.hostRules = [{
      id: "work", name: "Work", enabled: true, mode: "blacklist",
      patterns: ["*.example.test"], exceptions: [cookieStoreId],
    }];
    config.globalHeaders = [{ name: "X-Locale", value: "en" }];
    config.containerSettings[cookieStoreId] = {
      proxyId: "local", headers: [{ name: "X-View", value: "grid" }], pwnFoxColorEnabled: true,
    };
    await saveConfigBundle(meta.revision, config);
    await browser.commands.update({ name: command, shortcut: "Ctrl+Shift+7" });
    await browser.cookies.set({ url: control, name: "layout", value: "list", storeId: cookieStoreId });
  }

  report.settings = await getConfigBundle();
  report.stored = (await browser.storage.local.get("config")).config;
  report.shortcut = (await browser.commands.getAll()).find(({ name }) => name === command).shortcut;
  report.access = await browser.permissions.contains({ origins: ["*://*/*"] });
  report.cookie = (await browser.cookies.get({ url: control, name: "layout", storeId: cookieStoreId })).value;
} catch (error) {
  report.error = error.message;
}

await fetch(`${control}/result`, { method: "POST", body: JSON.stringify(report) });
