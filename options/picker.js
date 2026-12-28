import { getContainerSlots, getContainerTechnicalLabel, getDuplicateLiveContainerGroups } from "../domain/containers.js";
import { actionButton, createInput, element } from "./dom.js";

export function getContainerChoices(containers, ambiguousIds) {
  const ambiguous = new Set(ambiguousIds ?? getDuplicateLiveContainerGroups(containers)
    .flatMap((group) => group.containers.map((entry) => entry.cookieStoreId)));
  return new Map(getContainerSlots(containers).map((slot) => {
    const id = slot.cookieStoreId;
    const technicalLabel = getContainerTechnicalLabel(id);
    return [id, {
      ...slot,
      ambiguous: ambiguous.has(id),
      technicalLabel,
      detail: ambiguous.has(id) ? `ID: ${technicalLabel}` : "",
    }];
  }));
}

export function containerLabel(choice) {
  return choice.ambiguous ? `${choice.name} (${choice.technicalLabel})` : choice.name;
}

let pickerId = 0;

// Focus stays in the search field. Both kinds of picker activate the same
// button for a keyboard selection as for a click.
export function createPickerList(label, placeholder) {
  const input = createInput("", placeholder);
  const list = element("div", "picker-option-list");
  list.id = `picker-${++pickerId}`;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", label);
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", label);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", list.id);
  input.setAttribute("aria-expanded", "false");

  let options = [];
  let active = -1;

  function highlight(index, scroll = true) {
    if (!options.length) return;
    options[active]?.classList.remove("is-active");
    active = (index + options.length) % options.length;
    const current = options[active];
    current.classList.add("is-active");
    input.setAttribute("aria-activedescendant", current.id);
    if (!scroll) return;
    if (current.offsetTop < list.scrollTop) list.scrollTop = current.offsetTop;
    else if (current.offsetTop + current.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = current.offsetTop + current.offsetHeight - list.clientHeight;
    }
  }

  function render(buttons, initial, emptyText) {
    options = buttons;
    active = -1;
    input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-expanded", "true");
    buttons.forEach((button, index) => {
      button.id = `${list.id}-${index}`;
      button.tabIndex = -1;
      button.setAttribute("role", "option");
      button.onmousedown = (event) => event.preventDefault();
      button.onmouseenter = () => highlight(index, false);
    });
    list.replaceChildren(...buttons);
    if (!buttons.length) list.append(element("div", "picker-empty", emptyText));
    highlight(initial);
  }

  function clear() {
    input.value = "";
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    list.replaceChildren();
    options = [];
    active = -1;
  }

  function select() {
    options[active]?.click();
  }

  input.addEventListener("keydown", (event) => {
    if (event.isComposing || !options.length) return;
    switch (event.key) {
      case "ArrowDown": highlight(active + 1); break;
      case "ArrowUp": highlight(active - 1); break;
      case "Enter": select(); break;
      default: return;
    }
    event.preventDefault();
  });

  return { input, list, render, clear, highlight, select };
}

export function createTokenPicker({
  choices, selected, label, placeholder, renderTag, onChange, parse,
}) {
  const root = element("div", "picker-shell");
  const control = element("div", "picker-token-control");
  const menu = element("div", "picker-popover");
  const picker = createPickerList(label);
  const { input } = picker;
  input.className = "picker-token-input";
  menu.append(picker.list);
  root.append(control, menu);

  function close() {
    root.classList.remove("is-open");
    picker.clear();
  }

  function change(ids) {
    if (input.disabled || onChange(ids) === false) return;
    selected = ids;
    input.value = "";
    renderTags();
    focusInput();
  }

  function focusInput() {
    if (document.activeElement === input) open();
    else input.focus();
  }

  function renderTags() {
    control.replaceChildren(...selected.map((id) => {
      const entry = choices.get(id);
      const fallback = parse ? { name: id } : {
        name: "Missing container",
        missing: true,
        technicalLabel: getContainerTechnicalLabel(id),
      };
      return renderTag({
        ...(entry || fallback),
        removable: true,
        removeLabel: `Remove ${entry?.name || id}`,
        className: "picker-token-tag",
        onRemove: () => change(selected.filter((value) => value !== id)),
      });
    }), input);
    input.placeholder = selected.length ? "Add more…" : placeholder;
  }

  function open() {
    if (input.disabled) return;
    root.classList.add("is-open");
    const needle = input.value.trim().toLowerCase();
    const excluded = new Set(selected);
    const buttons = [];
    function addOption(entry, ids) {
      const option = actionButton("", () => change([...selected, ...ids]), "picker-option");
      if (entry.technicalLabel) option.title = `Firefox container ID: ${entry.technicalLabel}`;
      option.append(element("span", "picker-option-primary", entry.name));
      if (entry.detail) option.append(element("span", "picker-option-secondary", entry.detail));
      buttons.push(option);
    }
    if (needle && parse) {
      const ids = parse(needle).filter((id) => !excluded.has(id));
      if (ids.length) {
        const existing = ids.length === 1 && choices.has(ids[0]);
        addOption({ name: ids.join(", "), detail: existing ? "" : "Add" }, ids);
        ids.forEach((id) => excluded.add(id));
      }
    }
    for (const [id, entry] of choices) {
      if (excluded.has(id)) continue;
      if (needle && !entry.name.toLowerCase().includes(needle) &&
          !(entry.ambiguous && entry.technicalLabel.includes(needle))) continue;
      addOption(entry, [id]);
      if (buttons.length === 100) break;
    }
    picker.render(buttons, 0, parse ? "Enter a hostname without a port or path" :
      needle ? "No matching containers" : "No more containers");
  }

  input.onfocus = open;
  input.oninput = open;
  input.onkeydown = (event) => {
    if (event.isComposing || event.defaultPrevented) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      open();
    } else if (event.key === "Backspace" && !input.value && selected.length) {
      event.preventDefault();
      change(selected.slice(0, -1));
    } else if (parse && event.key === ",") {
      event.preventDefault();
      if (input.value.trim()) picker.select();
    }
  };
  if (parse) {
    input.onpaste = (event) => {
      const text = event.clipboardData.getData("text");
      event.preventDefault();
      const ids = parse(text);
      if (!ids.length) {
        input.value = text.replace(/\s+/g, " ");
        open();
        return;
      }
      const merged = [...new Set([...selected, ...ids])];
      if (merged.length !== selected.length) change(merged);
    };
  }
  input.onblur = close;
  control.onclick = (event) => {
    if (!event.target.closest("a, button")) focusInput();
  };
  renderTags();
  return { root, close };
}
