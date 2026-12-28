import {
  getContainerSlots,
  getDuplicateLiveContainerGroups,
} from "./containers.js";
import { getEffectiveCookieStoreId, normalizeHostRule } from "./hosts.js";
import { createId } from "./ids.js";
import { normalizeBoolean, normalizeText } from "./values.js";

export const HOST_RULE_MODES = Object.freeze(["blacklist", "whitelist"]);

export function normalizeHostRuleName(value) {
  return normalizeText(value);
}

function normalizeHostRuleEnabled(value) {
  return normalizeBoolean(value, true);
}

function normalizeHostRuleMode(value) {
  const mode = normalizeText(value).toLowerCase();
  return HOST_RULE_MODES.includes(mode) ? mode : "blacklist";
}

export function createHostRuleId() {
  return createId("host-rule");
}

function validateHostPattern(value) {
  const text = normalizeText(value).toLowerCase();
  if (!text) {
    return {
      pattern: "",
      error: "Host pattern is required",
    };
  }

  if (text.includes("://")) {
    return {
      pattern: "",
      error: "Scheme is not allowed",
    };
  }

  if (/[/?#]/.test(text)) {
    return {
      pattern: "",
      error: "Path and query are not allowed",
    };
  }

  if (text.includes("@")) {
    return {
      pattern: "",
      error: "User info is not allowed",
    };
  }

  if (/\s/.test(text)) {
    return {
      pattern: "",
      error: "Whitespace is not allowed",
    };
  }

  if (text.startsWith(".")) {
    return {
      pattern: "",
      error: "Host pattern cannot start with a dot",
    };
  }

  if (text.includes("*")) {
    if (
      text.includes("[") ||
      text.includes("]") ||
      text.includes(":")
    ) {
      return {
        pattern: "",
        error: "Ports and IPv6 are not supported in host globs",
      };
    }

    if (
      text.endsWith(".") ||
      text.includes("..") ||
      !/[a-z0-9]/.test(text) ||
      !/^[a-z0-9.*-]+$/.test(text)
    ) {
      return {
        pattern: "",
        error: "Host glob format is invalid",
      };
    }

    return {
      pattern: text,
      error: "",
    };
  }

  if ((text.match(/:/g) || []).length === 1 && !text.startsWith("[")) {
    return {
      pattern: "",
      error: "Port is not allowed",
    };
  }

  const normalized = normalizeHostRule(text);
  if (!normalized || normalized.includes("*")) {
    return {
      pattern: "",
      error: "Hostname is invalid",
    };
  }

  return {
    pattern: normalized,
    error: "",
  };
}

function normalizeHostPattern(value) {
  return validateHostPattern(value).pattern;
}

export function parseHostPatternLines(text) {
  const input = String(text || "");
  const patterns = [];
  const errors = [];
  const seen = new Set();

  input.split(/\r?\n/).forEach((rawLine, lineIndex) => {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      return;
    }

    const validation = validateHostPattern(trimmed);
    if (!validation.pattern) {
      errors.push({
        line: lineIndex + 1,
        message: validation.error,
      });
      return;
    }

    if (seen.has(validation.pattern)) {
      return;
    }

    seen.add(validation.pattern);
    patterns.push(validation.pattern);
  });

  return {
    patterns,
    errors,
    valid: errors.length === 0,
  };
}

export function normalizeHostRulePatterns(value) {
  if (typeof value === "string") return parseHostPatternLines(value).patterns;
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(normalizeHostPattern).filter(Boolean))];
}

export function normalizeHostRuleExceptions(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(normalizeText).filter(Boolean))];
}

export function normalizeHostRuleCard(rule, fallbackId) {
  const source = rule && typeof rule === "object" ? rule : {};
  return {
    id: normalizeText(source.id) || fallbackId || createHostRuleId(),
    name: normalizeHostRuleName(source.name),
    enabled: normalizeHostRuleEnabled(source.enabled),
    mode: normalizeHostRuleMode(source.mode),
    patterns: normalizeHostRulePatterns(source.patterns),
    exceptions: normalizeHostRuleExceptions(source.exceptions),
  };
}

export function normalizeHostRules(value) {
  const source = Array.isArray(value) ? value : [];
  return source.map((rule, index) =>
    normalizeHostRuleCard(rule, `host-rule-${index + 1}`),
  );
}

export function getHostRuleStatus(rule) {
  const enabled = normalizeHostRuleEnabled(rule?.enabled);
  const isComplete = rule.patterns.length > 0;
  return {
    status: isComplete ? "complete" : "incomplete",
    isComplete,
    isActivable: enabled && isComplete,
    reason: isComplete
      ? enabled
        ? ""
        : "This rule is saved but disabled."
      : "Add at least one host pattern to activate this rule.",
  };
}

// Index normalized rules once. Exact hosts point directly to the earliest rule.
// Globs share a reverse trie of their literal suffixes. A trailing * puts the
// pattern at the root, so all globs follow the same matching path.
export function compileHostRuleRuntime(config) {
  const exact = new Map();
  const wildcards = {};
  let count = 0;
  for (const rule of config.hostRules) {
    if (!rule.enabled || !rule.patterns.length) continue;
    const plan = {
      index: count++,
      id: rule.id,
      name: rule.name,
      mode: rule.mode,
      exceptions: new Set(rule.exceptions),
      allowedContainerIds: rule.mode === "blacklist" ? rule.exceptions.slice() : [],
    };
    for (const pattern of rule.patterns) {
      if (!pattern.includes("*")) {
        if (!exact.has(pattern)) exact.set(pattern, plan);
        continue;
      }

      const parts = pattern.split("*");
      const suffix = parts.pop();
      const prefix = parts.shift();
      let node = wildcards;
      for (let i = suffix.length - 1; i >= 0; i--) {
        node.children ??= Object.create(null);
        node.children[suffix[i]] ??= {};
        node = node.children[suffix[i]];
      }
      node.entries ??= [];
      node.entries.push({ plan, prefix, parts });
    }
  }
  return { exact, wildcards, hasAnyEnabledRules: count > 0 };
}

function matchesBeforeSuffix(host, suffixStart, { prefix, parts }) {
  if (!host.startsWith(prefix)) return false;
  let offset = prefix.length;
  for (const part of parts) {
    const index = host.indexOf(part, offset);
    if (index < 0) return false;
    offset = index + part.length;
  }
  // Literals on either side of * cannot consume the same characters.
  return offset <= suffixStart;
}

function firstMatchingRule({ exact, wildcards }, host) {
  let winner = exact.get(host);
  let node = wildcards;
  for (let end = host.length; node && winner?.index !== 0; end--) {
    if (node.entries) {
      for (const entry of node.entries) {
        if (winner && entry.plan.index >= winner.index) break;
        if (matchesBeforeSuffix(host, end, entry)) {
          winner = entry.plan;
          break;
        }
      }
    }
    if (!end) break;
    node = node.children?.[host[end - 1]];
  }
  return winner;
}

export function getHostRuleDecisionForNormalizedHost(runtime, host, cookieStoreId) {
  if (!host || !runtime?.hasAnyEnabledRules) return null;
  const rule = firstMatchingRule(runtime, host);
  if (!rule) return null;

  const id = getEffectiveCookieStoreId(cookieStoreId);
  const exception = rule.exceptions.has(id);
  const blocked = rule.mode === "blacklist" ? !exception : exception;
  return {
    host,
    cookieStoreId: id,
    ruleId: rule.id,
    ruleName: rule.name,
    mode: rule.mode,
    decision: blocked ? "block" : "allow",
    allowedContainerIdsForBlockedPage: rule.allowedContainerIds,
  };
}

export function getDependentHostRuleNames(config, cookieStoreId) {
  if (!cookieStoreId) {
    return [];
  }

  return config.hostRules
    .filter((rule) => rule.exceptions.includes(cookieStoreId))
    .map((rule, index) => rule.name || `Host Rule ${index + 1}`);
}

export function getContainerIntegrityReport(config, containers) {
  const duplicateNameGroups = getDuplicateLiveContainerGroups(containers);
  const ambiguousContainerIds = duplicateNameGroups.flatMap((group) =>
    group.containers.map((container) => container.cookieStoreId),
  );
  const ambiguous = new Set(ambiguousContainerIds);
  const known = new Set(getContainerSlots(containers).map((slot) => slot.cookieStoreId));
  const missingHostRuleRefs = [];
  const ambiguousHostRuleRefs = [];

  config.hostRules.forEach((rule, index) => {
    const ruleName = rule.name || `Host Rule ${index + 1}`;
    const missingCookieStoreIds = rule.exceptions.filter((id) => !known.has(id));
    const ambiguousCookieStoreIds = rule.exceptions.filter((id) => ambiguous.has(id));
    if (missingCookieStoreIds.length) {
      missingHostRuleRefs.push({ ruleId: rule.id, ruleName, missingCookieStoreIds });
    }
    if (ambiguousCookieStoreIds.length) {
      ambiguousHostRuleRefs.push({ ruleId: rule.id, ruleName, ambiguousCookieStoreIds });
    }
  });

  return { duplicateNameGroups, ambiguousContainerIds, missingHostRuleRefs, ambiguousHostRuleRefs };
}
