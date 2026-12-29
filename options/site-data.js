import { DATA_TYPES, matchesDomain, matchesSite, parseDomains, siteTargets } from "../domain/site-data.js";
import {
  assertLiveStores, clearSites, deleteEntries, prepareDeletion, readSiteData, saveEntry,
} from "../utils/site-data.js";
import { pageTarget } from "../utils/web-storage.js";
import { actionButton, element } from "./dom.js";
import { containerLabel, createTokenPicker, getContainerChoices } from "./picker.js";
import { confirmDeletion, confirmSiteClear, operationSummary, scopeList } from "./site-actions.js";
import { createSiteEditor } from "./site-editor.js";
import { createSiteTable } from "./site-table.js";

function defaultFilters() {
  return { stores: [], domains: [], subdomains: true, types: [], search: "" };
}

// Empty filters cover everything. Each loaded host already includes its descendants.
function expandsScope({ stores, domains }, loaded) {
  if (stores && loaded.stores.length && (!stores.length || stores.some((id) => !loaded.stores.includes(id)))) {
    return true;
  }
  return domains && loaded.domains.length &&
    (!domains.length || domains.some((host) => !matchesDomain(host, loaded.domains, true)));
}

function showDetails(node, title, lines) {
  node.hidden = !lines.length;
  node.replaceChildren();
  if (lines.length) node.append(element("summary", "", title), scopeList(lines));
}

// One short-lived controller per visit. Nothing here participates in config
// drafts, import/export, storage.local or background request handling.
export function createSiteData(root, { renderTag, withContainerStateLock }) {
  root.append(document.getElementById("site-data-template").content.cloneNode(true));
  const view = root.querySelector(".site-data");
  const access = view.querySelector("#site-access");
  const websites = { origins: ["*://*/*"] };
  const search = view.querySelector("#site-search");
  const subdomains = view.querySelector("#site-subdomains");
  const reset = view.querySelector("#site-reset");
  const clear = view.querySelector("#site-clear");
  const feedback = view.querySelector("#site-feedback");
  const unavailable = view.querySelector("#site-unavailable");
  const types = view.querySelector("#site-types");
  const lifetime = new window.AbortController();
  const { signal } = lifetime;
  let choices = new Map();
  let filters = defaultFilters();
  let data;
  let phase = "";
  let pendingSource = "";

  const table = createSiteTable(view, { renderTag, open, onDelete, signal });
  const dialog = view.querySelector("#site-editor");
  const editor = createSiteEditor(dialog, {
    onSave, onDelete, onClose: table.clearActive,
  });

  function notify(message = "", issues = []) {
    feedback.hidden = !message;
    feedback.classList.toggle("has-issues", issues.length > 0);
    feedback.textContent = message;
    if (issues.length) {
      const details = element("details");
      showDetails(details, "Details", issues);
      feedback.append(details);
    }
  }

  function syncBusy() {
    const busy = Boolean(phase);
    view.inert = dialog.inert = busy;
    view.setAttribute("aria-busy", String(busy));
    search.disabled = subdomains.disabled = types.inert = !data;
    document.querySelectorAll(".header-action-cluster button").forEach((button) => {
      button.disabled = busy || (!data && button.classList.contains("header-primary-action"));
    });
  }

  async function run(nextPhase, task) {
    if (phase || signal.aborted) return;
    phase = nextPhase;
    syncBusy();
    try {
      return await task();
    } finally {
      phase = "";
      if (!signal.aborted) syncBusy();
    }
  }

  function open(entry) {
    if (phase || !data) return false;
    return editor.show(entry, choices, data.pages, filters);
  }

  function applyFilters() {
    const message = access.hidden ? "" : "No entries visible. Check site access above.";
    const counts = table.update(data.entries, choices, filters, message);
    const issues = data.unavailable.filter((site) => matchesSite(site, filters) &&
      (!filters.types.length || (site.type ? filters.types.includes(site.type) :
        filters.types.some((type) => type !== "cookie"))));
    showDetails(unavailable, `${issues.length} unavailable`,
      issues.map(({ storeId, origin, tabId, reason }) =>
        [containerLabel(choices.get(storeId)), origin, tabId && `Tab ${tabId}`, reason].filter(Boolean).join(" · ")));
    for (const button of types.children) {
      const type = button.dataset.type;
      button.setAttribute("aria-pressed", String(filters.types.includes(type)));
      button.querySelector("span").textContent = String(counts[type] || 0);
    }
    clear.disabled = !filters.domains.length || Boolean(filters.search.trim());
    clear.title = !filters.domains.length ? "Select one or more domains first." :
      filters.search.trim() ? "Clear the search first. Site cleanup applies to entire domains." :
        "Choose what to clear for the selected domains and containers.";
  }

  function changeFilters(change) {
    if (phase || !data || !editor.close()) return false;
    notify();
    filters = { ...filters, ...change };
    if (expandsScope(change, data)) {
      const picker = document.activeElement?.closest("#site-stores, #site-domains");
      refresh().then(() => {
        if (picker?.isConnected && document.activeElement === document.body) {
          picker.querySelector("input")?.focus({ preventScroll: true });
        }
      });
    } else applyFilters();
    return true;
  }

  for (const [type, name] of Object.entries(DATA_TYPES)) {
    const button = actionButton(name, () => {
      const active = filters.types;
      changeFilters({ types: active.includes(type)
        ? active.filter((selected) => selected !== type) : [...active, type] });
    });
    button.dataset.type = type;
    button.append(element("span"));
    types.append(button);
  }

  function renderPickers() {
    const hosts = [...new Set(data.sites.map(({ host }) => host))].sort();
    const storePicker = createTokenPicker({
      label: "Containers", placeholder: "All containers, including Default",
      choices, selected: filters.stores, renderTag,
      onChange: (stores) => changeFilters({ stores }),
    });
    const domainPicker = createTokenPicker({
      label: "Domains", placeholder: "All domains · Type or paste hosts…",
      choices: new Map(hosts.map((host) => [host, { name: host }])),
      selected: filters.domains, renderTag, parse: parseDomains,
      onChange: (domains) => changeFilters({ domains }),
    });
    view.querySelector("#site-stores").replaceChildren(storePicker.root);
    view.querySelector("#site-domains").replaceChildren(domainPicker.root);
  }

  access.querySelector("button").onclick = async () => {
    try {
      if (await browser.permissions.request(websites) && !signal.aborted) await refresh();
    } catch {
      notify("Check this extension’s site permissions in Firefox and refresh.");
    }
  };
  search.oninput = () => {
    if (!changeFilters({ search: search.value })) search.value = filters.search;
  };
  subdomains.onchange = () => {
    if (!changeFilters({ subdomains: subdomains.checked })) subdomains.checked = filters.subdomains;
  };
  reset.onclick = () => {
    if (!editor.close()) return;
    filters = defaultFilters();
    pendingSource = "";
    search.value = "";
    subdomains.checked = true;
    table.resetSelection();
    notify();
    if (!data || data.stores.length || data.domains.length) {
      refresh();
    } else {
      renderPickers();
      applyFilters();
    }
  };

  function refresh(sourceTab = pendingSource, initialContainers) {
    if (phase || !editor.close()) return;
    pendingSource = sourceTab;
    return run("loading", () => load(initialContainers));
  }

  async function load(initialContainers) {
    notify();
    view.querySelector("#site-count").textContent = data ? "Refreshing site data…" : "Loading site data…";
    unavailable.hidden = true;
    try {
      const [containers, tab, hasAccess] = await Promise.all([
        initialContainers ?? browser.contextualIdentities.query({}),
        pendingSource ? browser.tabs.get(Number(pendingSource)) : null,
        browser.permissions.contains(websites).catch(() => false),
      ]);
      if (signal.aborted) return;
      access.hidden = hasAccess;
      choices = getContainerChoices(containers);
      if (pendingSource) {
        const source = pageTarget(tab);
        if (!source || !choices.has(source.storeId)) throw new Error();
        filters = { ...filters, stores: [source.storeId], domains: [source.host] };
        pendingSource = "";
      }
      const { stores, domains } = filters;
      if (stores.some((id) => !choices.has(id))) throw new Error();
      const snapshot = await readSiteData(browser, stores.length ? stores : [...choices.keys()],
        domains.length ? { domains, subdomains: true } : null, signal);
      if (signal.aborted) return;
      data = { ...snapshot, stores, domains };
      renderPickers();
      applyFilters();
    } catch {
      if (signal.aborted) return;
      data = null;
      table.update([], choices, filters, "The requested data is unavailable. Refresh or reset filters to show all sites.");
      clear.disabled = true;
      view.querySelector("#site-stores").replaceChildren();
      view.querySelector("#site-domains").replaceChildren();
    }
  }

  async function write(storeIds, task) {
    notify("Updating site data…");
    try {
      return await run("writing", () => withContainerStateLock(async () => {
        await assertLiveStores(browser, choices, storeIds);
        return task();
      }));
    } finally {
      notify();
    }
  }

  async function onSave(entry, previous) {
    const issue = await write([entry.storeId], () => saveEntry(browser, entry, previous));
    if (issue) return issue;
    editor.close(true);
    await refresh();
    notify(previous == null ? "Entry created." : "Changes saved.");
    return "";
  }

  async function finishDeletion(ids, task) {
    const results = await write(ids, task);
    const { message, issues } = operationSummary(results, choices);
    editor.close(true);
    await refresh();
    notify(message, issues);
  }

  async function onDelete(entries) {
    if (phase || !entries.length || (editor.dirty && !editor.close())) return;
    try {
      const selection = await run("confirming", async () => {
        const snapshot = await prepareDeletion(browser, entries, signal);
        if (await confirmDeletion(entries, choices) === "delete") return snapshot;
      });
      if (!selection || signal.aborted) return;
      await finishDeletion(entries.map((entry) => entry.storeId), () => deleteEntries(browser, selection));
    } catch {
      notify("Could not delete the selection. Refresh to check the containers and entries.");
    }
  }

  clear.onclick = async () => {
    if (phase || clear.disabled || !editor.close()) return;
    const targets = siteTargets(filters, [...choices.keys()], data.sites);
    try {
      const selected = await run("confirming", () => confirmSiteClear(targets, choices, filters));
      if (selected === "cancel" || signal.aborted) return;
      if (selected === "denied") {
        notify("Permission was declined. No site data was cleared.");
        return;
      }
      await finishDeletion(targets.map((target) => target.storeId),
        () => clearSites(browser, targets, selected, data.entries, data.unavailable));
    } catch {
      notify("Could not clear site data. Check the containers and Firefox permissions.");
    }
  };

  window.addEventListener("beforeunload", (event) => {
    if (editor.dirty || phase === "writing") event.preventDefault();
  }, { signal });

  function dispose() {
    if (phase === "writing" || !editor.close()) return false;
    lifetime.abort();
    view.remove();
    return true;
  }

  return { refresh, create: () => open(null), dispose, syncBusy };
}
