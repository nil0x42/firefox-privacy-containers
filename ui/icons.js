export const MOVE_DOWN_ICON_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 19 6-6h-4V5h-4v8H6l6 6Z" fill="currentColor"/></svg>';

// Only extension-owned, static SVG strings are passed to this helper.
const templates = new Map();

export function createSvgIcon(svgMarkup, documentValue = document) {
  const cached = templates.get(svgMarkup);
  if (cached?.ownerDocument === documentValue) return cached.cloneNode(true);
  const Parser = documentValue.defaultView?.DOMParser || DOMParser;
  const iconDocument = new Parser().parseFromString(svgMarkup, "text/html");
  const icon = iconDocument.body.firstElementChild;
  if (
    !icon ||
    icon.localName !== "svg" ||
    icon.namespaceURI !== "http://www.w3.org/2000/svg"
  ) {
    throw new Error("Invalid SVG icon markup");
  }
  const template = documentValue.importNode(icon, true);
  templates.set(svgMarkup, template);
  return template.cloneNode(true);
}

export function setSvgIcon(target, svgMarkup) {
  target.replaceChildren(createSvgIcon(svgMarkup, target.ownerDocument));
}
