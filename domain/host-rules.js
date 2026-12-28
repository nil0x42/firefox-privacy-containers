import {
  FIREFOX_DEFAULT_CONTAINER,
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
  const isComplete = normalizeHostRulePatterns(rule?.patterns).length > 0;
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

export function compileHostPattern(pattern) {
  const normalizedPattern = normalizeHostPattern(pattern);
  if (!normalizedPattern) {
    return null;
  }

  if (!normalizedPattern.includes("*")) {
    return {
      pattern: normalizedPattern,
      hasWildcard: false,
      matchesNormalizedHost(normalizedHost) {
        return normalizedHost === normalizedPattern;
      },
      matches(host) {
        return this.matchesNormalizedHost(normalizeHostRule(host));
      },
    };
  }

  const parts = normalizedPattern.split("*");
  const startsWithWildcard = normalizedPattern.startsWith("*");
  const endsWithWildcard = normalizedPattern.endsWith("*");

  return {
    pattern: normalizedPattern,
    hasWildcard: true,
    parts: parts.slice(),
    startsWithWildcard,
    endsWithWildcard,
    matchesNormalizedHost(normalizedHost) {
      if (!normalizedHost) {
        return false;
      }

      if (
        !startsWithWildcard &&
        parts[0] &&
        !normalizedHost.startsWith(parts[0])
      ) {
        return false;
      }

      if (
        !endsWithWildcard &&
        parts[parts.length - 1] &&
        !normalizedHost.endsWith(parts[parts.length - 1])
      ) {
        return false;
      }

      let position = 0;

      for (let index = 0; index < parts.length; index += 1) {
        const part = parts[index];
        if (!part) {
          continue;
        }

        const matchIndex = normalizedHost.indexOf(part, position);
        if (matchIndex === -1) {
          return false;
        }

        if (index === 0 && !startsWithWildcard && matchIndex !== 0) {
          return false;
        }

        position = matchIndex + part.length;
      }

      return true;
    },
    matches(host) {
      return this.matchesNormalizedHost(normalizeHostRule(host));
    },
  };
}

export function compileHostRulePlan(rule) {
  const normalized = normalizeHostRuleCard(rule);
  const compiledPatterns = [];
  const exactPatterns = [];
  const wildcardPatterns = [];

  normalized.patterns.forEach((pattern) => {
    const compiledPattern = compileHostPattern(pattern);
    if (!compiledPattern) {
      return;
    }

    compiledPatterns.push(compiledPattern);
    if (compiledPattern.hasWildcard) {
      wildcardPatterns.push(compiledPattern);
    } else {
      exactPatterns.push(compiledPattern.pattern);
    }
  });

  const exactPatternsSet = new Set(exactPatterns);
  const exceptionSet = new Set(normalized.exceptions);
  const defaultDecision = normalized.mode === "blacklist" ? "block" : "allow";

  return {
    id: normalized.id,
    name: normalized.name,
    enabled: normalized.enabled,
    mode: normalized.mode,
    compiledPatterns,
    exactPatterns,
    exactPatternsSet,
    wildcardPatterns,
    exceptionSet,
    defaultDecision,
    allowedContainerIdsForBlockedPage:
      normalized.mode === "blacklist" ? normalized.exceptions.slice() : [],
    matchesHost(host) {
      return this.matchesNormalizedHost(normalizeHostRule(host));
    },
    matchesNormalizedHost(normalizedHost) {
      if (!normalizedHost || !compiledPatterns.length) {
        return false;
      }

      if (exactPatternsSet.has(normalizedHost)) {
        return true;
      }

      for (let index = 0; index < wildcardPatterns.length; index += 1) {
        if (wildcardPatterns[index].matchesNormalizedHost(normalizedHost)) {
          return true;
        }
      }

      return false;
    },
    decideForContainer(cookieStoreId) {
      const effectiveCookieStoreId =
        normalizeText(cookieStoreId) || FIREFOX_DEFAULT_CONTAINER;
      if (!exceptionSet.has(effectiveCookieStoreId)) {
        return defaultDecision;
      }

      return defaultDecision === "block" ? "allow" : "block";
    },
  };
}

function hostPatternsObviouslyOverlap(compiledPatternA, compiledPatternB) {
  if (!compiledPatternA || !compiledPatternB) {
    return false;
  }

  if (compiledPatternA.pattern === compiledPatternB.pattern) {
    return true;
  }

  if (!compiledPatternA.hasWildcard && compiledPatternB.hasWildcard) {
    return compiledPatternB.matchesNormalizedHost(compiledPatternA.pattern);
  }

  if (compiledPatternA.hasWildcard && !compiledPatternB.hasWildcard) {
    return compiledPatternA.matchesNormalizedHost(compiledPatternB.pattern);
  }

  return false;
}

export function detectPossibleHostRuleOverlapIds(hostRules) {
  const activeRules = normalizeHostRules(hostRules).filter(
    (rule) => rule.enabled && rule.patterns.length,
  );
  const overlapIds = new Set();
  const compiledEntries = activeRules.map((rule) => ({
    rule,
    compiledPatterns: rule.patterns
      .map((pattern) => compileHostPattern(pattern))
      .filter(Boolean),
  }));

  for (let leftIndex = 0; leftIndex < compiledEntries.length; leftIndex += 1) {
    const left = compiledEntries[leftIndex];

    for (
      let rightIndex = leftIndex + 1;
      rightIndex < compiledEntries.length;
      rightIndex += 1
    ) {
      const right = compiledEntries[rightIndex];
      const overlaps = left.compiledPatterns.some((leftPattern) =>
        right.compiledPatterns.some((rightPattern) =>
          hostPatternsObviouslyOverlap(leftPattern, rightPattern),
        ),
      );

      if (!overlaps) {
        continue;
      }

      overlapIds.add(left.rule.id);
      overlapIds.add(right.rule.id);
    }
  }

  return overlapIds;
}

function getWildcardPatternRequiredSuffix(compiledPattern) {
  if (
    !compiledPattern ||
    !compiledPattern.hasWildcard ||
    compiledPattern.endsWithWildcard
  ) {
    return "";
  }

  for (let index = compiledPattern.parts.length - 1; index >= 0; index -= 1) {
    if (compiledPattern.parts[index]) {
      return compiledPattern.parts[index];
    }
  }

  return "";
}

function createWildcardPatternTrieNode() {
  return {
    children: null,
    entries: null,
    minEntryIndex: Infinity,
  };
}

function addWildcardPatternEntryToSuffixTrie(rootNode, requiredSuffix, entry) {
  let node = rootNode;

  for (let index = requiredSuffix.length - 1; index >= 0; index -= 1) {
    const character = requiredSuffix[index];
    if (!node.children) {
      node.children = Object.create(null);
    }

    if (!node.children[character]) {
      node.children[character] = createWildcardPatternTrieNode();
    }

    node = node.children[character];
  }

  if (!node.entries) {
    node.entries = [];
  }

  node.entries.push(entry);
  if (entry.index < node.minEntryIndex) {
    node.minEntryIndex = entry.index;
  }
}

function findFirstMatchingWildcardEntry(entries, normalizedHost, winningIndex) {
  if (!Array.isArray(entries) || !entries.length || entries[0].index >= winningIndex) {
    return null;
  }

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry.index >= winningIndex) {
      break;
    }

    if (entry.pattern.matchesNormalizedHost(normalizedHost)) {
      return entry;
    }
  }

  return null;
}

function findFirstMatchingWildcardEntryFromSuffixTrie(
  rootNode,
  normalizedHost,
  winningIndex,
) {
  if (!rootNode || !normalizedHost) {
    return null;
  }

  let node = rootNode;
  let firstEntry = null;
  let firstIndex = winningIndex;

  for (let index = normalizedHost.length - 1; index >= 0; index -= 1) {
    if (!node.children) {
      break;
    }

    node = node.children[normalizedHost[index]];
    if (!node) {
      break;
    }

    if (node.minEntryIndex >= firstIndex) {
      continue;
    }

    const matchingEntry = findFirstMatchingWildcardEntry(
      node.entries,
      normalizedHost,
      firstIndex,
    );
    if (!matchingEntry) {
      continue;
    }

    firstEntry = matchingEntry;
    firstIndex = matchingEntry.index;
    if (firstIndex === 0) {
      break;
    }
  }

  return firstEntry;
}

export function getHostRuleDecisionForNormalizedHost(
  hostRuleRuntime,
  normalizedHost,
  cookieStoreId,
) {
  if (!hostRuleRuntime || !normalizedHost || !hostRuleRuntime.hasAnyEnabledRules) {
    return null;
  }

  const orderedPlans = hostRuleRuntime.orderedHostRulePlans;
  const effectiveCookieStoreId = getEffectiveCookieStoreId(cookieStoreId);
  let winningPlan = null;
  let winningIndex = Infinity;

  if (hostRuleRuntime.exactPlanIndexByHost.has(normalizedHost)) {
    winningIndex = hostRuleRuntime.exactPlanIndexByHost.get(normalizedHost);
    winningPlan = orderedPlans[winningIndex] || null;
  }

  const suffixTrieMatch = findFirstMatchingWildcardEntryFromSuffixTrie(
    hostRuleRuntime.suffixWildcardPatternTrieRoot,
    normalizedHost,
    winningIndex,
  );
  if (suffixTrieMatch) {
    winningIndex = suffixTrieMatch.index;
    winningPlan = suffixTrieMatch.plan;
  }

  const fallbackMatch = findFirstMatchingWildcardEntry(
    hostRuleRuntime.fallbackWildcardPatternEntries,
    normalizedHost,
    winningIndex,
  );
  if (fallbackMatch) {
    winningIndex = fallbackMatch.index;
    winningPlan = fallbackMatch.plan;
  }

  if (!winningPlan) {
    return null;
  }

  const winningDecision = winningPlan.decideForContainer(effectiveCookieStoreId);

  return {
    host: normalizedHost,
    cookieStoreId: effectiveCookieStoreId,
    ruleId: winningPlan.id,
    ruleName: winningPlan.name,
    mode: winningPlan.mode,
    decision: winningDecision,
    allowedContainerIdsForBlockedPage:
      winningPlan.allowedContainerIdsForBlockedPage,
    plan: winningPlan,
  };
}

export function getHostRuleDecision(hostRuleRuntime, host, cookieStoreId) {
  return getHostRuleDecisionForNormalizedHost(
    hostRuleRuntime,
    normalizeHostRule(host),
    cookieStoreId,
  );
}

export function compileHostRuleRuntime(config) {
  const hostRuleRuntime = {
    orderedHostRulePlans: [],
    exactPlanIndexByHost: new Map(),
    suffixWildcardPatternTrieRoot: createWildcardPatternTrieNode(),
    fallbackWildcardPatternEntries: [],
    hasAnyRules: config.hostRules.length > 0,
    hasAnyEnabledRules: false,
  };

  config.hostRules.forEach((rule) => {
    if (!rule.enabled || !rule.patterns.length) {
      return;
    }

    const plan = compileHostRulePlan(rule);
    if (!plan.compiledPatterns.length) {
      return;
    }

    const index = hostRuleRuntime.orderedHostRulePlans.length;
    hostRuleRuntime.orderedHostRulePlans.push(plan);
    plan.exactPatterns.forEach((pattern) => {
      if (!hostRuleRuntime.exactPlanIndexByHost.has(pattern)) {
        hostRuleRuntime.exactPlanIndexByHost.set(pattern, index);
      }
    });
    plan.wildcardPatterns.forEach((pattern) => {
      const entry = { plan, index, pattern };
      const requiredSuffix = getWildcardPatternRequiredSuffix(pattern);

      if (!requiredSuffix) {
        hostRuleRuntime.fallbackWildcardPatternEntries.push(entry);
        return;
      }

      addWildcardPatternEntryToSuffixTrie(
        hostRuleRuntime.suffixWildcardPatternTrieRoot,
        requiredSuffix,
        entry,
      );
    });
  });

  hostRuleRuntime.hasAnyEnabledRules =
    hostRuleRuntime.orderedHostRulePlans.length > 0;
  return hostRuleRuntime;
}

export function getDependentHostRuleNames(config, cookieStoreId) {
  if (!cookieStoreId) {
    return [];
  }

  return normalizeHostRules(config?.hostRules)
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
