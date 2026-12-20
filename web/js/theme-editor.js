import { tx } from "./i18n.js";
import { modKey } from "./platform.js";
import { custom, fields, newTheme, saveTheme, deleteTheme, importTheme, validateTheme } from "./themes.js";

export function editTheme(body, id, base, preview, finish) {
  let draft = id ? { ...custom[id] } : newTheme(base);
  const editor = document.createElement("div");
  editor.className = "theme-editor";
  editor.innerHTML = `
    <div class="theme-actions">
      <input class="s-input" type="text" aria-label="${tx("Theme name")}" maxlength="48" placeholder="${tx("Theme name")}">
      <select aria-label="${tx("Base")}"><option value="light">${tx("Light")}</option><option value="dark">${tx("Dark")}</option></select>
    </div>
    <div class="theme-fields">${Object.entries(fields).map(([k, label]) =>
      `<label><input type="color" data-color="${k}">${tx(label)}</label>`).join("")}</div>
    <div class="theme-actions">
      <button class="btn primary" data-theme-action="save">${tx("Save")}</button>
      <button class="btn quiet" data-theme-action="cancel">${tx("Cancel")}</button>
      <button class="btn quiet" data-theme-action="duplicate">${tx("Duplicate")}</button>
      <button class="btn quiet" data-theme-action="delete">${tx("Delete")}</button>
      <button class="btn quiet" data-theme-action="export">${tx("Export")}</button>
      <button class="btn quiet" data-theme-action="import">${tx("Import…")}</button>
    </div>
    <div hidden>
      <textarea class="s-input" aria-label="${tx("Theme JSON")}" placeholder="${tx("Paste theme JSON")}" spellcheck="false"></textarea>
      <button class="btn quiet" data-theme-action="load">${tx("Preview import")}</button>
    </div>
    <output role="status"></output>`;
  body.replaceChildren(editor);
  body.scrollTop = 0;
  const name = editor.querySelector(".s-input");
  const mode = editor.querySelector("select");
  const remove = editor.querySelector('[data-theme-action="delete"]');
  const json = editor.querySelector("textarea");
  const notice = editor.querySelector("output");
  function refresh() {
    name.value = draft.name;
    mode.value = draft.base;
    remove.hidden = !id;
    notice.textContent = "";
    for (const input of editor.querySelectorAll("[data-color]")) input.value = draft[input.dataset.color];
    json.parentElement.hidden = true;
    preview(draft);
    name.select();
  }
  editor.oninput = ({ target }) => {
    notice.textContent = "";
    remove.textContent = tx("Delete"); delete remove.dataset.armed;
    if (target === name) draft.name = name.value;
    if (target.dataset.color) {
      draft[target.dataset.color] = target.value;
      preview(draft);
    }
  };
  // Preserve edits when switching back to the other base.
  const versions = {};
  mode.onchange = () => {
    versions[draft.base] = draft;
    draft = { ...(versions[mode.value] || newTheme(mode.value)), name: name.value };
    refresh();
  };
  editor.onclick = async ({ target }) => {
    const action = target.dataset.themeAction;
    if (action !== "delete") { remove.textContent = tx("Delete"); delete remove.dataset.armed; }
    try {
      switch (action) {
        case "save": return finish(saveTheme(draft, id));
        case "cancel": return finish();
        case "duplicate":
          id = undefined;
          { const suffix = tx(" copy"); draft.name = draft.name.slice(0, 48 - suffix.length) + suffix; }
          refresh();
          break;
        case "delete":
          if (!remove.dataset.armed) { remove.dataset.armed = "1"; remove.textContent = tx("Confirm delete"); return; }
          deleteTheme(id);
          return finish("default");
        case "export": {
          const value = JSON.stringify(validateTheme(draft), null, 2);
          try {
            await navigator.clipboard.writeText(value);
            notice.textContent = tx("Theme JSON copied.");
          } catch {
            json.parentElement.hidden = false;
            json.value = value;
            json.select();
            notice.textContent = tx("Press {key} to copy.", { key: modKey("C") });
          }
          break;
        }
        case "import":
          json.parentElement.hidden = false;
          json.focus();
          break;
        case "load":
          draft = importTheme(json.value);
          delete versions.light;
          delete versions.dark;
          id = undefined;
          refresh();
          notice.textContent = tx("Imported. Save to keep this theme.");
          break;
      }
    } catch (error) {
      notice.textContent = error.message;
    }
  };
  refresh();
}
