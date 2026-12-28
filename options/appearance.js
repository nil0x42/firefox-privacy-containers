import { setSvgIcon } from "../ui/icons.js";
import { actionButton, element } from "./dom.js";

const ICON_SVG_BY_NAME = {
  fingerprint:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a6 6 0 0 0-6 6v1a1 1 0 0 0 2 0V9a4 4 0 0 1 8 0v1a1 1 0 0 0 2 0V9a6 6 0 0 0-6-6Zm0 4a2 2 0 0 0-2 2v2.5a7.5 7.5 0 0 1-3.1 6.1 1 1 0 1 0 1.2 1.6A9.5 9.5 0 0 0 12 11.5V9a2 2 0 0 0 0-2Zm4 6a1 1 0 0 0-1 1 9.2 9.2 0 0 1-2.2 6 1 1 0 1 0 1.5 1.3A11.2 11.2 0 0 0 17 14a1 1 0 0 0-1-1Zm-8.4.7a1 1 0 0 0-1 1 10.6 10.6 0 0 1-.8 2.7 1 1 0 0 0 1.8.8 12.6 12.6 0 0 0 1-3.2 1 1 0 0 0-1-1.3Z" fill="currentColor"/></svg>',
  briefcase:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4a2 2 0 0 0-2 2v2H5a2 2 0 0 0-2 2v2h18v-2a2 2 0 0 0-2-2h-2V6a2 2 0 0 0-2-2H9Zm6 4H9V6h6v2Zm6 6H3v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4ZM13 15v1a1 1 0 0 1-2 0v-1h2Z" fill="currentColor"/></svg>',
  dollar:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3a1 1 0 1 0-2 0v1.1A4.5 4.5 0 0 0 11 13h2a2.5 2.5 0 1 1 0 5H8a1 1 0 1 0 0 2h3v1a1 1 0 1 0 2 0v-1.1A4.5 4.5 0 0 0 13 11h-2a2.5 2.5 0 1 1 0-5h5a1 1 0 1 0 0-2h-3V3Z" fill="currentColor"/></svg>',
  cart:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5a1 1 0 0 0 0 2h1.3l1.7 7.4A2 2 0 0 0 9 16h7a2 2 0 0 0 1.9-1.5L19.7 8H8.4l-.3-1.3A2 2 0 0 0 6.1 5H4Zm5 13a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm8 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z" fill="currentColor"/></svg>',
  circle:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7" fill="currentColor"/></svg>',
  gift:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 5A2.5 2.5 0 0 0 7 10h4V5H7.5Zm9 0H13v5h4a2.5 2.5 0 1 0-.5-5ZM4 12v7a2 2 0 0 0 2 2h5v-9H4Zm9 9h5a2 2 0 0 0 2-2v-7h-7v9Z" fill="currentColor"/></svg>',
  vacation:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 14 8-5v3h5.5a2.5 2.5 0 0 0 2.2-1.3l2.3-4.2a1 1 0 1 0-1.8-1l-2.3 4H11V7L3 2v12Zm8 2H8l-2 4h2l1.2-2.2H11V22h2v-4.2h1.8L16 20h2l-2-4h-3Z" fill="currentColor"/></svg>',
  food:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3a1 1 0 0 0-1 1v6a3 3 0 0 0 2 2.8V21a1 1 0 1 0 2 0v-8.2A3 3 0 0 0 12 10V4a1 1 0 1 0-2 0v5H9V4a1 1 0 1 0-2 0v5H6V4a1 1 0 0 0-1-1Zm10 0a1 1 0 0 0-1 1v7h-1a1 1 0 1 0 0 2h1v8a1 1 0 1 0 2 0V4a1 1 0 0 0-1-1Z" fill="currentColor"/></svg>',
  fruit:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 4c.7-1 1.9-2 4-2a1 1 0 1 1 0 2c-1.5 0-2.1.6-2.5 1.2A7 7 0 1 1 13 4Zm-1 3a5 5 0 1 0 5 5 5 5 0 0 0-5-5Z" fill="currentColor"/></svg>',
  pet:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11a2 2 0 1 0-2-2 2 2 0 0 0 2 2Zm10 0a2 2 0 1 0-2-2 2 2 0 0 0 2 2ZM9.5 8a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm5 0A1.5 1.5 0 1 0 14.5 5a1.5 1.5 0 0 0 0 3ZM12 20c3.5 0 6-1.7 6-4.1 0-1.4-.8-2.8-2.2-3.8a4.9 4.9 0 0 0-7.6 0C6.8 13.1 6 14.5 6 15.9 6 18.3 8.5 20 12 20Z" fill="currentColor"/></svg>',
  tree:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 6.5 10H10l-3 4H11l-2 3h2v5h2v-5h2l-2-3h4l-3-4h3.5L12 2Z" fill="currentColor"/></svg>',
  chill:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5a1 1 0 0 1 1 1v5H7V6a1 1 0 0 1 1-1Zm8 0a1 1 0 0 1 1 1v5h-2V6a1 1 0 0 1 1-1ZM5 13h14v2h-1v3a2 2 0 0 1-2 2h-1v-4H9v4H8a2 2 0 0 1-2-2v-3H5v-2Z" fill="currentColor"/></svg>',
  fence:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h2v3h2V3h2v3h2V3h2v3h2V3h2v18h-2v-5h-2v5h-2v-5h-2v5H9v-5H7v5H5V3Zm2 5v2h2V8H7Zm4 0v2h2V8h-2Zm4 0v2h2V8h-2Z" fill="currentColor"/></svg>',
  default:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9Zm0 2a7 7 0 1 1-7 7 7 7 0 0 1 7-7Z" fill="currentColor"/></svg>',
};

function formatChoiceLabel(value) {
  return String(value || "")
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function setIconGlyph(target, icon, iconUrl) {
  const svg = ICON_SVG_BY_NAME[icon];
  if (svg || !iconUrl) {
    setSvgIcon(target, svg || ICON_SVG_BY_NAME.circle);
    return;
  }
  const image = target.ownerDocument.createElement("img");
  image.src = iconUrl;
  image.alt = "";
  target.replaceChildren(image);
}

export function paintIdentity(target, entry, { iconChoices, colorChoices }) {
  const iconUrl = entry.iconUrl || iconChoices.find(({ icon }) => icon === entry.icon)?.iconUrl;
  setIconGlyph(target, entry.icon, iconUrl);
  target.style.color = entry.isDefault ? "var(--brand-strong)" :
    colorChoices.find(({ color }) => color === entry.color)?.colorCode || "var(--text-muted)";
}

let active = null;

export function closeAppearance() {
  if (!active) return;
  const { id, trigger, popover, listeners } = active;
  active = null;
  listeners.abort();
  trigger.setAttribute("aria-expanded", "false");
  popover.remove();
  return id;
}

function positionPopover(trigger, popover) {
  const box = trigger.getBoundingClientRect();
  const { width, height } = popover.getBoundingClientRect();
  const left = box.left + (box.width - width) / 2;
  const max = document.documentElement.clientWidth - 12 - width;
  const shift = Math.max(12, Math.min(left, max)) - left;
  const below = window.innerHeight - box.bottom;
  popover.style.setProperty("--identity-popover-shift-x", `${Math.round(shift)}px`);
  popover.classList.toggle("is-above", below < height + 12 && box.top > below);
}

function choiceGrid(kind, choices, current, onPick) {
  const section = element("section", "container-identity-popover-section");
  const grid = element("div", `container-identity-${kind}-grid`);
  section.append(element("div", "container-identity-popover-label", formatChoiceLabel(kind)), grid);

  function mark(button, selected) {
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  }

  for (const entry of choices) {
    const button = actionButton("", () => {
      const previous = grid.querySelector(".selected");
      if (previous === button) return;
      if (previous) mark(previous, false);
      mark(button, true);
      onPick(entry);
    }, `container-identity-${kind}-option`);
    button.title = formatChoiceLabel(entry[kind]);
    button.setAttribute("aria-label", button.title);
    mark(button, entry[kind] === current);
    if (kind === "color") {
      const swatch = element("span", "container-identity-color-swatch");
      swatch.style.backgroundColor = entry.colorCode;
      button.append(swatch);
    } else {
      const glyph = element("span", "container-identity-icon-glyph");
      setIconGlyph(glyph, entry.icon, entry.iconUrl);
      button.append(glyph);
    }
    grid.append(button);
  }
  return section;
}

// Only the open card needs a palette, icon grid or positioning listeners.
export function createAppearance(slot, choices, onChange) {
  const visual = element("div", "identity-visual");
  const token = element("span", "identity-token");
  paintIdentity(token, slot, choices);
  if (slot.isDefault) {
    visual.append(token);
    return visual;
  }
  token.classList.add("card-top-actionable", "card-top-persistent-active");
  const trigger = actionButton("", toggle, "identity-trigger");
  trigger.title = "Edit container appearance";
  trigger.setAttribute("aria-label", `Edit appearance for ${slot.name}`);
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-expanded", "false");
  trigger.append(token);
  visual.append(trigger);

  function pick(entry) {
    if (entry.icon) {
      slot.icon = entry.icon;
      slot.iconUrl = entry.iconUrl || "";
    } else slot.color = entry.color;
    paintIdentity(token, slot, choices);
    onChange();
  }

  function toggle() {
    if (closeAppearance() === slot.cookieStoreId) return;
    const popover = element("div", "container-identity-popover");
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", "Container appearance");
    popover.append(
      element("div", "container-identity-popover-title", "Container appearance"),
      choiceGrid("color", choices.colorChoices, slot.color, pick),
      choiceGrid("icon", choices.iconChoices, slot.icon, pick),
    );
    visual.append(popover);
    trigger.setAttribute("aria-expanded", "true");
    const listeners = new window.AbortController();
    const { signal } = listeners;
    active = { id: slot.cookieStoreId, trigger, popover, listeners };
    const position = () => positionPopover(trigger, popover);
    position();
    window.addEventListener("resize", position, { signal });
    window.addEventListener("scroll", position, { signal, capture: true });
    document.addEventListener("pointerdown", (event) => {
      if (!visual.contains(event.target)) closeAppearance();
    }, { signal, capture: true });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      closeAppearance();
      trigger.focus({ preventScroll: true });
    }, { signal });
  }

  return visual;
}
