import assert from "node:assert/strict";
import test from "node:test";
import { createConfigBundle, createDefaultConfig } from "../domain/config.js";
import { clone } from "../domain/values.js";
import {
  createConfigDraftController,
  createOptionsState,
} from "../options/state.js";

test("serializes a newer options draft behind an in-flight save", async () => {
  const state = createOptionsState();
  const calls = [];
  let finishFirstSave;
  const firstSave = new Promise((resolve) => {
    finishFirstSave = resolve;
  });
  const controller = createConfigDraftController({
    state,
    setConflictStatus() {},
    setStatus() {},
    timerApi: globalThis,
    async saveConfigBundle(expectedRevision, config) {
      calls.push({ expectedRevision, config: clone(config) });
      if (calls.length === 1) {
        await firstSave;
      }
      return createConfigBundle(config, {
        revision: expectedRevision + 1,
      });
    },
  });

  state.config.globalHeaders = [{ id: "one", name: "X-Test", value: "1" }];
  const saving = controller.persistConfigNow();
  await Promise.resolve();

  state.config.globalHeaders[0].value = "2";
  controller.scheduleConfigSave(400, "Newer changes saved.");
  const flushing = controller.flushConfigSave();
  finishFirstSave();
  await Promise.all([saving, flushing]);

  assert.equal(calls.length, 2);
  assert.equal(calls[0].expectedRevision, 0);
  assert.equal(calls[0].config.globalHeaders[0].value, "1");
  assert.equal(calls[1].expectedRevision, 1);
  assert.equal(calls[1].config.globalHeaders[0].value, "2");
  assert.equal(state.revision, 2);
  assert.equal(state.savePromise, null);
  assert.equal(state.dirty, false);
});

test("keeps a conflicting draft dirty for an explicit reload", async () => {
  const state = createOptionsState();
  let conflictShown = false;
  const controller = createConfigDraftController({
    state,
    setStatus() {},
    setConflictStatus() {
      conflictShown = true;
      state.saveBlockedReason = "Configuration changed elsewhere.";
    },
    timerApi: globalThis,
    async saveConfigBundle() {
      const error = new Error("Conflict");
      error.code = "CONFIG_CONFLICT";
      throw error;
    },
  });

  await assert.rejects(controller.persistConfigNow(), /Conflict/);
  assert.equal(conflictShown, true);
  assert.equal(state.dirty, true);

  controller.discardPendingConfigDraft();
  controller.syncDraftWithPersistedBundle(createConfigBundle(createDefaultConfig(), { revision: 2 }));
  await controller.flushConfigSave();
  assert.equal(state.dirty, false);
  assert.equal(state.saveBlockedReason, "");
});

test("reconciles the newest remote revision received during a save", async () => {
  const state = createOptionsState();
  let finishSave;
  let remoteApplyCount = 0;
  const saveReady = new Promise((resolve) => {
    finishSave = resolve;
  });
  const controller = createConfigDraftController({
    state,
    setConflictStatus() {},
    setStatus() {},
    onRemoteBundleApplied() {
      remoteApplyCount += 1;
    },
    timerApi: globalThis,
    async saveConfigBundle(expectedRevision, config) {
      await saveReady;
      return createConfigBundle(config, {
        revision: expectedRevision + 1,
      });
    },
  });
  controller.syncDraftWithPersistedBundle(
    createConfigBundle(createDefaultConfig(), { revision: 10 }),
  );
  const saving = controller.persistConfigNow();
  await Promise.resolve();

  const remoteConfig = createDefaultConfig();
  remoteConfig.globalHeaders = [
    { id: "remote", name: "X-Remote", value: "12" },
  ];
  assert.equal(
    controller.receiveRemoteBundle(
      createConfigBundle(remoteConfig, { revision: 12 }),
    ),
    "deferred",
  );

  finishSave();
  await saving;

  assert.equal(state.revision, 12);
  assert.deepStrictEqual(state.config, remoteConfig);
  assert.equal(state.dirty, false);
  assert.equal(remoteApplyCount, 1);
});

test("blocks a newer local draft when a remote save wins concurrently", async () => {
  const state = createOptionsState();
  let finishSave;
  let conflictShown = false;
  const saveReady = new Promise((resolve) => {
    finishSave = resolve;
  });
  const controller = createConfigDraftController({
    state,
    setConflictStatus() {
      conflictShown = true;
      state.saveBlockedReason = "Configuration changed elsewhere.";
    },
    setStatus() {},
    timerApi: globalThis,
    async saveConfigBundle(expectedRevision, config) {
      await saveReady;
      return createConfigBundle(config, {
        revision: expectedRevision + 1,
      });
    },
  });
  controller.syncDraftWithPersistedBundle(
    createConfigBundle(createDefaultConfig(), { revision: 20 }),
  );
  const saving = controller.persistConfigNow();
  await Promise.resolve();

  state.config.globalHeaders = [
    { id: "local", name: "X-Local", value: "draft" },
  ];
  controller.scheduleConfigSave(400, "Newer changes saved.");
  controller.receiveRemoteBundle(
    createConfigBundle(createDefaultConfig(), { revision: 22 }),
  );

  finishSave();
  await assert.rejects(saving, /changed elsewhere/);

  assert.equal(state.revision, 22);
  assert.equal(state.config.globalHeaders[0].value, "draft");
  assert.equal(state.dirty, true);
  assert.equal(conflictShown, true);
});

test("refresh ignores stale reads and keeps a local edit separate from a newer revision", async () => {
  const state = createOptionsState();
  const controller = createConfigDraftController({
    state,
    setStatus() {},
    setConflictStatus() { state.saveBlockedReason = "Reload"; },
    timerApi: globalThis,
  });
  const bundle = (revision) => createConfigBundle(createDefaultConfig(), { revision });
  controller.syncDraftWithPersistedBundle(bundle(5));
  controller.syncDraftWithPersistedBundle(bundle(4));
  assert.equal(state.revision, 5);

  state.config.globalHeaders = [{ id: "local", name: "X-Test", value: "draft" }];
  controller.scheduleConfigSave(400);
  controller.syncDraftWithPersistedBundle(bundle(5));
  assert.equal(state.saveBlockedReason, "");
  controller.syncDraftWithPersistedBundle(bundle(6));
  await assert.rejects(controller.flushConfigSave(), /Reload/);
  assert.equal(state.config.globalHeaders[0].value, "draft");
  assert.equal(state.revision, 6);
});
