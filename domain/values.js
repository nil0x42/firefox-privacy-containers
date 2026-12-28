export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function isRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function normalizeBoolean(value, fallback) {
  if (typeof value === "boolean") {
    return value;
  }

  if (value === "true") {
    return true;
  }

  if (value === "false") {
    return false;
  }

  return fallback;
}

export function normalizeText(value) {
  return value == null ? "" : String(value).trim();
}

export function nameKey(value) {
  return normalizeText(value).toLowerCase();
}
