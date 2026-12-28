import { normalizeActiveTab, OPTIONS_UI_KEY } from "../domain/ui-state.js";

function getError(response) {
  const details = response && response.error;
  const error = new Error(details?.message || "Configuration request failed.");
  error.code = details?.code || "CONFIG_NOT_READY";
  error.validationErrors = details?.validationErrors;
  error.bundle = details?.bundle;
  return error;
}

async function request(message) {
  const response = await browser.runtime.sendMessage(message);
  if (!response || response.ok !== true) {
    throw getError(response);
  }
  return response.bundle;
}

export function getConfigBundle() {
  return request({ type: "config:get" });
}

export function saveConfigBundle(expectedRevision, config, importId) {
  return request({ type: "config:save", expectedRevision, config, importId });
}

export async function getOptionsSnapshot() {
  const [bundle, containers, commands] = await Promise.all([
    getConfigBundle(),
    browser.contextualIdentities.query({}),
    browser.commands.getAll(),
  ]);
  return { ...bundle, containers, commands };
}

// Site Data always requires explicit navigation, even after a previous visit.
export async function loadOptionsTab() {
  const stored = await browser.storage.local.get(OPTIONS_UI_KEY);
  const tab = normalizeActiveTab(stored[OPTIONS_UI_KEY]?.activeTab);
  return tab === "site-data" ? "containers" : tab;
}

export function saveOptionsTab(activeTab) {
  if (activeTab === "site-data") return;
  return browser.storage.local.set({ [OPTIONS_UI_KEY]: { activeTab } });
}
