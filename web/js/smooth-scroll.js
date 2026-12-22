// Keep native input in charge. A new destination supersedes the current flight.
const flights = new Map();
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
function enabled() {
  const { motion, smoothScroll } = document.documentElement.dataset;
  return motion !== "off" && smoothScroll !== "off" && !reduced.matches;
}
for (const type of ["wheel", "touchstart", "pointerdown"]) {
  window.addEventListener(type, () => flights.clear(), { capture: true, passive: true });
}

export function destination(box) {
  return flights.get(box)?.top ?? box.scrollTop;
}

export function scrollToY(box, y) {
  const top = Math.max(0, Math.min(y, box.scrollHeight - box.clientHeight));
  const start = box.scrollTop;
  flights.delete(box);
  if (!enabled() || Math.abs(top - start) < 1) {
    box.scrollTop = top;
    return;
  }
  const flight = { top };
  flights.set(box, flight);
  const time = performance.now();
  let last = start;
  function tick(now) {
    if (flights.get(box) !== flight) return;
    if (!box.isConnected || Math.abs(box.scrollTop - last) > 1) {
      flights.delete(box);
      return;
    }
    const t = enabled() ? Math.max(0, Math.min(1, (now - time) / 190)) : 1;
    box.scrollTop = top + (start - top) * (1 - t) ** 3;
    last = box.scrollTop;
    if (t < 1) requestAnimationFrame(tick);
    else flights.delete(box);
  }
  requestAnimationFrame(tick);
}

export function revealRect(node, rect, align) {
  for (let box = node.parentElement; box; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight || !/^(auto|scroll)$/.test(getComputedStyle(box).overflowY)) continue;
    const edge = box.getBoundingClientRect().top + box.clientTop;
    const above = rect.top - edge, below = rect.bottom - edge - box.clientHeight;
    const delta = align === "center" ? (above + below) / 2 :
      above < 0 && below < 0 ? Math.max(above, below) :
      above > 0 && below > 0 ? Math.min(above, below) : 0;
    scrollToY(box, box.scrollTop + delta);
    return true;
  }
  return false;
}

export function reveal(node, align = "nearest") {
  // the preview opens a folded section or a closed <details> before anything scrolls into it
  node?.dispatchEvent(new CustomEvent("pv-reveal", { bubbles: true }));
  if (node) revealRect(node, node.getBoundingClientRect(), align);
}
