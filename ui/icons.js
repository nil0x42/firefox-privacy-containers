export const MOVE_DOWN_ICON_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 19 6-6h-4V5h-4v8H6l6 6Z" fill="currentColor"/></svg>';

export function createSvgIcon(svgMarkup, documentValue = document) {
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
  return documentValue.importNode(icon, true);
}

export function setSvgIcon(target, svgMarkup) {
  target.replaceChildren(createSvgIcon(svgMarkup, target.ownerDocument));
}
