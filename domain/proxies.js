import {
  ensureRequestTarget,
  hostMatchesCompiledNormalizedHost,
  normalizeHostRule,
  uniqueSortedHosts,
} from "./hosts.js";
import { createId } from "./ids.js";
import { normalizeBoolean, normalizeText } from "./values.js";

const PROXY_TYPE_POLICIES = Object.freeze({
  http: Object.freeze({
    defaultValue: true,
    editable: false,
    preserveProxyDNS: false,
    firefoxType: "http",
    socksFamily: false,
  }),
  https: Object.freeze({
    defaultValue: true,
    editable: false,
    preserveProxyDNS: false,
    firefoxType: "https",
    socksFamily: false,
  }),
  socks: Object.freeze({
    defaultValue: true,
    editable: true,
    preserveProxyDNS: true,
    firefoxType: "socks",
    socksFamily: true,
  }),
  socks4: Object.freeze({
    defaultValue: false,
    editable: true,
    preserveProxyDNS: false,
    firefoxType: "socks4",
    socksFamily: true,
  }),
  socks4a: Object.freeze({
    defaultValue: true,
    editable: true,
    preserveProxyDNS: false,
    firefoxType: "socks4",
    socksFamily: true,
  }),
});
const INVALID_PROXY_TYPE_POLICY = Object.freeze({
  defaultValue: false,
  editable: false,
  preserveProxyDNS: false,
  firefoxType: "",
  socksFamily: false,
});
export const PROXY_TYPES = Object.freeze(Object.keys(PROXY_TYPE_POLICIES));

export const DEFAULT_TELEMETRY_HOSTS = Object.freeze(uniqueSortedHosts([
  "firefox-settings-attachments.cdn.mozilla.net",
  "detectportal.firefox.com",
  "contile.services.mozilla.com",
  "firefox.settings.services.mozilla.com",
  "classify-client.services.mozilla.com",
  "safebrowsing.googleapis.com",
  "www.google-analytics.com",
  "geller-pa.googleapis.com",
  "graph.facebook.com",
  "pubsub.googleapis.com",
  "www.googletagmanager.com",
  "content-autofill.googleapis.com",
  "www.googleapis.com",
  "analytics.google.com",
  "googleads.g.doubleclick.net",
  "analytics.twitter.com",
  "analytics.tiktok.com",
  "fonts.googleapis.com",
  "adservice.google.com",
  "doubleclick.net",
  "bat.bing.com",
  "connect.facebook.net",
  "googletagmanager.com",
  "s.clarity.ms",
  "tr.snapchat.com",
  "s.amazon-adsystem.com",
  "sdk.split.io",
  "hotjar.io",
  "mixpanel.com",
  "hotjar.com",
  "i.ytimg.com",
  "ads.mozilla.org",
  "ads-img.mozilla.org",
  "versioncheck-bg.addons.mozilla.org",
  "services.addons.mozilla.org",
]));

function normalizeProxyHost(value) {
  return normalizeHostRule(value);
}

function normalizePort(value) {
  const text = normalizeText(value);
  if (!/^\d+$/.test(text)) {
    return null;
  }

  const port = Number(text);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }

  return port;
}

function normalizeProxyType(value) {
  const type = normalizeText(value).toLowerCase();
  return PROXY_TYPES.includes(type) ? type : "";
}

export function getProxyTypePolicy(value) {
  const type = normalizeProxyType(value);
  return PROXY_TYPE_POLICIES[type] || INVALID_PROXY_TYPE_POLICY;
}

function normalizeProxyDNS(type, value) {
  const policy = getProxyTypePolicy(type);
  return policy.preserveProxyDNS
    ? normalizeBoolean(value, policy.defaultValue)
    : policy.defaultValue;
}

export function getProxyTypeForDNSChoice(value, proxyDNS) {
  const type = normalizeProxyType(value);
  if (type === "socks4" || type === "socks4a") {
    return proxyDNS ? "socks4a" : "socks4";
  }

  return type;
}

export function normalizeProxyId(value) {
  const proxyId = normalizeText(value);
  return proxyId === "direct" ? "" : proxyId;
}

export function normalizeProxyTitleKey(value) {
  return normalizeText(value).toLowerCase();
}

export function isSocksProxyType(type) {
  return getProxyTypePolicy(type).socksFamily;
}

export function createProxyId() {
  return createId("proxy");
}

export function normalizeProxy(proxy, fallbackId, legacyBypass) {
  const type = normalizeProxyType(proxy?.type);
  const isSocks = isSocksProxyType(type);

  return {
    id: normalizeText(proxy?.id) || fallbackId || createProxyId(),
    title: normalizeText(proxy?.title),
    type,
    host: normalizeProxyHost(proxy?.host),
    port: normalizePort(proxy?.port),
    username: isSocks ? "" : normalizeText(proxy?.username),
    password: isSocks ? "" : normalizeText(proxy?.password),
    proxyDNS: normalizeProxyDNS(type, proxy?.proxyDNS),
    doNotProxyLocal: normalizeBoolean(proxy?.doNotProxyLocal, true),
    bypass: normalizeProxyBypass(proxy?.bypass, legacyBypass),
  };
}

function isUsableProxy(proxy) {
  return Boolean(
    proxy &&
      normalizeProxyType(proxy.type) &&
      proxy.host &&
      Number.isInteger(proxy.port),
  );
}

function formatStatusFieldList(items) {
  if (!items.length) {
    return "";
  }

  if (items.length === 1) {
    return items[0];
  }

  if (items.length === 2) {
    return `${items[0]} and ${items[1]}`;
  }

  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

export function getProxyStatus(proxy) {
  const missing = [];

  if (!normalizeProxyType(proxy?.type)) {
    missing.push("a proxy type");
  }

  if (!normalizeProxyHost(proxy?.host)) {
    missing.push("a host");
  }

  if (normalizePort(proxy?.port) == null) {
    missing.push("a valid port");
  }

  const isComplete = missing.length === 0;
  return {
    status: isComplete ? "complete" : "incomplete",
    isComplete,
    isActivable: isComplete,
    missing,
    reason: isComplete
      ? ""
      : `Add ${formatStatusFieldList(missing)} to activate this proxy.`,
  };
}

function normalizeProxyBypass(value, legacy) {
  const hosts = value?.customHosts;
  let customHosts;
  if (Array.isArray(hosts)) {
    // The built-in list is stored with each proxy. Avoid reparsing every
    // hostname on unrelated edits, but never share a mutable array.
    const unchanged = hosts.length === DEFAULT_TELEMETRY_HOSTS.length &&
      hosts.every((host, i) => host === DEFAULT_TELEMETRY_HOSTS[i]);
    customHosts = unchanged ? hosts.slice() : uniqueSortedHosts(hosts);
  } else if (Array.isArray(legacy?.customHosts)) {
    customHosts = uniqueSortedHosts([...DEFAULT_TELEMETRY_HOSTS, ...legacy.customHosts]);
  } else {
    customHosts = [...DEFAULT_TELEMETRY_HOSTS];
  }

  return {
    optionsMethod: normalizeBoolean(value?.optionsMethod, normalizeBoolean(legacy?.optionsMethod, false)),
    customHostsEnabled: normalizeBoolean(value?.customHostsEnabled, normalizeBoolean(legacy?.customEnabled, false)),
    customHosts,
  };
}

function getProxyById(config, proxyId) {
  if (!proxyId) {
    return null;
  }

  const proxies = config && Array.isArray(config.proxies) ? config.proxies : [];
  return proxies.find((proxy) => proxy.id === proxyId) || null;
}

export function getAssignedProxyId(config, cookieStoreId) {
  return normalizeProxyId(config?.containerSettings?.[cookieStoreId]?.proxyId);
}

export function resolveProxyAssignment(config, cookieStoreId) {
  const proxyId = getAssignedProxyId(config, cookieStoreId);
  if (!proxyId) {
    return {
      status: "absent",
      proxyId: "",
      proxy: null,
      proxyStatus: null,
      isBlocking: false,
      displayName: "Direct",
      reason: "",
    };
  }

  const proxy = getProxyById(config, proxyId);
  if (!proxy) {
    return {
      status: "invalid-reference",
      proxyId,
      proxy: null,
      proxyStatus: null,
      isBlocking: true,
      displayName: proxyId,
      reason:
        "This container still references a proxy that no longer exists. Requests are blocked until you remove or replace it.",
    };
  }

  const proxyStatus = getProxyStatus(proxy);
  if (!proxyStatus.isActivable) {
    return {
      status: "invalid-reference",
      proxyId,
      proxy,
      proxyStatus,
      isBlocking: true,
      displayName: getProxyDisplayName(proxy),
      reason:
        "This container is assigned to a draft proxy. Requests are blocked until that proxy is completed or removed.",
    };
  }

  return {
    status: "valid",
    proxyId,
    proxy,
    proxyStatus,
    isBlocking: false,
    displayName: getProxyDisplayName(proxy),
    reason: "",
  };
}

export function getEffectiveProxy(config, cookieStoreId) {
  const assignment = resolveProxyAssignment(config, cookieStoreId);
  return assignment.status === "valid" ? assignment.proxy : null;
}

export function supportsProxyAuth(proxy) {
  return proxy && (proxy.type === "http" || proxy.type === "https");
}

export function asProxyRequestInfo(proxy) {
  if (!isUsableProxy(proxy)) {
    return null;
  }

  const proxyTypePolicy = getProxyTypePolicy(proxy.type);

  const result = {
    type: proxyTypePolicy.firefoxType,
    host: proxy.host,
    port: proxy.port,
  };

  if (proxyTypePolicy.socksFamily) {
    result.proxyDNS = normalizeProxyDNS(proxy.type, proxy.proxyDNS);
  }

  return result;
}

export function getProxyDisplayName(proxy) {
  if (!proxy) {
    return "Direct";
  }

  return proxy.title || `${proxy.type}://${proxy.host}:${proxy.port}`;
}

export function getProxyTypeLabel(type) {
  switch (type) {
    case "http":
      return "HTTP";
    case "https":
      return "HTTPS";
    case "socks":
      return "SOCKS5";
    case "socks4":
      return "SOCKS4";
    case "socks4a":
      return "SOCKS4a";
    default:
      return "Proxy";
  }
}

export function getProxyEndpointLabel(proxy) {
  if (!proxy) {
    return "";
  }

  const protocol = proxy.type === "socks" ? "socks5" : proxy.type;
  return `${protocol}://${proxy.host}:${proxy.port}`;
}

export function compileBypassMatcher({ customHostsEnabled, customHosts, optionsMethod }) {
  const rules = new Set(customHostsEnabled ? customHosts : []);
  return {
    hasMatchers: optionsMethod || rules.size > 0,
    matches(method, host) {
      return (optionsMethod && method === "OPTIONS") ||
        hostMatchesCompiledNormalizedHost(host, rules);
    },
  };
}

export function compileProxyPlan(proxy) {
  if (!isUsableProxy(proxy)) {
    return null;
  }

  const bypassMatcher = compileBypassMatcher(proxy.bypass);
  const authCredentials =
    supportsProxyAuth(proxy) && (proxy.username || proxy.password)
      ? {
          username: proxy.username || "",
          password: proxy.password || "",
        }
      : null;

  return {
    proxyId: proxy.id,
    type: proxy.type,
    host: proxy.host,
    port: proxy.port,
    requestInfo: asProxyRequestInfo(proxy),
    bypassMatcher,
    doNotProxyLocal: proxy.doNotProxyLocal,
    authCredentials,
    requiresRequestTarget: proxy.doNotProxyLocal || bypassMatcher.hasMatchers,
  };
}

export function compileProxyRuntime(config) {
  const compiledProxyPlanByProxyId = new Map();
  const proxyRuntime = {
    planByContainerId: {},
    invalidAssignmentByContainerId: {},
    proxiedContainerIds: [],
    blockedContainerIds: [],
    hasAnyAssignments: false,
    hasAnyInvalidAssignments: false,
    hasAnyAuthAssignments: false,
  };
  let hasAnyAuthProxyAssignments = false;

  Object.keys(config.containerSettings).forEach((cookieStoreId) => {
    const assignment = resolveProxyAssignment(config, cookieStoreId);
    const proxy = assignment.proxy;

    if (assignment.status === "valid" && proxy) {
      if (!compiledProxyPlanByProxyId.has(proxy.id)) {
        compiledProxyPlanByProxyId.set(proxy.id, compileProxyPlan(proxy));
      }

      const proxyPlan = compiledProxyPlanByProxyId.get(proxy.id);
      if (proxyPlan) {
        proxyRuntime.planByContainerId[cookieStoreId] = proxyPlan;
        proxyRuntime.proxiedContainerIds.push(cookieStoreId);

        if (proxyPlan.authCredentials) {
          hasAnyAuthProxyAssignments = true;
        }
      }
    } else if (assignment.status === "invalid-reference") {
      proxyRuntime.invalidAssignmentByContainerId[cookieStoreId] = {
        proxyId: assignment.proxyId,
        displayName: assignment.displayName,
        reason: assignment.reason,
      };
      proxyRuntime.blockedContainerIds.push(cookieStoreId);
    }
  });

  proxyRuntime.hasAnyAssignments = proxyRuntime.proxiedContainerIds.length > 0;
  proxyRuntime.hasAnyInvalidAssignments =
    proxyRuntime.blockedContainerIds.length > 0;
  proxyRuntime.hasAnyAuthAssignments = hasAnyAuthProxyAssignments;
  return proxyRuntime;
}

export function resolveCompiledProxyRoute(proxyRuntime, context) {
  if (!proxyRuntime || !context || !context.cookieStoreId) {
    return { kind: "blocked", context, reason: "missing-container" };
  }

  if (
    Object.prototype.hasOwnProperty.call(
      proxyRuntime.invalidAssignmentByContainerId,
      context.cookieStoreId,
    )
  ) {
    return { kind: "blocked", context, reason: "invalid-proxy" };
  }

  const plan = proxyRuntime.planByContainerId[context.cookieStoreId];
  if (!plan) {
    return { kind: "direct", context, reason: "unassigned" };
  }

  if (!plan.requiresRequestTarget) {
    return { kind: "proxy", context, plan, reason: "" };
  }

  ensureRequestTarget(context);
  if (!context.target) {
    return { kind: "blocked", context, reason: "invalid-target" };
  }

  if (
    plan.bypassMatcher.matches(
      context.method,
      context.normalizedHost,
    )
  ) {
    return {
      kind: "direct",
      context,
      plan,
      reason: context.method === "OPTIONS" ? "options-method" : "custom-host",
    };
  }

  if (plan.doNotProxyLocal && context.isLoopback) {
    return { kind: "direct", context, plan, reason: "local-host" };
  }

  return { kind: "proxy", context, plan, reason: "" };
}
