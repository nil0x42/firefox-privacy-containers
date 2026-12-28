import { DATA_TYPES, entryScope, filterEntries, selectRange, tabLabel } from "../domain/site-data.js";
import { readStorageValues } from "../utils/site-data.js";
import { actionButton, createCheckbox, element } from "./dom.js";
import { containerLabel } from "./picker.js";

const PAGE_SIZE = 100;
const PREVIEW_LENGTH = 80;
const sorter = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function preview(value) {
  if (value == null) return "Unavailable";
  if (value.length <= PREVIEW_LENGTH) return value || "(empty string)";
  return value.slice(0, PREVIEW_LENGTH - 1).replace(/\p{Surrogate}$/u, "") + "…";
}

export function createSiteTable(root, { renderTag, open, onDelete, signal }) {
  const count = root.querySelector("#site-count");
  const clear = root.querySelector("#site-clear");
  const deselect = root.querySelector("#site-deselect");
  const remove = root.querySelector("#site-delete");
  const all = root.querySelector("#site-all");
  const headers = root.querySelectorAll("[data-sort]");
  const body = root.querySelector("tbody");
  const empty = root.querySelector("#site-empty");
  const pages = root.querySelector("#site-pages");
  const prev = root.querySelector("#site-prev");
  const next = root.querySelector("#site-next");
  const selection = new Set();
  let anchor = null;
  let page = 0;
  let rows;
  let filters;
  let entries = [];
  let displayed = [];
  let choices;
  let order = "host";
  let direction = 1;
  let summary = "";
  let active = null;
  let previews;
  signal.addEventListener("abort", () => previews?.abort());

  function syncSelection() {
    const n = selection.size;
    all.checked = n > 0 && n === entries.length;
    all.indeterminate = n > 0 && n !== entries.length;
    all.disabled = !entries.length;
    all.title = `Select all ${entries.length} filtered entries`;
    deselect.hidden = remove.hidden = !n;
    clear.hidden = n > 0;
    count.textContent = n ? `${n} selected of ${entries.length}` : summary;
    body.querySelectorAll("input").forEach((checkbox, i) => {
      checkbox.checked = selection.has(entries[page * PAGE_SIZE + i]);
    });
  }

  function resetSelection() {
    selection.clear();
    anchor = null;
    syncSelection();
  }

  all.onchange = () => {
    anchor = null;
    if (all.checked) {
      entries.forEach((entry) => selection.add(entry));
      syncSelection();
    } else resetSelection();
  };
  deselect.onclick = resetSelection;
  remove.onclick = () => onDelete([...selection]);

  function clearActive() {
    body.querySelector(".is-active")?.classList.remove("is-active");
    active = null;
  }

  async function loadPreviews(cells) {
    previews?.abort();
    if (!cells.size) return;
    previews = new window.AbortController();
    const { signal } = previews;
    try {
      // One extra character distinguishes a full preview from a longer value.
      const values = await readStorageValues(browser, [...cells.keys()], { signal, limit: PREVIEW_LENGTH + 1 });
      for (const [entry, cell] of cells) cell.textContent = preview(values.get(entry));
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }

  function createRow(entry, cells) {
    const row = element("tr");
    if (active === entry) row.classList.add("is-active");
    const { name, host, type, storeId } = entry;
    const container = choices.get(storeId);
    const scope = entryScope(entry);
    const accessibleName = [name || "(empty)", host, containerLabel(container), DATA_TYPES[type], scope].join(", ");
    const checkbox = createCheckbox(false);
    checkbox.setAttribute("aria-label", `Select ${accessibleName}`);
    const check = element("td");
    check.append(checkbox);
    const identity = element("td");
    identity.title = containerLabel(container);
    identity.append(renderTag(container));
    const badge = element("td");
    badge.append(element("span", `site-type is-${type}`, DATA_TYPES[type]));
    const key = element("td");
    const nameButton = actionButton(name || "(empty)", null, "site-name");
    nameButton.title = name || "(empty)";
    nameButton.setAttribute("aria-label", `Inspect ${accessibleName}`);
    key.append(nameButton);
    const value = element("td", "site-value");
    if (entry.cookie) value.textContent = preview(entry.cookie.value);
    else if (type === "cache") value.textContent = "—";
    else {
      value.textContent = "…";
      cells.set(entry, value);
    }
    const context = element("td", "site-scope", type === "session" && entry.page.title
      ? tabLabel(entry.page) : scope);
    context.title = scope;
    const domain = element("td", "site-host", host);
    domain.title = host;
    row.append(check, domain, identity, badge, key, value, context);
    row.onclick = (event) => {
      if (check.contains(event.target)) {
        if (event.target !== checkbox) checkbox.checked = !checkbox.checked;
        selectRange(entries, selection, event.shiftKey ? anchor : null, entry, checkbox.checked);
        anchor = entry;
        syncSelection();
      } else if (open(entry)) {
        clearActive();
        active = entry;
        row.classList.add("is-active");
      }
    };
    return row;
  }

  function renderPage(keepScroll = false) {
    const start = page * PAGE_SIZE;
    const slice = entries.slice(start, start + PAGE_SIZE);
    if (slice.length !== displayed.length || slice.some((entry, i) => entry !== displayed[i])) {
      const cells = new Map();
      body.replaceChildren(...slice.map((entry) => createRow(entry, cells)));
      loadPreviews(cells);
      displayed = slice;
    }
    if (!keepScroll) root.querySelector(".site-scroll").scrollTop = 0;
    empty.hidden = entries.length > 0;
    pages.hidden = entries.length <= PAGE_SIZE;
    pages.querySelector("span").textContent = `${start + 1}–${Math.min(start + PAGE_SIZE, entries.length)} of ${entries.length}`;
    prev.disabled = page === 0;
    next.disabled = start + PAGE_SIZE >= entries.length;
    syncSelection();
  }

  function sort() {
    for (const header of headers) {
      if (header.dataset.sort === order) {
        header.parentElement.setAttribute("aria-sort", direction === 1 ? "ascending" : "descending");
      } else header.parentElement.removeAttribute("aria-sort");
    }
    function sortKey(entry) {
      if (order === "storeId") return choices.get(entry.storeId).name;
      if (order === "type") return DATA_TYPES[entry.type];
      return entry[order];
    }
    const compare = (a, b) => a === b ? 0 : sorter.compare(a, b);
    rows.sort((a, b) => direction * (
      compare(sortKey(a), sortKey(b)) || compare(a.host, b.host) ||
      compare(a.storeId, b.storeId) || compare(a.name, b.name) ||
      compare(entryScope(a), entryScope(b))
    ));
  }

  for (const header of headers) {
    header.onclick = () => {
      direction = order === header.dataset.sort ? -direction : 1;
      order = header.dataset.sort;
      sort();
      showResults();
    };
  }
  prev.onclick = () => { page--; renderPage(); };
  next.onclick = () => { page++; renderPage(); };

  function showResults(refresh = false) {
    const { visible, counts, hosts, stores } = filterEntries(rows, filters);
    entries = visible;
    const previousPage = page;
    const lastPage = Math.max(0, Math.ceil(entries.length / PAGE_SIZE) - 1);
    page = refresh ? Math.min(page, lastPage) : 0;
    anchor = null;
    summary = `${entries.length} ${entries.length === 1 ? "entry" : "entries"} · ${hosts} domain${hosts === 1 ? "" : "s"} · ${stores} container${stores === 1 ? "" : "s"}`;
    if (selection.size) {
      const remaining = new Set(entries);
      for (const entry of selection) {
        if (!remaining.has(entry)) selection.delete(entry);
      }
    }
    renderPage(refresh && previousPage === page);
    return counts;
  }

  function update(source, containers, criteria, message) {
    const refresh = filters === criteria && source !== rows && !message;
    filters = criteria;
    choices = containers;
    // Filter the same ordered snapshot on each keystroke.
    if (source !== rows) {
      selection.clear();
      rows = source;
      sort();
    }
    empty.textContent = message || (filters.domains.length && !filters.search.trim()
      ? "No entries visible. Use Clear sites… to clear saved storage and IndexedDB."
      : "No matching entries. Try changing the filters.");
    return showResults(refresh);
  }

  return { update, clearActive, resetSelection };
}
