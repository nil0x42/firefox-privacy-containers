import { formatHostname, normalizeHostRule } from "./hosts.js";

export function buildCookieQueryDetails(storeId, { url, domain } = {}) {
  if (!storeId) throw new Error("Choose a container.");
  const details = { storeId, firstPartyDomain: null, partitionKey: {} };
  if (url) details.url = url;
  if (domain) details.domain = formatHostname(domain);
  return details;
}

export function cookieKey(cookie) {
  const { storeId, domain, hostOnly, path, name, firstPartyDomain, partitionKey } = cookie;
  return JSON.stringify([
    storeId, domain, hostOnly, path, name, firstPartyDomain,
    partitionKey?.topLevelSite, partitionKey?.hasCrossSiteAncestor,
  ]);
}

export function cookieEntry(cookie) {
  return {
    type: "cookie",
    storeId: cookie.storeId,
    host: normalizeHostRule(cookie.domain.replace(/^\./, "")),
    name: cookie.name,
    cookie,
  };
}

export function sameCookie(a, b) {
  return Boolean(a && b && cookieKey(a) === cookieKey(b) &&
    a.value === b.value && a.secure === b.secure && a.httpOnly === b.httpOnly &&
    a.sameSite === b.sameSite && a.session === b.session && a.expirationDate === b.expirationDate);
}

export function buildCookieWriteDetails(cookie, remove = false) {
  const domain = cookie.domain.replace(/^\./, "");
  const details = {
    url: `${cookie.secure ? "https" : "http"}://${formatHostname(domain)}/`,
    storeId: cookie.storeId,
    name: cookie.name,
    value: remove ? "" : cookie.value,
    path: cookie.path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: cookie.sameSite,
    firstPartyDomain: cookie.firstPartyDomain || "",
  };
  if (!cookie.hostOnly) details.domain = domain;
  if (cookie.partitionKey) details.partitionKey = cookie.partitionKey;
  // cookies.remove chooses a single match by URL and name, which can delete
  // a different cookie with the same path. Expire the exact storage key.
  if (remove) details.expirationDate = 1;
  else if (!cookie.session) details.expirationDate = cookie.expirationDate;
  return details;
}

export function validateCookie(cookie) {
  const { name, value, path, secure, session, expirationDate, hostOnly, sameSite } = cookie;
  if (/[\x00-\x20\x7f;=]/.test(name) || /[\x00-\x1f\x7f;]/.test(value)) {
    return "Invalid characters in the cookie name or value.";
  }
  if (!path.startsWith("/") || /[\x00-\x1f\x7f;]/.test(path)) {
    return "Enter a cookie path starting with /.";
  }
  if (!session && (!Number.isFinite(expirationDate) || expirationDate <= Date.now() / 1000)) {
    return "Choose a future expiration date or a session cookie.";
  }
  if (!secure && (sameSite === "no_restriction" || /^__(Host|Secure)-/.test(name))) {
    return "This cookie requires Secure.";
  }
  if (name.startsWith("__Host-") && (!hostOnly || path !== "/")) {
    return "__Host- cookies must be host-only with path /.";
  }
  return "";
}
