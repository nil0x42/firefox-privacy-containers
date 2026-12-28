export const OPTIONS_UI_KEY = "optionsUi";
export const TAB_DEFINITIONS = Object.freeze([
  { id: "containers", title: "Containers" },
  { id: "proxies", title: "Proxies" },
  { id: "host-rules", title: "Host Rules" },
  { id: "site-data", title: "Site Data" },
]);
const TABS = new Set(TAB_DEFINITIONS.map(({ id }) => id));

export function normalizeActiveTab(value) {
  return TABS.has(value) ? value : "containers";
}

export function buildOptionsTargetHash(tabId, targetId) {
  const hash = `#${normalizeActiveTab(tabId)}`;
  if (targetId == null || targetId === "") return hash;
  return `${hash}?${new URLSearchParams({ focus: targetId })}`;
}

export function parseOptionsTarget(hash) {
  const value = String(hash || "").replace(/^#/, "");
  const separatorIndex = value.indexOf("?");
  const tabId = separatorIndex === -1 ? value : value.slice(0, separatorIndex);
  if (!TABS.has(tabId)) {
    return null;
  }

  const query = separatorIndex === -1 ? "" : value.slice(separatorIndex + 1);
  return {
    tabId,
    targetId: new URLSearchParams(query).get("focus") || "",
  };
}

export function shouldHandleOptionsLinkClick(event) {
  return event?.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}
