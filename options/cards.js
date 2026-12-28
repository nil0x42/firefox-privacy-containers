import { createInput, element } from "./dom.js";

const SCROLL_GAP = 12;
const EASING = "cubic-bezier(0.22, 0.9, 0.26, 1)";
let headerOffset = SCROLL_GAP;
let highlightTimer;
let pendingHighlight;
let measureContext;

export function createCardTitleInput(value, placeholder, { persistentActive, disabled } = {}) {
  const input = createInput(value, placeholder);
  input.className = "card-title-input card-top-actionable";
  if (persistentActive) input.classList.add("card-top-persistent-active");
  input.disabled = Boolean(disabled);
  return input;
}

export function appendCardHeader(card, title, appearance) {
  const header = element("div", "card-top");
  const main = element("div", "card-header-main");
  if (appearance) main.append(appearance);
  const titleRow = element("div", "card-header-title-row");
  titleRow.append(title);
  main.append(titleRow);
  const actions = element("div", "card-header-actions");
  header.append(main, actions);
  card.append(header);
  return actions;
}

export function createCardInfo() {
  const root = element("div", "card-top-info");
  const message = element("p", "card-top-info-message");
  root.append(message);
  return { root, message };
}

export function createDraftStatus(actions) {
  const badge = element("span", "identity-badge draft-status-badge", "Draft");
  const note = element("p", "status-note is-draft");
  actions.append(badge);
  function update({ isComplete, reason }, impact = "") {
    badge.hidden = note.hidden = isComplete;
    note.textContent = isComplete ? "" : reason + impact;
  }
  return { note, update };
}

// Titles share one font and padding. Read the style once before writing any widths.
export function syncCardTitleWidths(inputs) {
  if (!inputs.length) return;
  measureContext ??= document.createElement("canvas").getContext("2d");
  if (!measureContext) return;

  const style = window.getComputedStyle(inputs[0]);
  measureContext.font = style.font;
  const extra = ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"]
    .reduce((width, key) => width + (parseFloat(style[key]) || 0), 8);
  for (const input of inputs) {
    const { width } = measureContext.measureText(input.value || input.placeholder);
    input.style.width = `${Math.max(112, Math.ceil(width + extra))}px`;
  }
}

export function syncStickyHeaderMetrics() {
  const header = document.getElementById("sticky-header");
  const height = window.getComputedStyle(header).position === "static"
    ? 0 : header.getBoundingClientRect().height;
  headerOffset = Math.ceil(height) + SCROLL_GAP;
  document.documentElement.style.setProperty("--sticky-header-offset", `${headerOffset}px`);
}

function reduceMotion() {
  return document.hidden || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function reveal(card) {
  const rect = card.getBoundingClientRect();
  if (rect.top >= headerOffset && rect.bottom <= window.innerHeight - SCROLL_GAP) return;
  window.scrollTo({
    top: Math.max(0, window.scrollY + rect.top - headerOffset),
    behavior: reduceMotion() ? "auto" : "smooth",
  });
}

export function findCard(tabId, itemId) {
  return document.getElementById(`${tabId}:${itemId}`);
}

export function highlightCard(target) {
  window.clearTimeout(highlightTimer);
  document.querySelector(".is-navigation-target")?.classList.remove("is-navigation-target");
  pendingHighlight = null;
  if (!target?.targetId || target.tabId === "site-data") return true;
  const card = findCard(target.tabId, target.targetId);
  if (!card) return false;

  if (document.hidden) {
    pendingHighlight = target;
  } else {
    reveal(card);
    card.classList.add("is-navigation-target");
    highlightTimer = window.setTimeout(() => card.classList.remove("is-navigation-target"), 2400);
  }
  return true;
}

export function showPendingHighlight() {
  if (pendingHighlight) highlightCard(pendingHighlight);
}

function getCardAnimationColors(card) {
  const computed = window.getComputedStyle(card);
  const contextAccent =
    computed.getPropertyValue("--context-accent").trim() || computed.borderColor;
  return {
    accent: contextAccent,
    restingBorder: computed.borderColor,
    restingShadow: computed.boxShadow === "none" ? "" : computed.boxShadow,
  };
}

export function buildReorderKeyframes(card, deltaX, deltaY, isMovedCard) {
  const colors = getCardAnimationColors(card);
  return [
    {
      transform: `translate(${deltaX}px, ${deltaY}px)`,
      boxShadow: isMovedCard
        ? `0 10px 24px color-mix(in srgb, ${colors.accent} 18%, transparent)`
        : colors.restingShadow,
      borderColor: isMovedCard ? colors.accent : colors.restingBorder,
    },
    {
      transform: "translate(0, 0)",
      boxShadow: colors.restingShadow,
      borderColor: colors.restingBorder,
    },
  ];
}

export function buildInsertKeyframes(card) {
  const colors = getCardAnimationColors(card);
  const restingShadowSuffix = colors.restingShadow
    ? `, ${colors.restingShadow}`
    : "";

  return [
    {
      opacity: 0.45,
      transform: "translateY(16px)",
      boxShadow: `0 10px 24px color-mix(in srgb, ${colors.accent} 12%, transparent)`,
      borderColor: colors.accent,
    },
    {
      opacity: 1,
      transform: "translateY(0)",
      boxShadow: `0 0 0 1px color-mix(in srgb, ${colors.accent} 24%, transparent)${restingShadowSuffix}`,
      borderColor: colors.accent,
    },
    {
      opacity: 1,
      transform: "translateY(0)",
      boxShadow: colors.restingShadow,
      borderColor: colors.restingBorder,
    },
  ];
}

export function focusNewCard(tabId, itemId) {
  const card = findCard(tabId, itemId);
  if (!card) return;
  reveal(card);
  const title = card.querySelector(".card-title-input");
  title.focus({ preventScroll: true });
  title.select();
  if (!reduceMotion()) card.animate?.(buildInsertKeyframes(card), { duration: 480, easing: EASING });
}

// Proxy and Host Rule cards keep their own fields. Only the two neighbors
// and their move controls change when swapping positions.
export function moveCard(card, direction) {
  const neighbor = direction < 0 ? card.previousElementSibling : card.nextElementSibling;
  if (!card.isConnected || !neighbor?.matches(".editor-card")) return;
  const restorePosition = captureCardMove(card, neighbor);
  if (direction < 0) card.after(neighbor);
  else card.before(neighbor);
  for (const item of [card, neighbor]) {
    item.querySelector(".move-up").disabled = !item.previousElementSibling?.matches(".editor-card");
    item.querySelector(".move-down").disabled = !item.nextElementSibling?.matches(".editor-card");
  }
  restorePosition();
}

// Keep the moved card at the same viewport position, even when cards have
// different heights. The snapshot belongs only to this move.
export function captureCardMove(card, neighbor) {
  const before = [card, neighbor].filter(Boolean).map((node) => ({
    id: node.id, rect: node.getBoundingClientRect(),
  }));

  return function restorePosition() {
    const moved = document.getElementById(before[0].id);
    if (!moved) return;
    const shift = moved.getBoundingClientRect().top - Math.max(headerOffset, before[0].rect.top);
    if (Math.abs(shift) >= 1) window.scrollBy(0, shift);
    if (reduceMotion()) return;

    for (const { id, rect: previous } of before) {
      const card = document.getElementById(id);
      if (!card?.animate) continue;
      const rect = card.getBoundingClientRect();
      const dx = previous.left - rect.left;
      const dy = previous.top - rect.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      card.animate(buildReorderKeyframes(card, dx, dy, card === moved), {
        duration: 210, easing: EASING,
      });
    }
  };
}
