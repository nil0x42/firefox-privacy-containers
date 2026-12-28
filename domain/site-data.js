import { formatHostname, hostMatchesNormalizedRule, urlHostname } from "./hosts.js";

export const DATA_TYPES = Object.freeze({
  cookie: "Cookies",
  local: "Local Storage",
  session: "Session Storage",
  cache: "Cache Storage",
});

export function tabLabel(page) {
  return [`Tab ${page.tabId}`, page.title].filter(Boolean).join(" · ");
}

export function pageScope(page, type) {
  return type === "session" ? `${tabLabel(page)} · ${page.origin}` : page.origin;
}

export function entryScope({ cookie, page, type }) {
  if (!cookie) return pageScope(page, type);
  const partition = cookie.partitionKey?.topLevelSite || cookie.firstPartyDomain;
  const ancestor = cookie.partitionKey?.hasCrossSiteAncestor ? "Cross-site ancestor" : "";
  return [cookie.path, cookie.hostOnly ? "Host only" : "Domain", partition, ancestor].filter(Boolean).join(" · ");
}

// Only accept complete hosts. Never turn a URL, a port or a wildcard into a
// broader removal request. URL handles IDNs and compressed IPv6 addresses.
export function parseDomains(text) {
  const hosts = new Set();
  for (const token of text.trim().split(/[\s,;]+/)) {
    if (!token || /[/?#@*%\\]/.test(token)) return [];
    const value = token.replace(/^\./, "").replace(/\.$/, "");
    try {
      const url = new URL(`http://${formatHostname(value)}`);
      if (url.port || (value.startsWith("[") && !value.endsWith("]"))) return [];
      const host = urlHostname(url);
      if (!host || value.endsWith(".") || host.includes("..") || host.startsWith(".") ||
          (/^\d+(\.\d+){3}$/.test(host) && host !== value) ||
          (!host.includes(":") && !/^[a-z0-9._-]+$/.test(host))) return [];
      hosts.add(host);
    } catch {
      return [];
    }
  }
  return [...hosts];
}

export function matchesDomain(host, domains, subdomains) {
  return !domains.length || domains.some((domain) =>
    subdomains ? hostMatchesNormalizedRule(host, domain) : host === domain,
  );
}

export function matchesSite({ storeId, host }, { stores, domains, subdomains }) {
  return (!stores.length || stores.includes(storeId)) &&
    (host == null || matchesDomain(host, domains, subdomains));
}

export function filterEntries(entries, filters) {
  const needle = filters.search.trim().toLowerCase();
  const counts = {};
  const hosts = new Set();
  const stores = new Set();
  const visible = entries.filter((entry) => {
    if (!matchesSite(entry, filters)) return false;
    const { host, name, type } = entry;
    if (needle && !host.includes(needle) && !name.toLowerCase().includes(needle)) return false;
    counts[type] = (counts[type] || 0) + 1;
    if (filters.types.length && !filters.types.includes(type)) return false;
    hosts.add(host);
    stores.add(entry.storeId);
    return true;
  });
  return { visible, counts, hosts: hosts.size, stores: stores.size };
}

// Firefox accepts explicit hostnames only. Expand the known descendants in
// each store separately, including host:port for quota-managed storage.
export function siteTargets({ stores, domains, subdomains }, storeIds, sites) {
  if (!domains.length) return [];
  return (stores.length ? stores : storeIds).map((storeId) => {
    const hosts = new Set(domains.map(formatHostname));
    for (const site of sites) {
      if (site.storeId === storeId && matchesDomain(site.host, domains, subdomains)) {
        hosts.add(formatHostname(site.host));
        if (site.origin) hosts.add(new URL(site.origin).host);
      }
    }
    return { storeId, hostnames: [...hosts].sort() };
  });
}

export function selectRange(entries, selection, start, end, checked) {
  const a = entries.indexOf(start);
  const b = entries.indexOf(end);
  if (b < 0) return;
  for (let i = a < 0 ? b : Math.min(a, b); i <= Math.max(a, b); i++) {
    if (checked) selection.add(entries[i]);
    else selection.delete(entries[i]);
  }
}
