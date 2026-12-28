import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { closeAppearance, createAppearance } from "../options/appearance.js";
import { createProxyPicker, getProxyChoices } from "../options/proxy-picker.js";
import { createShortcutFields } from "../options/shortcut-fields.js";
import { onShortcutChange } from "../options/shortcut-assignments.js";
import {
  createCheckbox,
  createField,
  createInput,
  createPanel,
  createSelect,
  createTextarea,
} from "../options/dom.js";

test("builds reusable options form controls", () => {
  const dom = new JSDOM("<!doctype html>");
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;

  try {
    const input = createInput("value", "Placeholder");
    const field = createField("Label", input, "Help text", {
      compact: true,
      layout: "inline",
    });
    assert.strictEqual(field.classList.contains("is-inline"), true);
    assert.strictEqual(field.classList.contains("is-compact"), true);
    assert.strictEqual(field.querySelector(".field-label span").textContent, "Label");
    assert.strictEqual(field.querySelector(".help-button").title, "Help text");
    assert.strictEqual(field.lastElementChild, input);

    const panel = createPanel("Title", "Description");
    assert.strictEqual(panel.querySelector("h2").textContent, "Title");
    assert.strictEqual(panel.querySelector("p").textContent, "Description");

    const checkbox = createCheckbox(true);
    assert.strictEqual(checkbox.type, "checkbox");
    assert.strictEqual(checkbox.checked, true);

    const textarea = createTextarea("line", 4);
    assert.strictEqual(textarea.value, "line");
    assert.strictEqual(textarea.rows, 4);

    const select = createSelect(
      [
        { label: "First", value: "one" },
        { label: "Second", value: "two" },
      ],
      "two",
    );
    assert.strictEqual(select.value, "two");
    assert.strictEqual(select.options.length, 2);
  } finally {
    dom.window.close();
    delete globalThis.document;
    delete globalThis.window;
  }
});

test("shortcut fields keep Tab navigation, check Firefox results and report failed clears", async (t) => {
  const { window } = new JSDOM("<!doctype html>");
  const { document } = window;
  const state = { commands: [], containers: [] };
  const messages = [];
  let assigned = "";
  let changed;
  let reads = 0;
  globalThis.document = document;
  globalThis.browser = { commands: {
    onChanged: { addListener(listener) { changed = listener; } },
    async getAll() {
      reads++;
      return [{ name: row.dataset.commandName, shortcut: assigned }];
    },
    async update({ shortcut }) { assigned = shortcut; changed(); },
  } };
  t.after(() => {
    window.close();
    delete globalThis.document;
    delete globalThis.browser;
  });
  const fields = createShortcutFields(state, (message, failed) => messages.push({ message, failed }));
  fields.appendGlobal(document.body);
  onShortcutChange(fields.refresh);
  const row = document.querySelector(".shortcut-entry");
  const input = row.querySelector("input");
  const clear = row.querySelector(".shortcut-clear-button");
  for (const key of ["Tab", "Control", "Shift"]) {
    assert.ok(input.dispatchEvent(new window.KeyboardEvent("keydown", { key, cancelable: true })));
  }
  assert.equal(messages.length, 0);
  await input.onkeydown(new window.KeyboardEvent("keydown", { key: "t", ctrlKey: true }));
  assert.equal(input.value, "Ctrl+T");
  assert.equal(reads, 2, "one conflict check and one verification");
  assert.equal(clear.disabled, false);
  const { commands } = globalThis.browser;
  const { update } = commands;
  commands.update = async () => { throw new Error("Write failed"); };
  await clear.onclick();
  assert.deepEqual(messages.at(-1), { message: "Write failed", failed: true });
  commands.update = async () => {};
  await clear.onclick();
  assert.match(messages.at(-1).message, /did not clear/);
  assert.equal(input.value, "Ctrl+T");
  commands.update = update;
  await clear.onclick();
  assert.equal(input.value, "");
  assert.ok(clear.disabled);
  assert.equal(messages.at(-1).failed, false);
});

test("proxy menus build options on demand and share mouse and keyboard selection", (t) => {
  const { window } = new JSDOM("<!doctype html><button>Outside</button>");
  const { document } = window;
  globalThis.document = window.document;
  t.after(() => {
    window.close();
    delete globalThis.document;
  });
  const choices = getProxyChoices([
    { id: "p1", title: "Work", type: "http", host: "localhost", port: 8080 },
    { id: "p2", title: "Draft", type: "http" },
  ]);
  const changes = [];
  const create = () => changes.push("new");
  const first = createProxyPicker(choices, "", (id) => changes.push(id), create);
  const second = createProxyPicker(choices, "missing-id", (id) => changes.push(id), create);
  const trigger = first.querySelector(".container-proxy-trigger");
  const input = first.querySelector("input");
  const key = (node, value) => node.dispatchEvent(new window.KeyboardEvent("keydown", {
    key: value, bubbles: true, cancelable: true,
  }));
  document.body.append(first, second);
  assert.equal(document.querySelectorAll('[role="option"]').length, 0);
  assert.match(second.textContent, /Missing proxy/);
  trigger.click();
  assert.equal(document.activeElement, input);
  assert.equal(document.querySelectorAll('[role="option"]').length, 3);
  key(input, "End");
  key(input, "Enter");
  assert.deepEqual(changes, []);
  key(input, "Home");
  key(input, "ArrowDown");
  assert.match(first.querySelector(".is-active").textContent, /Work/);
  key(input, "Enter");
  assert.deepEqual(changes, ["p1"]);
  assert.equal(document.activeElement, trigger);
  assert.equal(document.querySelectorAll('[role="option"]').length, 0);
  key(trigger, "W");
  assert.equal(input.value, "W");
  input.value = "does-not-exist";
  input.dispatchEvent(new window.Event("input"));
  key(input, "Enter");
  assert.deepEqual(changes, ["p1"]);
  key(input, "Escape");
  assert.equal(document.activeElement, trigger);
  trigger.click();
  first.querySelector(".container-proxy-option.is-direct").click();
  assert.deepEqual(changes, ["p1", ""]);
  second.querySelector(".container-proxy-trigger").click();
  assert.ok(second.querySelector('[aria-selected="true"]').disabled);
  document.querySelector("button").focus();
  assert.equal(document.querySelector(".is-open"), null);
  trigger.click();
  first.querySelector(".picker-create-button").click();
  assert.deepEqual(changes, ["p1", "", "new"]);
});

test("the open appearance picker alone creates icons and accepts Firefox-provided images", (t) => {
  const { window } = new JSDOM("<!doctype html>");
  const { document } = window;
  globalThis.window = window;
  globalThis.document = window.document;
  t.after(() => {
    closeAppearance();
    window.close();
    delete globalThis.document;
    delete globalThis.window;
  });
  const iconUrl = "resource://usercontext-content/new-icon.svg";
  const choices = {
    colorChoices: [{ color: "red", colorCode: "#ff0000" }, { color: "blue", colorCode: "#0000ff" }],
    iconChoices: [{ icon: "cart" }, { icon: "new-icon", iconUrl }],
  };
  const entry = { cookieStoreId: "work", icon: "cart", color: "blue" };
  const updates = [];
  const first = createAppearance(entry, choices, () => updates.push([entry.color, entry.icon]));
  const second = createAppearance({ ...entry, cookieStoreId: "other" }, choices, () => {});
  const normal = createAppearance({ isDefault: true }, choices, () => {});
  document.body.append(first, second, normal);
  assert.equal(normal.querySelector("button"), null);
  assert.equal(document.querySelector(".container-identity-popover"), null);
  const trigger = first.querySelector("button");
  trigger.click();
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  const image = first.querySelector(".container-identity-icon-glyph img");
  assert.equal(image.src, iconUrl);
  assert.equal(image.alt, "");
  image.click();
  first.querySelector('[aria-label="Red"]').click();
  assert.equal(first.querySelector(".identity-token img").src, iconUrl);
  assert.deepEqual(updates, [["blue", "new-icon"], ["red", "new-icon"]]);
  second.querySelector("button").click();
  assert.equal(first.querySelector(".container-identity-popover"), null);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
  assert.equal(document.activeElement, second.querySelector("button"));
  trigger.click();
  assert.equal(first.querySelector(".container-identity-icon-option.selected img").src, iconUrl);
  document.body.dispatchEvent(new window.Event("pointerdown"));
  assert.equal(document.querySelector(".container-identity-popover"), null);
});
