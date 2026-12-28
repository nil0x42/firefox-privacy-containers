let inputMeasureContext = null;

export function element(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== "") node.textContent = text;
  return node;
}

export function actionButton(label, handler, className = "") {
  const button = element("button", className, label);
  button.type = "button";
  button.onclick = handler;
  return button;
}

export function checkboxLabel(label, input) {
  const wrapper = element("label", "site-check");
  wrapper.append(input, label);
  return wrapper;
}

export function requestDecision({ title, messages, actions }) {
  const dialog = document.getElementById("decision-dialog");
  if (!dialog || dialog.open) return Promise.resolve("cancel");

  const copy = document.getElementById("decision-copy");
  const actionRow = document.getElementById("decision-actions");
  document.getElementById("decision-title").textContent = title;
  copy.replaceChildren(...messages.map((message) =>
    typeof message === "string" ? element("p", "", message) : message,
  ));

  return new Promise((resolve) => {
    function finish(value) {
      dialog.close();
      dialog.oncancel = null;
      copy.onchange = null;
      copy.replaceChildren();
      actionRow.replaceChildren();
      resolve(value);
    }

    // Permission requests must run directly within the click handler.
    actionRow.replaceChildren(...actions.map((action) => actionButton(
      action.label,
      () => finish(action.run ? action.run() : action.value),
      action.className || "subtle-button",
    )));
    function updateActions() {
      actions.forEach(({ enabled }, index) => {
        if (enabled) actionRow.children[index].disabled = !enabled();
      });
    }
    copy.onchange = updateActions;
    updateActions();
    dialog.oncancel = (event) => {
      event.preventDefault();
      finish("cancel");
    };
    dialog.showModal();
  });
}

export function createHelp(text) {
  const help = actionButton("?", (event) => event.preventDefault(), "help-button");
  help.title = text;
  help.setAttribute("aria-label", text);
  return help;
}

export function createField(labelText, control, helpText, options = {}) {
  const { layout = "stacked", compact = false } = options;
  const wrapper = element("div", "form-field field");
  if (layout === "inline") {
    wrapper.classList.add("is-inline");
  }
  if (compact) {
    wrapper.classList.add("is-compact");
  }

  const top = element("span", "field-label");
  top.append(element("span", "", labelText));
  if (helpText) top.append(createHelp(helpText));
  wrapper.append(top, control);
  return wrapper;
}

export function createPanel(title, subtitle) {
  const panel = element("section", "panel");
  panel.append(element("h2", "", title));
  if (subtitle) panel.append(element("p", "panel-subtitle", subtitle));
  return panel;
}

export function createInput(value, placeholder, type = "text") {
  const input = document.createElement("input");
  input.type = type;
  input.value = value || "";
  if (placeholder) {
    input.placeholder = placeholder;
  }
  return input;
}

export function createTextarea(value, rows) {
  const textarea = element("textarea", "textarea-field-control");
  textarea.value = value || "";
  if (rows) {
    textarea.rows = rows;
  }
  return textarea;
}

export function syncAutoWidthTextInput(
  input,
  fallbackText,
  minimumWidth = 136,
) {
  if (!input) {
    return;
  }

  if (!inputMeasureContext) {
    inputMeasureContext = document.createElement("canvas").getContext("2d");
  }

  if (!inputMeasureContext) {
    input.style.width = `${minimumWidth}px`;
    return;
  }

  const computed = window.getComputedStyle(input);
  inputMeasureContext.font = computed.font;
  const text = input.value || fallbackText || input.placeholder || "";
  const metricsWidth = inputMeasureContext.measureText(text).width;
  const paddingLeft = parseFloat(computed.paddingLeft || "0") || 0;
  const paddingRight = parseFloat(computed.paddingRight || "0") || 0;
  const borderLeft = parseFloat(computed.borderLeftWidth || "0") || 0;
  const borderRight = parseFloat(computed.borderRightWidth || "0") || 0;
  const nextWidth = Math.ceil(
    Math.max(
      minimumWidth,
      metricsWidth + paddingLeft + paddingRight + borderLeft + borderRight + 8,
    ),
  );

  input.style.width = `${nextWidth}px`;
}

export function createCheckbox(checked) {
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = Boolean(checked);
  return input;
}

export function createSelect(options, selectedValue) {
  const select = document.createElement("select");

  options.forEach((optionData) => {
    const option = document.createElement("option");
    option.value = optionData.value;
    option.textContent = optionData.label;
    option.selected = optionData.value === selectedValue;
    select.appendChild(option);
  });

  return select;
}
