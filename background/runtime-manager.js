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

  return { proxy, headers, hostRules: differs(previous.hostRules, next.hostRules) };
}

export function compileRuntime(
  config,
  containersById = new Map(),
  parts = { proxy: true, headers: true, hostRules: true },
) {
  const runtime = {};
  if (parts.proxy) runtime.proxyRuntime = compileProxyRuntime(config);
  if (parts.headers) runtime.headerRuntime = compileHeaderRuntime(config, containersById);
  if (parts.hostRules) runtime.hostRuleRuntime = compileHostRuleRuntime(config);
  return runtime;
}

export function createRuntimeManager({ state, badges }) {
  function refreshHeaders() {
    state.runtime.headerRuntime = compileHeaderRuntime(state.config, state.containersById);
  }

  function rebuildRuntime() {
    state.runtime = compileRuntime(state.config, state.containersById);
    state.routingReady = true;
  }

  function prepareConfigChange(bundle) {
    const parts = changedParts(state.config, bundle.config);
    const previous = state.runtime;
    const containers = state.containersById;
    const updates = compileRuntime(bundle.config, containers, parts);

    // Compile before storage is written, then switch config and routing together.
    return {
      commit() {
        if (parts.headers && containers !== state.containersById) {
          updates.headerRuntime = compileHeaderRuntime(bundle.config, state.containersById);
        }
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

  return { prepareConfigChange, rebuildRuntime, refreshHeaders };
}
