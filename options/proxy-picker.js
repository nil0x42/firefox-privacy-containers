import { getProxyEndpointLabel, getProxyStatus, getProxyTypeLabel } from "../domain/proxies.js";
import { createSvgIcon, MOVE_DOWN_ICON_SVG } from "../ui/icons.js";
import { actionButton, element } from "./dom.js";
import { createPickerList } from "./picker.js";

// Each card shares these labels. Only the open picker needs option nodes.
export function getProxyChoices(proxies) {
  const choices = new Map();
  choices.set("", {
    id: "", title: "No proxy", detail: "Direct connection. Requests stay untouched.",
    kind: "direct", selectable: true, search: "no proxy direct none off disabled bypass",
  });
  for (const proxy of proxies) {
    const { isActivable, reason } = getProxyStatus(proxy);
    const endpoint = getProxyEndpointLabel(proxy);
    const type = getProxyTypeLabel(proxy.type);
    const title = proxy.title || (isActivable ? endpoint : `${type} draft`);
    const detail = isActivable ? (proxy.title ? endpoint : `${type} proxy`) : reason;
    choices.set(proxy.id, {
      id: proxy.id, title, detail, kind: isActivable ? "proxy" : "draft", selectable: isActivable,
      search: [title, detail, proxy.type, proxy.host, proxy.port, endpoint].join(" ").toLowerCase(),
    });
  }
  return choices;
}

function proxyLabel({ kind, title, detail }, className) {
  const copy = element("span", className);
  const main = element("span", "container-proxy-entry-main-row");
  if (kind !== "direct") main.append(element("span", "container-proxy-entry-prefix", "Proxy"));
  const name = element("span", "container-proxy-entry-title", title);
  const description = element("span", "container-proxy-entry-detail", detail);
  name.title = title;
  description.title = detail;
  main.append(name);
  copy.append(main, description);
  return copy;
}

export function createProxyPicker(choices, selectedId, onChange, onCreate) {
  let current = choices.get(selectedId) || {
    id: selectedId, kind: "invalid", selectable: false, title: "Missing proxy",
    detail: `Saved reference "${selectedId}" no longer exists. Requests are blocked until fixed or removed.`,
    search: `missing proxy invalid ${selectedId}`.toLowerCase(),
  };
  const root = element("div", "picker-shell container-proxy-picker");
  const picker = createPickerList("Search proxies", "Search proxies…");
  const { input, list } = picker;
  const trigger = actionButton("", () => {
    if (root.classList.contains("is-open")) close();
    else open();
  });
  trigger.setAttribute("aria-label", "Select proxy for this container");
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-controls", list.id);
  trigger.setAttribute("aria-expanded", "false");
  const side = element("span", "container-proxy-trigger-side");
  const icon = element("span", "container-proxy-trigger-icon");
  icon.append(createSvgIcon(MOVE_DOWN_ICON_SVG));
  side.append(icon);

  const menu = element("div", "picker-popover");
  const toolbar = element("div", "picker-toolbar");
  input.className = "picker-search-input";
  toolbar.append(input, actionButton("Create new proxy", () => {
    close();
    onCreate();
  }, "picker-create-button"));
  menu.append(toolbar, list);
  root.append(trigger, menu);

  function renderTrigger() {
    trigger.className = `container-proxy-trigger is-${current.kind}`;
    trigger.replaceChildren(proxyLabel(current, "container-proxy-trigger-copy"), side);
  }

  function close() {
    root.classList.remove("is-open");
    trigger.setAttribute("aria-expanded", "false");
    picker.clear();
  }

  function option(entry) {
    const selected = current === entry;
    const button = actionButton("", () => {
      if (!selected) {
        current = entry;
        onChange(entry.id);
        renderTrigger();
      }
      close();
      trigger.focus();
    }, `container-proxy-option is-${entry.kind}`);
    button.disabled = !entry.selectable;
    button.setAttribute("aria-selected", String(selected));
    const marker = entry.selectable ? (selected ? "Selected" : "") : (selected ? "Blocking" : "Unavailable");
    button.append(proxyLabel(entry, "container-proxy-option-copy"),
      element("span", "container-proxy-option-marker", marker));
    return button;
  }

  function renderOptions() {
    const needle = input.value.trim().toLowerCase();
    const entries = [...choices.values()];
    if (current.kind === "invalid") entries.push(current);
    const visible = entries.filter((entry) => entry.search.includes(needle));
    picker.render(visible.map(option), Math.max(0, visible.indexOf(current)), "No matching proxies");
  }

  function open(search = "") {
    root.classList.add("is-open");
    trigger.setAttribute("aria-expanded", "true");
    input.value = search;
    renderOptions();
    input.focus();
  }

  trigger.onkeydown = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      open();
      if (event.key === "ArrowUp") picker.highlight(-1);
    } else if (event.key.length === 1 && event.key !== " ") {
      event.preventDefault();
      open(event.key);
    }
  };
  input.oninput = renderOptions;
  input.onkeydown = (event) => {
    if (event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    picker.highlight(event.key === "Home" ? 0 : -1);
  };
  root.onkeydown = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    close();
    trigger.focus();
  };
  root.addEventListener("focusout", (event) => {
    if (!root.contains(event.relatedTarget)) close();
  });

  renderTrigger();
  return root;
}
