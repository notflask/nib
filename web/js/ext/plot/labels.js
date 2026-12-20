let katex;
export async function prepare(source) {
  if (source.includes("$")) katex = (await import("katex")).default;
}
export function renderLabel(text) {
  return String(text)
    .split(/(\$[^$]+\$)/g)
    .map((part, i) =>
      i % 2 && katex
        ? katex.renderToString(part.slice(1, -1), { throwOnError: false, maxSize: 10, maxExpand: 200 })
        : part.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    )
    .join("");
}
