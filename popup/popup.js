import { compileRuntime } from "../domain/config.js";
import { getHostRuleDecisionForNormalizedHost } from "../domain/host-rules.js";
import { buildRequestContext, getEffectiveCookieStoreId } from "../domain/hosts.js";
import {
  getProxyTypeLabel,
  resolveCompiledProxyRoute,
  resolveProxyAssignment,
} from "../domain/proxies.js";
import { getActionableTabValidation } from "../domain/tabs.js";
import * as Container from "../domain/containers.js";
import * as OptionsUi from "../domain/ui-state.js";
import { getConfigBundle } from "../options/config-client.js";
import { getCookies } from "../utils/cookies.js";
import { setSvgIcon as setIcon } from "../ui/icons.js";

const WAND_ICON_SVG =
  '<svg viewBox="0 0 576 512" aria-hidden="true"><path d="M343 39.1C348.8 16.4 381.2 16.4 387 39.1L394.5 68.4C398.2 82.9 409.6 94.3 424.1 98L453.4 105.5C476.1 111.3 476.1 143.7 453.4 149.5L424.1 157C409.6 160.7 398.2 172.1 394.5 186.6L387 215.9C381.2 238.6 348.8 238.6 343 215.9L335.5 186.6C331.8 172.1 320.4 160.7 305.9 157L276.6 149.5C253.9 143.7 253.9 111.3 276.6 105.5L305.9 98C320.4 94.3 331.8 82.9 335.5 68.4L343 39.1zM496 0C504.8 0 512 7.2 512 16L512 64L560 64C568.8 64 576 71.2 576 80C576 88.8 568.8 96 560 96L512 96L512 144C512 152.8 504.8 160 496 160C487.2 160 480 152.8 480 144L480 96L432 96C423.2 96 416 88.8 416 80C416 71.2 423.2 64 432 64L480 64L480 16C480 7.2 487.2 0 496 0zM53.6 377.4L309.5 121.5C318.9 112.1 334.1 112.1 343.4 121.5L390.5 168.6C399.9 178 399.9 193.2 390.5 202.5L134.6 458.4C125.2 467.8 110 467.8 100.7 458.4L53.6 411.3C44.2 401.9 44.2 386.7 53.6 377.4zM19.7 445.3C31.7 433.3 51.1 433.3 63.1 445.3L66.7 448.9C78.7 460.9 78.7 480.3 66.7 492.3L50.3 508.7C42.1 516.9 30.4 521.4 18.8 520.9C8.4 520.4 0 512 0 501.6C-.5 490 4 478.3 12.2 470.1L28.6 453.7 19.7 445.3z" fill="currentColor"/></svg>';
const state = {
  context: null,
  isBusy: false,
  tab: null,
};

const TAB_ACTIONS = [
  {
    label: "Bypass blocked paste",
    help: "Allow pasting on the current page. Embedded frames are unaffected.",
    func: allowPasteOnPage,
    success: "Paste blocking bypassed",
  },
  {
    label: "Bypass blocked text selection",
    help: "Restore text selection on the current page. Embedded frames are unaffected.",
    func: allowSelectOnPage,
    success: "Text selection blocking bypassed",
  },
  {
    label: "Enable disabled inputs",
    help: "Re-enable disabled form fields on the current page. Embedded frames are unaffected.",
    func: enableInputsOnPage,
    success: "Disabled inputs enabled",
  },
];

function getHostname(url) {
  try {
    return new URL(url).hostname || url;
  } catch (_) {
    return String(url || "");
  }
}

function getTargetLabel(tab) {
  return getHostname(tab.url || "") || "this tab";
}

function showStatus(message, isError) {
  const status = document.getElementById("status");
  status.hidden = !message;
  status.className = isError ? "status error" : "status ok";
  status.textContent = message || "";
}

function createHelpButton(text) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "help-button";
  button.textContent = "?";
  button.title = text;
  button.setAttribute("aria-label", text);
  button.onclick = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  return button;
}

async function getActiveBrowserTab() {
  const [tab] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });

  const validation = getActionableTabValidation(
    tab,
    browser.runtime.getURL(""),
  );
  if (!validation.valid) {
    return null;
  }

  return tab;
}

function allowPasteOnPage() {
  if (window.__privacyContainersAllowPaste) {
    return;
  }

  const handler = (event) => {
    if (event.type === "beforeinput" && event.inputType !== "insertFromPaste") {
      return;
    }

    event.stopImmediatePropagation();
  };

  window.__privacyContainersAllowPaste = handler;
  ["beforeinput", "paste"].forEach((type) => {
    document.addEventListener(type, handler, true);
  });
}

function allowSelectOnPage() {
  if (!window.__privacyContainersAllowSelect) {
    const handler = (event) => {
      event.stopImmediatePropagation();
    };

    window.__privacyContainersAllowSelect = handler;
    document.addEventListener("selectstart", handler, true);
  }

  if (!document.getElementById("__privacy-containers-user-select")) {
    const style = document.createElement("style");
    style.id = "__privacy-containers-user-select";
    style.textContent = `
      * {
        user-select: auto !important;
        -webkit-user-select: auto !important;
        -moz-user-select: auto !important;
      }
    `;
    document.documentElement.appendChild(style);
  }
}

function enableInputsOnPage() {
  document.querySelectorAll(":disabled").forEach((element) => {
    element.disabled = false;
  });
}

function renderTarget() {
  const title = document.getElementById("target-title");
  const meta = document.getElementById("target-meta");

  if (!state.tab) {
    title.textContent = "No active web tab available";
    meta.textContent =
      "Switch to an http or https tab, then click the add-on icon again.";
    return;
  }

  title.textContent = state.tab.title || getTargetLabel(state.tab);
  meta.textContent = getTargetLabel(state.tab);
}

function createOptionsLink(label, tabId, targetId, className = "") {
  const link = document.createElement("a");
  link.className = className ? `context-link ${className}` : "context-link";
  link.href = OptionsUi.buildOptionsTargetUrl(browser, tabId, targetId);
  link.textContent = label;

  const openLink = (event) => {
    const isPrimaryClick = event.type === "click" && event.button === 0;
    const isMiddleClick = event.type === "auxclick" && event.button === 1;
    if (!isPrimaryClick && !isMiddleClick) {
      return;
    }

    event.preventDefault();
    const active = tabId === "site-data" && OptionsUi.shouldHandleOptionsLinkClick(event);
    browser.tabs.create({ active, url: link.href }).catch((error) => {
      showStatus(error.message || "Failed to open configuration.", true);
    });
  };

  link.onclick = openLink;
  link.onauxclick = openLink;
  return link;
}

function createContainerLink(container) {
  const link = createOptionsLink(
    container.name,
    "containers",
    container.cookieStoreId,
    "container-link",
  );
  const marker = document.createElement("span");
  marker.className = "container-marker";
  marker.setAttribute("aria-hidden", "true");
  if (container.iconUrl) {
    const image = document.createElement("img");
    image.src = container.iconUrl;
    image.alt = "";
    marker.appendChild(image);
  } else {
    marker.classList.add("is-dot");
  }
  if (container.color && container.color !== "toolbar") {
    marker.style.setProperty("--container-color", container.color);
  }
  link.prepend(marker);
  return link;
}

function createContextRow(label, content, detail = "") {
  const row = document.createElement("div");
  row.className = "context-row";

  const labelNode = document.createElement("span");
  labelNode.className = "context-label";
  labelNode.textContent = label;

  const value = document.createElement("div");
  value.className = "context-value";
  if (content && typeof content === "object" && content.nodeType) {
    value.appendChild(content);
  } else {
    value.textContent = String(content || "");
  }

  if (detail) {
    const detailNode = document.createElement("span");
    detailNode.className = "context-detail";
    detailNode.textContent = detail;
    value.appendChild(detailNode);
  }

  row.append(labelNode, value);
  return row;
}

function getProxyDetail(proxy) {
  if (!proxy) {
    return "";
  }

  const parts = [getProxyTypeLabel(proxy.type)];
  if (proxy.host && proxy.port) {
    parts.push(`${proxy.host}:${proxy.port}`);
  }
  return parts.join(" · ");
}

function createRouteContent(context) {
  const content = document.createElement("span");
  content.className = `route-value is-${context.route.kind}`;
  const { assignment, route } = context;

  if (assignment.status === "invalid-reference") {
    content.append("Blocked — ");
    if (assignment.proxy) {
      content.appendChild(
        createOptionsLink(
          assignment.displayName,
          "proxies",
          assignment.proxyId,
        ),
      );
    } else {
      content.append("missing proxy");
    }
    return content;
  }

  if (route.kind === "proxy" && assignment.proxy) {
    return createOptionsLink(
      assignment.displayName,
      "proxies",
      assignment.proxyId,
    );
  }

  if (route.kind === "direct" && route.plan && assignment.proxy) {
    const reason = route.reason === "local-host" ? "local bypass" : "host bypass";
    content.append(`Direct — ${reason} via `);
    content.appendChild(
      createOptionsLink(
        assignment.displayName,
        "proxies",
        assignment.proxyId,
      ),
    );
    return content;
  }

  content.textContent = route.kind === "blocked" ? "Blocked" : "Direct";
  return content;
}

function createHeadersDetails(headerPlan) {
  const details = document.createElement("details");
  details.className = "context-headers";

  const summary = document.createElement("summary");
  summary.textContent = `Headers · ${headerPlan.headers.length}`;
  details.appendChild(summary);

  const list = document.createElement("div");
  list.className = "context-header-list";
  headerPlan.headers.forEach((header) => {
    const entry = document.createElement("div");
    entry.className = "context-header-entry";
    const name = document.createElement("span");
    name.className = "context-header-name";
    name.textContent = `${header.name}:`;
    const value = document.createElement("span");
    value.className = "context-header-value";
    value.textContent = header.value;
    entry.append(name, value);
    list.appendChild(entry);
  });
  details.appendChild(list);
  return details;
}

function renderTabContext() {
  const root = document.getElementById("tab-context");
  root.textContent = "";

  if (!state.tab || !state.context) {
    root.hidden = true;
    return;
  }

  const context = state.context;
  const containerContent = context.container.exists
    ? createContainerLink(context.container)
    : context.container.name;
  root.appendChild(createContextRow("Container", containerContent));

  if (context.assignment && context.route) {
    const routeDetail = context.assignment.status === "invalid-reference"
      ? context.assignment.reason
      : getProxyDetail(context.assignment.proxy);
    const routeRow = createContextRow(
      "Route",
      createRouteContent(context),
      routeDetail,
    );
    routeRow.title =
      "Estimated for the current main URL as a GET request. Subrequests may use another route.";
    root.appendChild(routeRow);
  } else {
    root.appendChild(createContextRow("Route", "Unavailable"));
  }

  if (context.hostDecision) {
    const ruleName = context.hostDecision.ruleName || "Unnamed Host Rule";
    const hostRule = document.createElement("span");
    hostRule.className = "host-rule-value";
    hostRule.appendChild(
      createOptionsLink(ruleName, "host-rules", context.hostDecision.ruleId),
    );
    const decision = document.createElement("span");
    decision.className = `decision is-${context.hostDecision.decision}`;
    decision.textContent = context.hostDecision.decision === "block"
      ? "Blocked"
      : "Allowed";
    hostRule.appendChild(decision);
    root.appendChild(createContextRow("Host Rule", hostRule));
  }

  const cookies = document.createElement("span");
  cookies.textContent = Number.isInteger(context.cookieCount) ? String(context.cookieCount) : "Unavailable";
  cookies.title = "Cookies matching the current page URL in this container.";
  if (!state.tab.incognito && context.container.exists) {
    cookies.append(createOptionsLink("Manage site data", "site-data", state.tab.id, "site-data-link"));
  }
  root.appendChild(createContextRow("Cookies", cookies));

  if (context.headerPlan) {
    root.appendChild(createHeadersDetails(context.headerPlan));
  }

  root.hidden = false;
}

function getCurrentContainer(containers, cookieStoreId, identitiesAvailable) {
  const container = Container.getContainerSlots(containers).find(
    (entry) => entry.cookieStoreId === cookieStoreId,
  );
  if (container) {
    return { ...container, exists: true };
  }

  return {
    cookieStoreId,
    exists: !identitiesAvailable,
    name: identitiesAvailable
      ? `Missing container (${Container.getContainerTechnicalLabel(cookieStoreId)})`
      : Container.getContainerTechnicalLabel(cookieStoreId) || "Unavailable",
  };
}

async function loadTabContext() {
  if (!state.tab) {
    state.context = null;
    renderTabContext();
    return;
  }

  const [bundleResult, containersResult, cookiesResult] = await Promise.allSettled([
    Promise.resolve().then(() => getConfigBundle()),
    Promise.resolve().then(() => browser.contextualIdentities.query({})),
    Promise.resolve().then(() => getCookies(browser, state.tab.cookieStoreId, { url: state.tab.url })),
  ]);
  const containers = containersResult.status === "fulfilled"
    ? containersResult.value
    : [];
  const cookieStoreId = getEffectiveCookieStoreId(state.tab.cookieStoreId);
  const context = {
    assignment: null,
    container: getCurrentContainer(
      containers,
      cookieStoreId,
      containersResult.status === "fulfilled",
    ),
    cookieCount: cookiesResult.status === "fulfilled"
      ? cookiesResult.value.length
      : null,
    cookieStoreId,
    headerPlan: null,
    hostDecision: null,
    route: null,
  };

  if (bundleResult.status === "fulfilled") {
    const config = bundleResult.value.config;
    const runtime = compileRuntime(config, containers);
    const requestContext = buildRequestContext({
      cookieStoreId,
      method: "GET",
      url: state.tab.url,
    });
    context.assignment = resolveProxyAssignment(config, cookieStoreId);
    context.route = resolveCompiledProxyRoute(
      runtime.proxyRuntime,
      requestContext,
    );
    context.hostDecision = getHostRuleDecisionForNormalizedHost(
      runtime.hostRuleRuntime,
      context.route.context.normalizedHost || getHostname(state.tab.url),
      cookieStoreId,
    );
    context.headerPlan = runtime.headerRuntime.planByContainerId[cookieStoreId] || null;
  }

  state.context = context;
  renderTabContext();
}

async function runAction(action) {
  if (!state.tab || state.isBusy) {
    return;
  }

  state.isBusy = true;
  syncActionAvailability();
  showStatus("", false);

  try {
    await browser.scripting.executeScript({ target: { tabId: state.tab.id }, func: action.func });
    showStatus(`${action.success} for ${getTargetLabel(state.tab)}.`, false);
  } catch (error) {
    const message = error && error.message
      ? error.message
      : "Action failed on this tab.";
    showStatus(message, true);
  } finally {
    state.isBusy = false;
    syncActionAvailability();
  }
}

function syncActionAvailability() {
  document.querySelectorAll(".action-trigger").forEach((node) => {
    node.disabled = !state.tab || state.isBusy;
  });
}

function renderActions() {
  const root = document.getElementById("action-list");
  root.replaceChildren(...TAB_ACTIONS.map((action) => {
    const row = document.createElement("div");
    row.className = "action-row";

    const label = document.createElement("button");
    label.type = "button";
    label.className = "action-trigger";
    label.onclick = () => {
      runAction(action).catch(() => undefined);
    };
    const icon = document.createElement("span");
    icon.className = "action-trigger-icon";
    setIcon(icon, WAND_ICON_SVG);
    label.appendChild(icon);

    const text = document.createElement("span");
    text.className = "action-trigger-text";
    text.textContent = action.label;
    label.appendChild(text);

    row.append(label, createHelpButton(action.help));
    return row;
  }));

  syncActionAvailability();
}

function bindEvents() {
  document.getElementById("open-settings").onclick = async () => {
    await browser.runtime.openOptionsPage();
    window.close();
  };
}

async function main() {
  bindEvents();
  state.tab = await getActiveBrowserTab();
  renderTarget();
  renderActions();
  await loadTabContext();
}

if (typeof document !== "undefined") {
  main().catch((error) => {
    showStatus(error.message || "Failed to initialize popup.", true);
  });
}

export { main };
