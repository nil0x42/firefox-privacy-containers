import { DATA_TYPES, entryScope } from "../domain/site-data.js";
import { checkboxLabel, createCheckbox, element, requestDecision } from "./dom.js";
import { containerLabel } from "./picker.js";

const CANCEL = { value: "cancel", label: "Cancel" };

export function scopeList(lines) {
  const list = element("ul", "site-scope-list");
  for (const line of lines) list.append(element("li", "", line));
  return list;
}

export function confirmDeletion(entries, choices) {
  const counts = new Map();
  for (const entry of entries) {
    const { cookie, type, storeId } = entry;
    const scope = cookie ? `${cookie.domain} · ${entryScope(entry)}` : entryScope(entry);
    const key = `${containerLabel(choices.get(storeId))} · ${scope} · ${DATA_TYPES[type]}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const messages = [scopeList([...counts].map(([key, count]) => entries.length === 1
    ? `${key} · ${entries[0].name || "(empty)"}` : `${key} × ${count}`))];
  if (entries.some((entry) => entry.cookie && !entry.cookie.hostOnly)) {
    messages.push("Domain cookies are shared with subdomains.");
  }
  if (entries.some((entry) => entry.type === "cache")) {
    messages.push("Deleting a named cache removes all its stored responses.");
  }
  messages.push("This cannot be undone. You may be signed out.");
  return requestDecision({
    title: entries.length === 1 ? "Delete this entry?" : `Delete ${entries.length} entries?`,
    messages,
    actions: [CANCEL, { label: "Delete", value: "delete", className: "danger" }],
  });
}

export function confirmSiteClear(targets, choices, filters) {
  const active = (type) => !filters.types.length || filters.types.includes(type);
  const items = [
    ["cookie", "Cookies", active("cookie")],
    ["storage", "Local & session storage", active("local") && active("session")],
    ["indexedDB", "IndexedDB (all databases)", false],
    ["cache", "Cache Storage (open secure pages only)", active("cache")],
  ];
  const fields = element("div", "site-clear-types");
  const checkboxes = items.map(([id, label, checked]) => {
    const input = createCheckbox(checked);
    input.value = id;
    fields.append(checkboxLabel(label, input));
    return input;
  });
  const selected = () => checkboxes.filter((input) => input.checked).map((input) => input.value);
  const messages = [
    "Clear data for these hosts in the listed containers, including saved data from closed pages.",
    scopeList(targets.map(({ storeId, hostnames }) =>
      `${containerLabel(choices.get(storeId))} · ${hostnames.join(", ")}`)),
    fields,
    "Firefox needs permission to clear saved storage and IndexedDB. To delete only local or only session keys, select entries in the table.",
    "Only listed hosts and known ports are covered. Domain cookies are shared with subdomains. This cannot be undone.",
  ];

  return requestDecision({
    title: "Clear site data?",
    messages,
    actions: [CANCEL, {
      label: "Clear site data",
      className: "danger",
      enabled: () => selected().length > 0,
      async run() {
        const types = selected();
        if (types.includes("storage") || types.includes("indexedDB")) {
          const granted = await browser.permissions.request({ permissions: ["browsingData"] });
          if (!granted) return "denied";
        }
        return types;
      },
    }],
  });
}

export function operationSummary(results, choices) {
  const counts = { deleted: 0, cleared: 0, skipped: 0, failed: 0 };
  const issues = new Set();
  for (const { status, entry } of results) {
    if (status === "deleted" || status === "cleared") {
      counts[status]++;
      continue;
    }
    counts[status === "failed" ? "failed" : "skipped"]++;
    const type = DATA_TYPES[entry.type] ||
      (entry.type === "indexedDB" ? "IndexedDB" : "Local & session storage");
    issues.add([containerLabel(choices.get(entry.storeId)), entry.host, type, entry.name, status]
      .filter(Boolean).join(" · "));
  }
  const parts = [];
  if (counts.deleted) parts.push(`${counts.deleted} deleted`);
  if (counts.cleared) parts.push(`${counts.cleared} storage cleanup${counts.cleared > 1 ? "s" : ""} completed`);
  if (counts.skipped) parts.push(`${counts.skipped} changed or missing`);
  if (counts.failed) parts.push(`${counts.failed} failed`);
  return { message: parts.join(" · ") || "No matching entries to delete.", issues: [...issues] };
}
