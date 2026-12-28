import { cookieEntry } from "../domain/cookies.js";
import { formatHostname } from "../domain/hosts.js";
import { DATA_TYPES, entryScope, matchesDomain, pageScope, parseDomains } from "../domain/site-data.js";
import { readValue } from "../utils/site-data.js";
import {
  actionButton, checkboxLabel, createCheckbox, createField, createInput, createSelect,
  createTextarea, element,
} from "./dom.js";
import { containerLabel } from "./picker.js";

const SAME_SITE = [
  { value: "unspecified", label: "Unspecified" },
  { value: "no_restriction", label: "None" },
  { value: "lax", label: "Lax" },
  { value: "strict", label: "Strict" },
];

function field(title, control) {
  control.setAttribute("aria-label", title);
  control.autocomplete = "off";
  control.spellcheck = false;
  return createField(title, control);
}

function localDate(seconds) {
  const date = new Date(seconds * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, -1);
}

function cookieFields(form, cookie) {
  const sameSite = createSelect(SAME_SITE, cookie?.sameSite ?? "unspecified");
  const secure = createCheckbox(cookie?.secure ?? true);
  const httpOnly = createCheckbox(cookie?.httpOnly);
  const session = createCheckbox(cookie?.session ?? true);
  const expiration = createInput(cookie?.expirationDate ? localDate(cookie.expirationDate) : "", "", "datetime-local");
  const initialExpiration = expiration.value;
  expiration.step = "any";
  const expiryField = field("Expires (local time)", expiration);
  session.onchange = () => {
    expiryField.hidden = session.checked;
    expiration.disabled = session.checked;
    expiration.required = !session.checked;
  };
  session.onchange();
  const flags = element("div", "entry-flags");
  flags.append(checkboxLabel("Secure", secure), checkboxLabel("HttpOnly", httpOnly),
    checkboxLabel("Session", session));
  form.append(flags, field("SameSite", sameSite), expiryField);

  return () => ({
    secure: secure.checked,
    httpOnly: httpOnly.checked,
    sameSite: sameSite.value,
    session: session.checked,
    expirationDate: session.checked ? undefined :
      initialExpiration && initialExpiration === expiration.value ? cookie.expirationDate :
        new Date(expiration.value).getTime() / 1000,
  });
}

function creationFields(form, choices, pages, filters) {
  const selectedType = filters.types.length === 1 && filters.types[0] !== "cache" ? filters.types[0] : "cookie";
  const type = createSelect(Object.entries(DATA_TYPES)
    .filter(([id]) => id !== "cache")
    .map(([value, label]) => ({ value, label })), selectedType);
  const store = createSelect([
    { value: "", label: "Choose a container" },
    ...(filters.stores.length ? filters.stores : [...choices.keys()])
      .map((value) => ({ value, label: containerLabel(choices.get(value)) })),
  ], filters.stores.length === 1 ? filters.stores[0] : "");
  store.required = true;
  const destination = element("div", "entry-fields");
  form.append(field("Type", type), field("Container", store), destination);
  const name = createInput("");
  const domain = createInput(filters.domains.length === 1 ? filters.domains[0] : "", "example.com");
  const path = createInput("/");
  const hostOnly = createCheckbox(true);
  const attributes = element("fieldset", "entry-fields");
  const readAttributes = cookieFields(attributes, null);
  const nameField = field("Name", name);
  let pageSelect;

  function updateDestination() {
    const isCookie = type.value === "cookie";
    attributes.hidden = attributes.disabled = !isCookie;
    name.required = isCookie;
    if (isCookie) {
      domain.required = true;
      destination.replaceChildren(field("Domain", domain), checkboxLabel("Host only", hostOnly),
        field("Path", path), nameField);
    } else {
      const options = pages.flatMap((page, index) => {
        if (page.storeId !== store.value || !page.types.includes(type.value) ||
            !matchesDomain(page.host, filters.domains, filters.subdomains)) return [];
        return [{ value: String(index), label: pageScope(page, type.value) }];
      });
      const matching = options.filter(({ value }) => filters.domains.includes(pages[value].host));
      const selected = matching.length === 1 ? matching[0] : options.length === 1 ? options[0] : null;
      const label = options.length || !store.value ? "Choose an open page" : "No matching open pages";
      pageSelect = createSelect([{ value: "", label }, ...options], selected?.value || "");
      pageSelect.required = true;
      destination.replaceChildren(field("Origin", pageSelect), nameField);
    }
  }

  type.onchange = updateDestination;
  store.onchange = updateDestination;
  updateDestination();
  return {
    attributes,
    build(value) {
      if (type.value !== "cookie") {
        const page = pages[pageSelect.value];
        if (!page) throw new Error("Choose a matching open page.");
        return { page, storeId: store.value, type: type.value, name: name.value, host: page.host, value };
      }
      const hosts = parseDomains(domain.value);
      if (hosts.length !== 1) throw new Error("Enter a single hostname without a port or path.");
      const host = formatHostname(hosts[0]);
      if (!hostOnly.checked && (host.includes(":") || /^\d+(\.\d+){3}$/.test(host))) {
        throw new Error("IP addresses require a host-only cookie.");
      }
      return cookieEntry({
        storeId: store.value, name: name.value, path: path.value, value,
        domain: hostOnly.checked ? host : `.${host}`, hostOnly: hostOnly.checked,
        firstPartyDomain: "", ...readAttributes(),
      });
    },
  };
}

function detailsFor(entry, choice) {
  const list = element("dl", "entry-details");
  function add(label, text) {
    list.append(element("dt", "", label), element("dd", "", text));
  }
  add("Name", entry.name || "(empty)");
  add("Container", containerLabel(choice));
  if (entry.cookie) {
    const c = entry.cookie;
    add("Domain", c.domain);
    add("Path", c.path);
    if (c.firstPartyDomain) add("First party", c.firstPartyDomain);
    if (c.partitionKey) {
      add("Partition", c.partitionKey.topLevelSite);
      if (c.partitionKey.hasCrossSiteAncestor != null) {
        add("Cross-site ancestor", c.partitionKey.hasCrossSiteAncestor ? "Yes" : "No");
      }
    }
    add("Expires", c.session ? "Session" : new Date(c.expirationDate * 1000).toLocaleString());
    add("SameSite", SAME_SITE.find(({ value }) => value === c.sameSite)?.label || c.sameSite);
    add("Attributes", [c.hostOnly && "Host only", c.secure && "Secure", c.httpOnly && "HttpOnly"]
      .filter(Boolean).join(" · ") || "None");
  } else {
    add("Origin", entry.page.origin);
    if (entry.type === "session") {
      add("Tab", [entry.page.tabId, entry.page.title].filter(Boolean).join(" · "));
    }
  }
  return list;
}

export function createSiteEditor(dialog, { onSave, onDelete, onClose }) {
  const narrow = window.matchMedia?.("(max-width: 1080px)");
  let dirty = false;
  let revision = 0;

  function position() {
    if (dialog.open) dialog.close();
    if (narrow?.matches) dialog.showModal();
    else dialog.show();
  }

  function close(force = false) {
    if (!dialog.open) return true;
    if (!force && dirty && !window.confirm("Discard unsaved changes to this entry?")) return false;
    revision++;
    dirty = false;
    dialog.close();
    dialog.replaceChildren();
    narrow?.removeEventListener("change", position);
    onClose();
    return true;
  }

  dialog.oncancel = (event) => {
    event.preventDefault();
    if (!dialog.inert) close();
  };
  dialog.onkeydown = (event) => {
    if (event.key === "Escape" && !narrow?.matches) dialog.oncancel(event);
  };

  function show(entry, choices, pages, filters) {
    if (!close()) return false;
    const header = element("div", "entry-header");
    const title = element("h2", "", entry ? DATA_TYPES[entry.type] : "New entry");
    title.id = "entry-heading";
    const dismiss = actionButton("×", () => close(), "status-close-button");
    dismiss.setAttribute("aria-label", "Close details");
    header.append(title, dismiss);
    const body = element("div", "entry-body");
    const error = element("div", "inline-error");
    error.setAttribute("role", "alert");
    error.hidden = true;
    dialog.replaceChildren(header, body, error);
    let inspectedValue;

    function showError(text) {
      error.hidden = false;
      error.textContent = text;
      error.scrollIntoView?.({ block: "nearest" });
    }

    async function loadValue(callback) {
      const token = ++revision;
      try {
        const value = await readValue(browser, entry);
        if (token !== revision) return;
        if (inspectedValue !== undefined && inspectedValue !== value) {
          showError("This value changed. Refresh before editing.");
          return;
        }
        inspectedValue = value;
        callback(value);
      } catch {
        if (token === revision) showError("This entry is unavailable. Refresh to check the page.");
      }
    }

    function edit(previous) {
      const form = element("form", "entry-fields");
      const creation = entry ? null : creationFields(form, choices, pages, filters);
      if (entry) {
        form.append(element("strong", "entry-name", entry.name || "(empty)"),
          element("span", "muted", `${containerLabel(choices.get(entry.storeId))} · ${entry.host} · ${entryScope(entry)}`));
      }
      const value = createTextarea(previous ?? "", 5);
      const initialText = value.value;
      form.append(field("Value", value));
      const readAttributes = entry?.cookie ? cookieFields(form, entry.cookie) : null;
      if (creation) form.append(creation.attributes);
      const actions = element("div", "entry-actions");
      const save = element("button", "primary", entry ? "Save changes" : "Create entry");
      save.type = "submit";
      actions.append(actionButton("Cancel", () => close()), save);
      form.append(actions);
      form.oninput = () => { dirty = true; };
      form.onsubmit = async (event) => {
        event.preventDefault();
        if (save.disabled) return;
        error.hidden = true;
        save.disabled = true;
        try {
          const text = entry && value.value === initialText ? previous : value.value;
          const next = creation ? creation.build(text) :
            entry.cookie ? cookieEntry({ ...entry.cookie, ...readAttributes(), value: text }) :
              { ...entry, value: text };
          const issue = await onSave(next, entry?.cookie ?? previous);
          if (issue) showError(issue);
        } catch (issue) {
          showError(issue.message);
        } finally {
          save.disabled = false;
        }
      };
      body.replaceChildren(form);
      if (entry) value.focus();
    }

    if (entry) {
      body.append(detailsFor(entry, choices.get(entry.storeId)));
      const actions = element("div", "entry-actions");
      if (entry.type !== "cache") {
        const value = element("pre", "entry-value", "••••••••");
        const reveal = actionButton("Show value", () => {
          if (reveal.getAttribute("aria-pressed") === "true") {
            value.textContent = "••••••••";
            reveal.textContent = "Show value";
            reveal.setAttribute("aria-pressed", "false");
          } else {
            loadValue((text) => {
              value.textContent = text || "(empty string)";
              reveal.textContent = "Hide value";
              reveal.setAttribute("aria-pressed", "true");
            });
          }
        }, "subtle-button");
        reveal.setAttribute("aria-pressed", "false");
        body.append(reveal, value);
        actions.append(actionButton("Edit", () => loadValue(edit), "primary"));
      }
      actions.append(actionButton("Delete", () => onDelete([
        inspectedValue === undefined || entry.cookie ? entry : { ...entry, previous: inspectedValue },
      ]), "danger"));
      body.append(actions);
    } else {
      edit();
    }
    narrow?.addEventListener("change", position);
    position();
    return true;
  }

  return { show, close, get dirty() { return dirty; } };
}
