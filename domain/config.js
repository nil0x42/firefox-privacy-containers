import { compileShortcutRuntime } from "./containers.js";
import { compileHeaderRuntime, isValidHeaderValue, normalizeHeaderEntries } from "./headers.js";
import { compileHostRuleRuntime, normalizeHostRules } from "./host-rules.js";
import {
  compileProxyRuntime,
  normalizeProxy,
  normalizeProxyId,
  normalizeProxyTitleKey,
} from "./proxies.js";
import { isRecord, normalizeBoolean, normalizeText } from "./values.js";

export const CONFIG_KEY = "config";
export const CONFIG_SCHEMA_VERSION = 4;

export function createDefaultContainerSetting() {
  return {
    proxyId: "",
    headers: [],
    pwnFoxColorEnabled: false,
  };
}

function normalizeContainerSetting(setting) {
  const source = setting && typeof setting === "object" ? setting : {};
  return {
    proxyId: normalizeProxyId(source.proxyId),
    headers: normalizeHeaderEntries(source.headers, "container-header"),
    pwnFoxColorEnabled: normalizeBoolean(source.pwnFoxColorEnabled, false),
  };
}

function hasContainerSettingData(setting) {
  return Boolean(
    setting.proxyId || setting.headers.length || setting.pwnFoxColorEnabled,
  );
}

function normalizeContainerSettings(value) {
  const source = value && typeof value === "object" ? value : {};
  const result = {};

  Object.keys(source).forEach((cookieStoreId) => {
    const normalizedCookieStoreId = normalizeText(cookieStoreId);
    if (!normalizedCookieStoreId) {
      return;
    }

    const setting = normalizeContainerSetting(source[cookieStoreId]);
    if (hasContainerSettingData(setting)) {
      result[normalizedCookieStoreId] = setting;
    }
  });

  return result;
}

export function createDefaultConfig() {
  return {
    proxies: [],
    containerSettings: {},
    hostRules: [],
    globalHeaders: [],
  };
}

export function normalizeConfig(raw) {
  const proxies = Array.isArray(raw?.proxies) ? raw.proxies : [];
  return {
    proxies: proxies.map((proxy, index) =>
      normalizeProxy(proxy, `proxy-${index + 1}`, raw.bypass),
    ),
    containerSettings: normalizeContainerSettings(raw?.containerSettings),
    hostRules: normalizeHostRules(raw?.hostRules),
    globalHeaders: normalizeHeaderEntries(raw?.globalHeaders, "global-header"),
  };
}

export function validateConfig(config) {
  const normalized = normalizeConfig(config);
  const errors = [];
  const proxyIds = new Set();
  const proxyTitles = new Set();
  const hostRuleIds = new Set();

  function validateHeaderValues(headers, label) {
    if (!Array.isArray(headers)) {
      return;
    }

    headers.forEach((header, index) => {
      if (!isValidHeaderValue(header && header.value)) {
        errors.push(
          `${label} header ${index + 1} contains invalid control characters.`,
        );
      }
    });
  }

  const rawConfig = config && typeof config === "object" ? config : {};
  validateHeaderValues(rawConfig.globalHeaders, "Global");
  if (
    rawConfig.containerSettings &&
    typeof rawConfig.containerSettings === "object"
  ) {
    Object.entries(rawConfig.containerSettings).forEach(
      ([cookieStoreId, setting]) => {
        validateHeaderValues(
          setting && setting.headers,
          `Container ${cookieStoreId}`,
        );
      },
    );
  }

  // Blank cards are valid drafts. Their identities must still be unique.
  normalized.proxies.forEach((proxy) => {
    if (proxyIds.has(proxy.id)) {
      errors.push(`Duplicate proxy id: ${proxy.id}`);
    } else {
      proxyIds.add(proxy.id);
    }

    if (proxy.title) {
      const normalizedTitle = normalizeProxyTitleKey(proxy.title);
      if (proxyTitles.has(normalizedTitle)) {
        errors.push(`Duplicate proxy title: ${proxy.title}`);
      } else {
        proxyTitles.add(normalizedTitle);
      }
    }
  });

  normalized.hostRules.forEach((rule) => {
    if (hostRuleIds.has(rule.id)) {
      errors.push(`Duplicate host rule id: ${rule.id}`);
    } else {
      hostRuleIds.add(rule.id);
    }
  });

  return {
    config: normalized,
    errors,
    valid: errors.length === 0,
  };
}

export function getContainerSetting(config, cookieStoreId) {
  const settings =
    config && config.containerSettings && typeof config.containerSettings === "object"
      ? config.containerSettings
      : {};

  return normalizeContainerSetting(settings[cookieStoreId]);
}

export function compileRuntime(config, containers) {
  const normalized = normalizeConfig(config);
  return {
    proxyRuntime: compileProxyRuntime(normalized),
    headerRuntime: compileHeaderRuntime(normalized, containers),
    hostRuleRuntime: compileHostRuleRuntime(normalized),
    shortcutRuntime: compileShortcutRuntime(containers),
  };
}

export function cleanupRemovedContainer(config, cookieStoreId) {
  const normalized = normalizeConfig(config);
  delete normalized.containerSettings[cookieStoreId];
  return normalized;
}

export function cleanupRemovedProxy(config, proxyId) {
  const normalized = normalizeConfig(config);
  normalized.proxies = normalized.proxies.filter((proxy) => proxy.id !== proxyId);

  Object.keys(normalized.containerSettings).forEach((cookieStoreId) => {
    if (normalized.containerSettings[cookieStoreId].proxyId === proxyId) {
      const setting = normalized.containerSettings[cookieStoreId];
      setting.proxyId = "";
      if (!hasContainerSettingData(setting)) delete normalized.containerSettings[cookieStoreId];
    }
  });

  return normalized;
}

export function createConfigMeta(meta) {
  return {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    revision: Number.isInteger(meta?.revision) && meta.revision >= 0
      ? meta.revision
      : 0,
    updatedAt: normalizeText(meta?.updatedAt),
    writer: normalizeText(meta?.writer),
  };
}

export function createConfigBundle(config, meta) {
  return { meta: createConfigMeta(meta), config: normalizeConfig(config) };
}

export function isConfigBundle(value) {
  return Boolean(
    isRecord(value) && isRecord(value.meta) && isRecord(value.config),
  );
}

function createConfigError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function normalizeConfigBundle(value) {
  if (!isRecord(value)) {
    throw createConfigError(
      "CONFIG_INVALID",
      "The stored configuration is not a valid object.",
    );
  }

  const hasEnvelopeFields =
    Object.hasOwn(value, "meta") || Object.hasOwn(value, "config");
  if (hasEnvelopeFields && !isConfigBundle(value)) {
    throw createConfigError(
      "CONFIG_INVALID",
      "The stored configuration envelope is incomplete or invalid.",
    );
  }

  if (hasEnvelopeFields) {
    const schemaVersion = value.meta.schemaVersion;
    if (
      schemaVersion !== undefined &&
      (!Number.isInteger(schemaVersion) || schemaVersion < 0)
    ) {
      throw createConfigError(
        "CONFIG_INVALID",
        "The stored configuration has an invalid schema version.",
      );
    }
    if (schemaVersion > CONFIG_SCHEMA_VERSION) {
      throw createConfigError(
        "CONFIG_VERSION_UNSUPPORTED",
        `Configuration schema ${schemaVersion} is newer than supported schema ${CONFIG_SCHEMA_VERSION}.`,
      );
    }
    return createConfigBundle(value.config, value.meta);
  }

  return createConfigBundle(value, {});
}
