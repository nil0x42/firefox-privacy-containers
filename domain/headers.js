import { getContainerSlots } from "./containers.js";
import { createId } from "./ids.js";
import { normalizeText } from "./values.js";

export const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const INVALID_HEADER_VALUE_PATTERN = /[\0-\x08\x0a-\x1f\x7f]/;

export function normalizeHeaderName(value) {
  const name = normalizeText(value);
  return HEADER_NAME_PATTERN.test(name) ? name : "";
}

export function normalizeHeaderValue(value) {
  return value == null ? "" : String(value);
}

export function isValidHeaderValue(value) {
  return !INVALID_HEADER_VALUE_PATTERN.test(normalizeHeaderValue(value));
}

export function createHeaderId(prefix) {
  return createId(prefix || "header");
}

function normalizeHeaderEntry(entry, fallbackId) {
  const name = normalizeHeaderName(entry && entry.name);
  const value = normalizeHeaderValue(entry && entry.value);
  if (!name || !isValidHeaderValue(value)) {
    return null;
  }

  return {
    id: normalizeText(entry && entry.id) || fallbackId || createHeaderId(),
    name,
    value,
  };
}

export function normalizeHeaderEntries(value, prefix) {
  const source = Array.isArray(value) ? value : [];
  const headers = [];

  source.forEach((entry, index) => {
    const normalized = normalizeHeaderEntry(
      entry,
      `${prefix || "header"}-${index + 1}`,
    );
    if (normalized) {
      headers.push(normalized);
    }
  });

  return headers;
}

export function headersToMultilineText(headers) {
  return normalizeHeaderEntries(headers)
    .map((header) => `${header.name}: ${header.value}`)
    .join("\n");
}

export function parseHeaderLines(text, existingHeaders, prefix) {
  const input = String(text || "");
  const currentHeaders = normalizeHeaderEntries(existingHeaders, prefix);
  const headers = [];
  const errors = [];
  let headerIndex = 0;

  input.split(/\r?\n/).forEach((rawLine, lineIndex) => {
    if (!rawLine.trim()) {
      return;
    }

    const separatorIndex = rawLine.indexOf(":");
    if (separatorIndex === -1) {
      errors.push({
        line: lineIndex + 1,
        message: 'Missing ":" separator',
      });
      return;
    }

    const name = normalizeHeaderName(rawLine.slice(0, separatorIndex));
    if (!name) {
      errors.push({
        line: lineIndex + 1,
        message: "Header name is invalid",
      });
      return;
    }

    const rawValue = rawLine.slice(separatorIndex + 1);
    const value = rawValue.startsWith(" ") ? rawValue.slice(1) : rawValue;
    if (!isValidHeaderValue(value)) {
      errors.push({
        line: lineIndex + 1,
        message: "Header value contains invalid control characters",
      });
      return;
    }
    const previous = currentHeaders[headerIndex];

    headers.push({
      id: previous && previous.id ? previous.id : createHeaderId(prefix),
      name,
      value,
    });
    headerIndex += 1;
  });

  return {
    headers,
    errors,
    valid: errors.length === 0,
  };
}

export function compileHeaderPlan(globalHeaders, scopedHeaders, pwnFoxValue) {
  // A later override wins, including its position and spelling.
  const byName = new Map();
  if (pwnFoxValue) {
    byName.set("x-pwnfox-color", { name: "X-PwnFox-Color", value: pwnFoxValue });
  }
  for (const header of [...globalHeaders, ...scopedHeaders]) {
    const key = header.name.toLowerCase();
    byName.delete(key);
    byName.set(key, header);
  }
  if (!byName.size) return null;

  const headers = [];
  const indexByName = new Map();
  for (const [key, header] of byName) {
    indexByName.set(key, headers.length);
    headers.push({ ...header });
  }
  return { headers, indexByName };
}

export function mergeRequestHeaders(requestHeaders, plan) {
  const base = Array.isArray(requestHeaders) ? requestHeaders : [];
  if (!plan) return base.slice();

  // Replace only the last occurrence, preserving unrelated headers in order.
  const { headers, indexByName } = plan;
  const applied = new Array(headers.length);
  const merged = [];
  for (let i = base.length - 1; i >= 0; i--) {
    const header = base[i];
    const key = typeof header?.name === "string" ? header.name.toLowerCase() : "";
    const index = indexByName.get(key);
    if (index === undefined) {
      merged.push(header);
    } else if (!applied[index]) {
      applied[index] = true;
      const { name, value } = headers[index];
      merged.push({ ...header, name, value });
    }
  }
  merged.reverse();
  for (let i = 0; i < headers.length; i++) {
    if (!applied[i]) {
      const { name, value } = headers[i];
      merged.push({ name, value });
    }
  }
  return merged;
}

const FIREFOX_TO_PWNFOX_COLORS = {
  blue: "blue",
  turquoise: "cyan",
  cyan: "cyan",
  green: "green",
  yellow: "yellow",
  orange: "orange",
  red: "red",
  pink: "pink",
  purple: "magenta",
  violet: "magenta",
  toolbar: "gray",
  gray: "gray",
};

export function getPwnFoxColorValue(firefoxColor) {
  return FIREFOX_TO_PWNFOX_COLORS[normalizeText(firefoxColor)] || "";
}

export function compileHeaderRuntime(config, containers) {
  const colors = new Map(getContainerSlots(containers).map((slot) => [slot.cookieStoreId, slot.color]));
  const ids = new Set([...colors.keys(), ...Object.keys(config.containerSettings)]);
  const globalPlan = compileHeaderPlan(config.globalHeaders, [], "");
  const planByContainerId = {};

  for (const id of ids) {
    const setting = config.containerSettings[id];
    const color = setting?.pwnFoxColorEnabled ? getPwnFoxColorValue(colors.get(id)) : "";
    const plan = color || setting?.headers.length
      ? compileHeaderPlan(config.globalHeaders, setting.headers, color)
      : globalPlan;
    if (plan) planByContainerId[id] = plan;
  }
  return { planByContainerId };
}
