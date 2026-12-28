import { compileShortcutRuntime } from "../domain/containers.js";
import { compileHeaderRuntime } from "../domain/headers.js";
import { compileHostRuleRuntime } from "../domain/host-rules.js";
import { compileProxyRuntime } from "../domain/proxies.js";

// Both configurations come from the config service and are already normalized.
function changedParts(previous, next) {
  const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  let proxy = differs(previous.proxies, next.proxies);
  let headers = differs(previous.globalHeaders, next.globalHeaders);
  const ids = new Set([
    ...Object.keys(previous.containerSettings),
    ...Object.keys(next.containerSettings),
  ]);

  for (const id of ids) {
    const before = previous.containerSettings[id];
    const after = next.containerSettings[id];
    proxy ||= (before?.proxyId || "") !== (after?.proxyId || "");
    headers ||= Boolean(before?.pwnFoxColorEnabled) !== Boolean(after?.pwnFoxColorEnabled)
      || differs(before?.headers || [], after?.headers || []);
    if (proxy && headers) break;
  }

  const parts = [];
  if (proxy) parts.push("proxy");
  if (headers) parts.push("headers");
  if (differs(previous.hostRules, next.hostRules)) parts.push("hostRules");
  return parts;
}

export function createRuntimeManager({ state, badges }) {
  function compileRuntimeParts(config, parts) {
    const runtime = {};

    if (parts.includes("proxy")) {
      runtime.proxyRuntime = compileProxyRuntime(config);
    }
    if (parts.includes("headers")) {
      runtime.headerRuntime = compileHeaderRuntime(config, state.containers);
    }
    if (parts.includes("hostRules")) {
      runtime.hostRuleRuntime = compileHostRuleRuntime(config);
    }
    if (parts.includes("shortcuts")) {
      runtime.shortcutRuntime = compileShortcutRuntime(state.containers);
    }
    return runtime;
  }

  function refreshRuntimeParts(parts) {
    state.runtime = { ...state.runtime, ...compileRuntimeParts(state.config, parts) };
  }

  function rebuildRuntime() {
    refreshRuntimeParts(["proxy", "headers", "hostRules", "shortcuts"]);
    state.routingReady = true;
  }

  function prepareConfigChange(bundle) {
    const parts = changedParts(state.config, bundle.config);
    const previous = state.runtime;
    const updates = compileRuntimeParts(bundle.config, parts);

    // Compile before storage is written, then switch config and routing together.
    return {
      commit() {
        state.config = bundle.config;
        state.runtime = { ...state.runtime, ...updates };
      },
      reconcile() {
        if (updates.proxyRuntime) {
          return badges.updateChangedBadges(previous.proxyRuntime);
        }
      },
    };
  }

  return { prepareConfigChange, rebuildRuntime, refreshRuntimeParts };
}
