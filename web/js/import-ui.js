import { invoke } from "@tauri-apps/api/core";
import { i18nObject, f, tx, txn } from "./i18n.js";

export const TEXT = i18nObject("import-ui", {
  command: "Import…", title: "Import notes", root: "Notes (no notebook)",
  destination: "Import into", files: "Choose files…", folder: "Choose folder…",
  help: "Markdown, HTML, Evernote (.enex), Notion (.zip), Bear (.textbundle), Apple Notes and Kindle My Clippings.txt",
  cancel: "Cancel", apply: "Import", reading: "Reading export…", writing: "Importing…",
  summary: (p) => `${txn(p.notes, "{n} note", "{n} notes")} · ${txn(p.updates, "{n} update", "{n} updates")} · ${txn(p.assets, "{n} attachment", "{n} attachments")}`,
  renamed: (n) => txn(n, "{n} name conflict will be renamed", "{n} name conflicts will be renamed"),
  empty: "No new notes or highlights found.",
  readError: "Couldn’t read this export. Check the format, permissions and size limits.",
  writeError: "Import stopped. Some files may already have been added.",
});

export function openImport(folders, current, refresh, request = invoke) {
  const d = document.createElement("dialog");
  d.className = "import-dialog";
  d.setAttribute("aria-label", TEXT.title);
  d.innerHTML = `<h2>${TEXT.title}</h2><label>${TEXT.destination}
    <select></select></label><p>${TEXT.help}</p>
    <section><button class="btn quiet">${TEXT.files}</button>
    <button class="btn quiet">${TEXT.folder}</button></section>
    <output aria-live="polite"></output><pre tabindex="0" hidden></pre>
    <footer><button class="btn quiet">${TEXT.cancel}</button>
    <button class="btn primary" hidden>${TEXT.apply}</button></footer>`;
  const select = d.querySelector("select");
  for (const f of ["", ...folders]) select.add(new Option(f || TEXT.root, f));
  select.value = current;
  const [files, folder, cancel, apply] = d.querySelectorAll("button");
  const status = d.querySelector("output");
  const conflicts = d.querySelector("pre");
  let plan, busy = false;
  function lock(value) {
    busy = value;
    cancel.disabled = apply.disabled = value;
    files.disabled = folder.disabled = select.disabled = value || !!plan;
  }
  async function pick(directory) {
    lock(true);
    status.textContent = TEXT.reading;
    try {
      plan = await request("preview_import", { directory, folder: select.value });
      status.textContent = !plan ? "" : plan.notes ? TEXT.summary(plan) : TEXT.empty;
      if (plan?.conflicts.length) {
        conflicts.hidden = false;
        conflicts.textContent = [TEXT.renamed(plan.conflicts.length), ...plan.conflicts].join("\n");
      }
      apply.hidden = !plan?.notes;
    } catch (e) {
      status.textContent = TEXT.readError + " " + e;
    } finally {
      lock(false);
      (apply.hidden ? cancel : apply).focus();
    }
  }
  files.onclick = () => pick(false);
  folder.onclick = () => pick(true);
  cancel.onclick = () => d.close();
  d.oncancel = e => { if (busy) e.preventDefault(); };
  d.onkeydown = e => e.stopPropagation();
  d.onclose = () => {
    if (plan) request("finish_import", { id: plan.id, commit: false }).catch(() => {});
    d.remove();
  };
  apply.onclick = async () => {
    lock(true);
    status.textContent = TEXT.writing;
    const id = plan.id;
    plan = null;
    try {
      await request("finish_import", { id, commit: true });
      d.close();
    } catch (e) {
      status.textContent = TEXT.writeError + " " + e;
      apply.hidden = conflicts.hidden = true;
      lock(false);
      cancel.focus();
    } finally { await refresh(); }
  };
  document.body.append(d);
  d.showModal();
  files.focus();
  return d;
}

export async function importSelftest(check) {
  const calls = [];
  const mock = async (cmd, args) => {
    calls.push([cmd, args]);
    return { id: "1", notes: 2, assets: 1, updates: 0, conflicts: ["A → A 2"] };
  };
  const cancel = openImport(["Journal"], "Journal", () => {}, mock);
  await cancel.querySelector("section button:last-child").onclick();
  const closed = new Promise(resolve => cancel.addEventListener("close", resolve, { once: true }));
  cancel.close();
  await closed;
  await check("import cancellation releases the folder preview", calls[0][1].directory && calls[1][1].commit === false);
  calls.length = 0;
  const d = openImport(["Journal"], "Journal", () => {}, mock);
  const primary = d.querySelector(".primary");
  await check("import opens with destination and waits for preview", d.open && primary.hidden && d.querySelector("select").value === "Journal");
  await d.querySelector("section button").onclick();
  await check("import previews conflicts before writing", calls.length === 1 && !primary.hidden && d.querySelector("pre").textContent.includes("A 2"));
  await primary.onclick();
  await check("import confirms preview", !d.open && calls[1][1].commit && calls[1][1].id === "1");
}
