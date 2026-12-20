function todayTitle() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

ui.addCommand({
  id: "open-daily-note",
  title: "Open Today's Daily Note",
  async run() {
    const title = todayTitle();
    const all = await notes.list();
    const existing = all.find((n) => n.title === title && n.folder === "daily");
    if (existing) {
      await ui.toast(`Daily note exists: ${existing.title} (${existing.id})`);
      return;
    }
    const created = await notes.create({
      title,
      folder: "daily",
      body: `# ${title}\n\n`,
      tags: ["daily"]
    });
    await ui.toast(`Created daily note: ${created.title} (${created.id})`);
  }
});
