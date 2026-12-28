import { getContainerSlots, getContainerTechnicalLabel, getDuplicateLiveContainerGroups } from "../domain/containers.js";
import { createInput, element } from "./dom.js";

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

// The same searchable control serves fixed container lists and free-form domains.
export function createTokenPicker({
  choices, selected, label, placeholder, renderTag, onChange, parse,
}) {
  const root = element("div", "picker-shell");
  const control = element("div", "picker-token-control");
  const input = createInput("");
  input.className = "picker-token-input";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", label);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");

  const menu = element("div", "picker-popover");
  const list = element("div", "picker-option-list");
  list.id = `picker-${++pickerId}`;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", label);
  input.setAttribute("aria-controls", list.id);
  menu.append(list);
  root.append(control, menu);

  let options = [];
  let active = -1;

  function close() {
    root.classList.remove("is-open");
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  }

  function change(ids) {
    if (input.disabled || (ids.length === selected.length && ids.every((id, i) => id === selected[i]))) return;
    if (onChange(ids) === false) return;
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

  function highlight(index) {
    if (!options.length) return;
    active = (index + options.length) % options.length;
    Array.from(list.children).forEach((option, i) => {
      option.classList.toggle("is-selected", i === active);
      option.setAttribute("aria-selected", String(i === active));
    });
    const current = list.children[active];
    input.setAttribute("aria-activedescendant", current.id);
    if (current.offsetTop < list.scrollTop) list.scrollTop = current.offsetTop;
    else if (current.offsetTop + current.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = current.offsetTop + current.offsetHeight - list.clientHeight;
    }
  }

  function add(index) {
    const choice = options[index];
    if (choice) change([...selected, ...choice.ids]);
  }

  function open() {
    if (input.disabled) return;
    root.classList.add("is-open");
    input.setAttribute("aria-expanded", "true");
    input.removeAttribute("aria-activedescendant");
    const needle = input.value.trim().toLowerCase();
    const excluded = new Set(selected);
    options = [];
    active = -1;
    if (needle && parse) {
      const ids = parse(needle).filter((id) => !excluded.has(id));
      if (ids.length) {
        const existing = ids.length === 1 && choices.has(ids[0]);
        options.push({ name: ids.join(", "), ids, detail: existing ? "" : "Add" });
        ids.forEach((id) => excluded.add(id));
      }
    }
    for (const [id, entry] of choices) {
      if (excluded.has(id)) continue;
      if (needle && !entry.name.toLowerCase().includes(needle) &&
          !(entry.ambiguous && entry.technicalLabel.includes(needle))) continue;
      options.push({ ...entry, ids: [id] });
      if (options.length === 100) break;
    }
    list.replaceChildren(...options.map((entry, index) => {
      const option = element("button", "picker-option");
      option.type = "button";
      option.tabIndex = -1;
      option.id = `${list.id}-${index}`;
      option.setAttribute("role", "option");
      if (entry.technicalLabel) option.title = `Firefox container ID: ${entry.technicalLabel}`;
      option.append(element("span", "picker-option-primary", entry.name));
      if (entry.detail) option.append(element("span", "picker-option-secondary", entry.detail));
      option.onmousedown = (event) => event.preventDefault();
      option.onclick = () => add(index);
      return option;
    }));
    if (!options.length) {
      const message = parse ? "Enter a hostname without a port or path" :
        needle ? "No matching containers" : "No more containers";
      list.append(element("div", "picker-empty", message));
    }
    highlight(0);
  }

  input.onfocus = open;
  input.oninput = open;
  input.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      input.value = "";
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (active < 0) open();
      else highlight(active + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Backspace" && !input.value && selected.length) {
      event.preventDefault();
      change(selected.slice(0, -1));
    } else if (event.key === "Enter" || (parse && event.key === ",")) {
      event.preventDefault();
      if (event.key === "Enter" || input.value.trim()) add(active);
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
      change([...new Set([...selected, ...ids])]);
    };
  }
  input.onblur = () => {
    input.value = "";
    close();
  };
  control.onclick = (event) => {
    if (event.target.closest("a, button")) return;
    focusInput();
  };
  renderTags();
  return { root, close };
}
