let currentNoteId = null;

function countText(body) {
  const trimmed = (body || "").trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  return { words, chars: (body || "").length };
}

async function getSummary() {
  if (!currentNoteId) return "No note open";
  const [{ body }, cfg] = await Promise.all([
    notes.read(currentNoteId),
    settings.get()
  ]);
  const { words, chars } = countText(body);
  return cfg.includeChars ? `${words} words, ${chars} chars` : `${words} words`;
}

events.on("note-opened", (ev) => {
  currentNoteId = ev && ev.id ? ev.id : null;
});

ui.addCommand({
  id: "show-word-count",
  title: "Show Word Count",
  async run() {
    await ui.toast(await getSummary());
  }
});

ui.addSidebarSection({
  id: "word-count-panel",
  title: "Word Count",
  async render() {
    const summary = await getSummary();
    return `<div class="word-count">${summary}</div>`;
  }
});
