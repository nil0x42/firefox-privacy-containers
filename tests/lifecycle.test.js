import assert from "node:assert/strict";
import test from "node:test";
import { createConfigService } from "../background/config-service.js";
import { createContainerCache } from "../background/container-cache.js";
import { createLifecycleController } from "../background/lifecycle.js";
import { createRuntimeManager } from "../background/runtime-manager.js";
import { createBackgroundState } from "../background/state.js";

test("removal waits for pending saves and updates the header plan only once", async () => {
  const cookieStoreId = "firefox-container-1";
  const state = createBackgroundState();
  const containerCache = createContainerCache({ state });
  containerCache.setContainerCache([{ cookieStoreId, color: "red" }]);
  const runtimeManager = createRuntimeManager({ state });
  const local = { get: async () => ({}), set: async () => {} };
  const configService = createConfigService({
    browser: { storage: { local } },
    prepareChange: runtimeManager.prepareConfigChange,
  });
  let refreshes = 0;
  let descriptions = 0;
  const lifecycle = createLifecycleController({
    configService, containerCache, state,
    runtimeManager: { refreshHeaders: () => { refreshes++; } },
    shortcuts: { refreshCommandDescriptions: () => { descriptions++; } },
  });

  await configService.initialize();
  let removing;
  local.set = async ({ config }) => {
    if (config.meta.revision === 1) {
      removing = lifecycle.handleContainerRemoved(cookieStoreId);
    }
  };
  await configService.save(0, {
    globalHeaders: [{ name: "X-Test", value: "all" }],
    containerSettings: { [cookieStoreId]: { pwnFoxColorEnabled: true } },
  });
  await removing;
  const { config, meta } = await configService.getBundle();
  assert.strictEqual(meta.revision, 2);
  assert.strictEqual(config.containerSettings[cookieStoreId], undefined);
  assert.strictEqual(state.runtime.headerRuntime.planByContainerId[cookieStoreId], undefined);
  assert.strictEqual(refreshes, 0);
  assert.strictEqual(descriptions, 1);
});
