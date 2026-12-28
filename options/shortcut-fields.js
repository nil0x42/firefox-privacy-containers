import * as Shortcut from "../domain/shortcuts.js";
import { setSvgIcon } from "../ui/icons.js";
import { actionButton, createHelp, createInput, element } from "./dom.js";
import { assignShortcut, getInternalShortcutConflictIssue } from "./shortcut-assignments.js";

// Delete Left and Keyboard, adapted from Font Awesome Free 7 (© 2026 Fonticons, Inc.).
// https://fontawesome.com/license/free · CC BY 4.0 https://creativecommons.org/licenses/by/4.0/
const CLEAR_ICON_SVG =
  '<svg viewBox="0 0 640 640" aria-hidden="true"><path d="M576 192C576 156.7 547.3 128 512 128L205.3 128C188.3 128 172 134.7 160 146.7L9.4 297.4C3.4 303.4 0 311.5 0 320C0 328.5 3.4 336.6 9.4 342.6L160 493.3C172 505.3 188.3 512 205.3 512L512 512C547.3 512 576 483.3 576 448L576 192zM284.1 252.1C293.5 242.7 308.7 242.7 318 252.1L351.9 286L385.8 252.1C395.2 242.7 410.4 242.7 419.7 252.1C429 261.5 429.1 276.7 419.7 286L385.8 319.9L419.7 353.8C429.1 363.2 429.1 378.4 419.7 387.7C410.3 397 395.1 397.1 385.8 387.7L351.9 353.8L318 387.7C308.6 397.1 293.4 397.1 284.1 387.7C274.8 378.3 274.7 363.1 284.1 353.8L318 319.9L284.1 286C274.7 276.6 274.7 261.4 284.1 252.1z" fill="currentColor"/></svg>';
const KEYBOARD_ICON_SVG =
  '<svg viewBox="0 0 640 640" aria-hidden="true"><path d="M96 128C60.7 128 32 156.7 32 192L32 448C32 483.3 60.7 512 96 512L544 512C579.3 512 608 483.3 608 448L608 192C608 156.7 579.3 128 544 128L96 128zM112 192L144 192C152.8 192 160 199.2 160 208L160 240C160 248.8 152.8 256 144 256L112 256C103.2 256 96 248.8 96 240L96 208C96 199.2 103.2 192 112 192zM96 304C96 295.2 103.2 288 112 288L144 288C152.8 288 160 295.2 160 304L160 336C160 344.8 152.8 352 144 352L112 352C103.2 352 96 344.8 96 336L96 304zM208 192L240 192C248.8 192 256 199.2 256 208L256 240C256 248.8 248.8 256 240 256L208 256C199.2 256 192 248.8 192 240L192 208C192 199.2 199.2 192 208 192zM192 304C192 295.2 199.2 288 208 288L240 288C248.8 288 256 295.2 256 304L256 336C256 344.8 248.8 352 240 352L208 352C199.2 352 192 344.8 192 336L192 304zM208 384L432 384C440.8 384 448 391.2 448 400L448 432C448 440.8 440.8 448 432 448L208 448C199.2 448 192 440.8 192 432L192 400C192 391.2 199.2 384 208 384zM288 208C288 199.2 295.2 192 304 192L336 192C344.8 192 352 199.2 352 208L352 240C352 248.8 344.8 256 336 256L304 256C295.2 256 288 248.8 288 240L288 208zM304 288L336 288C344.8 288 352 295.2 352 304L352 336C352 344.8 344.8 352 336 352L304 352C295.2 352 288 344.8 288 336L288 304C288 295.2 295.2 288 304 288zM384 208C384 199.2 391.2 192 400 192L432 192C440.8 192 448 199.2 448 208L448 240C448 248.8 440.8 256 432 256L400 256C391.2 256 384 248.8 384 240L384 208zM400 288L432 288C440.8 288 448 295.2 448 304L448 336C448 344.8 440.8 352 432 352L400 352C391.2 352 384 344.8 384 336L384 304C384 295.2 391.2 288 400 288zM480 208C480 199.2 487.2 192 496 192L528 192C536.8 192 544 199.2 544 208L544 240C544 248.8 536.8 256 528 256L496 256C487.2 256 480 248.8 480 240L480 208zM496 288L528 288C536.8 288 544 295.2 544 304L544 336C544 344.8 536.8 352 528 352L496 352C487.2 352 480 344.8 480 336L480 304C480 295.2 487.2 288 496 288z" fill="currentColor"/></svg>';

const GLOBAL_COLUMNS = [
  [
    [Shortcut.OPEN_CURRENT_CONTAINER_TAB_COMMAND, "Open a blank tab next to the active one in the same container."],
    [Shortcut.GO_ONE_TAB_LEFT_COMMAND, "Activate the previous tab in this window and wrap at the edge."],
    [Shortcut.GO_ONE_TAB_RIGHT_COMMAND, "Activate the next tab in this window and wrap at the edge."],
  ],
  [
    [Shortcut.TOGGLE_TAB_PINNED_COMMAND, "Toggle pinning for the active tab in this window."],
    [Shortcut.MOVE_TAB_RIGHT_COMMAND, "Move the active tab right within its pinned or unpinned group."],
    [Shortcut.MOVE_TAB_LEFT_COMMAND, "Move the active tab left within its pinned or unpinned group."],
  ],
];

export function createShortcutFields(state, setStatus) {
  function current(name) {
    return state.commands.find((command) => command.name === name)?.shortcut || "";
  }

  function sync(row) {
    const value = current(row.dataset.commandName);
    const input = row.querySelector("input");
    input.value = value;
    input.parentElement.classList.toggle("is-empty", !value);
    row.querySelector(".shortcut-clear-button").disabled = !value;
  }

  async function refresh() {
    state.commands = await browser.commands.getAll();
    document.querySelectorAll(".shortcut-entry").forEach(sync);
  }

  async function save(name, value) {
    try {
      if (value) {
        const commands = await browser.commands.getAll();
        const conflict = getInternalShortcutConflictIssue(name, value, commands, state.containers);
        if (conflict) throw new Error(`${conflict} Choose a different combination or clear the other shortcut.`);
      }
      await assignShortcut(name, value);
      await refresh();
      const issue = Shortcut.getShortcutActivationIssue(value, current(name));
      if (issue) throw new Error(`${issue} Try another combination or use Shortcut settings.`);
      setStatus(value ? "Shortcut updated." : "Shortcut cleared.", false);
    } catch (error) {
      setStatus(error.message, true);
    }
  }

  function entry(name, helpText) {
    const row = element("div", "shortcut-entry");
    row.dataset.commandName = name;
    const label = Shortcut.getShortcutCommandDescription(name, "this container");
    const title = element("div", "shortcut-entry-label");
    const icon = element("span", "shortcut-entry-icon");
    setSvgIcon(icon, KEYBOARD_ICON_SVG);
    title.append(icon, element("span", "shortcut-entry-text", label), createHelp(helpText));

    const input = createInput("", "Press shortcut");
    input.className = "shortcut-capture";
    input.setAttribute("aria-label", label);
    input.readOnly = true;
    input.onkeydown = (event) => {
      if (event.isComposing || ["Tab", "Control", "Alt", "Meta", "Shift"].includes(event.key)) return;
      event.preventDefault();
      if (event.repeat) return;
      if (event.key === "Escape") return input.blur();
      const value = Shortcut.captureShortcutFromEventData(event);
      if (value) return save(name, value);
      setStatus("Shortcut capture requires Ctrl, Alt or Command plus a supported key.", true);
    };

    const clear = actionButton("", () => save(name, ""), "shortcut-clear-button");
    clear.title = "Clear shortcut";
    clear.setAttribute("aria-label", `Clear shortcut for ${label}`);
    setSvgIcon(clear, CLEAR_ICON_SVG);
    const wrap = element("div", "shortcut-input-wrap");
    wrap.append(input, clear);
    row.append(title, wrap);
    sync(row);
    return row;
  }

  function appendGlobal(layout) {
    for (const commands of GLOBAL_COLUMNS) {
      const column = element("div", "config-column global-options-column global-options-shortcuts-column");
      const group = element("div", "shortcut-list");
      for (const [name, help] of commands) group.append(entry(name, help));
      column.append(group);
      layout.append(column);
    }
  }

  function appendContainer({ slot, supportsShortcuts }, group, root) {
    if (!supportsShortcuts) {
      root.append(element("p", "muted",
        `Shortcuts are available for the first ${Shortcut.SHORTCUT_SLOT_COUNT} containers, including Default.`));
      return;
    }
    group.append(
      entry(Shortcut.getOpenContainerSlotCommandName(slot),
        "Open a blank tab next to the active tab in this container."),
      entry(Shortcut.getReopenContainerSlotCommandName(slot),
        "Reopen web pages and blank tabs in this container. Other URLs stay in Firefox's default container."),
    );
  }

  return { appendGlobal, appendContainer, refresh };
}
