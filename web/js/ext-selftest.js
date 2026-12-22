// Integration selftest for the extensions framework and the five extensions, driven through the real UI.
import * as ext from "./extensions.js";
import { selftestExtensions } from "./extensions.js";
import { invoke } from "@tauri-apps/api/core";

export async function extSelftest({ check, sleep, editor, preview, setMode, openSettings, closeSettings, setCat, pluginHost, openNote, byId, S, $ }) {
  const origErr = console.error;
  console.error = (...a) => { invoke("log", { msg: "console.error " + a.map((x) => x?.stack || x?.message || String(x)).join(" ") }); origErr(...a); };
  await selftestExtensions(check);
  (await import("./ext/kanban-model.js")).selftestBoard(check);
  (await import("./ext/draw-model.js")).selftestDraw(check);
  (await import("./ext/ink-model.js")).selftestInk(check);
  (await import("./ext/present.js")).selftestPresent(check);
  const tables = await import("./ext/table-model.js");
  {
    const src = ['{"table":1,"name":"T","later":1}', '{"col":"a","name":"Item","type":"text"}', '{"col":"b","name":"Cost","type":"number"}', '{"a":"x","b":2}', '{"a":"y","b":5}'].join("\n");
    check("table: parse and serialize keep the block and unknown fields", tables.serializeTable(tables.parseTable(src).model) === src + "\n");
    check("table: a broken block is reported, not guessed at", tables.parseTable('{"table":1}\n{oops').error === "syntax");
    check("table: tableData returns typed rows", tables.tableData(src).rows.reduce((n, r) => n + r.values.b, 0) === 7);
    check("table: only web and mail addresses become links", !tables.safeUrl("javascript:alert(1)") && !!tables.safeUrl("https://example.org"));
  }

  const host = $("preview");
  const md = ["Inline $a^2$ here.", "", "$$", "x = 1", "$$", "", "```mermaid", "graph LR", "  A --> B", "```", "", "```nib-draw", `[{"id":1,"k":"r","p":[[0,0],[100,60]],"c":0,"w":2}]`, "```"].join("\n");
  editor.view.dispatch({ changes: { from: 0, to: editor.getDoc().length, insert: md } });
  setMode("preview"); await sleep(1500);
  check("ext on: math, mermaid and drawing render",
    !!host.querySelector(".pv-math-inline .katex") && !!host.querySelector(".pv-mermaid svg") && !!host.querySelector(".nd-block svg rect, .nd-block svg path"));

  await ext.setEnabled("mermaid", false); await ext.setEnabled("math", false); await ext.setEnabled("draw", false);
  await sleep(500);
  check("ext off: mermaid is a plain code block, $x$ stays literal, drawing is a code block",
    !host.querySelector(".pv-mermaid") && !host.querySelector(".katex") && (host.textContent || "").includes("$a^2$")
    && [...host.querySelectorAll("pre.pv-code code")].some((c) => c.textContent.includes("graph LR")) && !host.querySelector(".nd-block")
    && [...host.querySelectorAll("pre.pv-code code")].some((c) => c.textContent.includes('"k":"r"')));
  check("ext off: no commands, slash items or editor widgets remain", !ext.commands().some((c) => c.ext === "draw") && !ext.slashItems().some((s) => s.ext === "draw") && !ext.blockRenderer("nib-draw"));
  await ext.setEnabled("mermaid", true); await ext.setEnabled("math", true); await ext.setEnabled("draw", true);
  await sleep(1500);
  check("ext back on: renders again without reload", !!host.querySelector(".pv-math-inline .katex") && !!host.querySelector(".pv-mermaid svg") && !!host.querySelector(".nd-block svg"));

  // Settings page
  openSettings(); setCat("plugins"); await sleep(600);
  const rows = document.querySelectorAll(".ext-row");
  check("settings Plugins page lists the built-in extensions with a row per extension", rows.length >= 8 && !!document.querySelector('[data-ext-toggle="kanban"][role="switch"]'));
  document.querySelector('[data-ext-toggle="present"]').click(); await sleep(250);
  check("settings toggle disables an extension and its toolbar button", !ext.isEnabled("present") && !ext.commands().some((c) => c.ext === "present") && !document.querySelector('[data-ext-btn="present"]'));
  document.querySelector('[data-ext-toggle="present"]').click(); await sleep(400);
  check("settings toggle enables it again", ext.isEnabled("present") && ext.commands().some((c) => c.ext === "present") && !!document.querySelector('[data-ext-btn="present"]'));
  {
    // Typst writes formulas with spaces: `$ x $`. The LaTeX rule (no space after the opening $) must not apply there.
    const md2 = "Inline $ a^2 $ und $ b $ here.\n\n$ x = 1 $\n\nPrice $5 and $6 stay text.\n";
    const count = async (mode) => {
      ext.setExtConfig("math", "mode", mode);
      editor.view.dispatch({ changes: { from: 0, to: editor.getDoc().length, insert: md2 } });
      setMode("preview"); await sleep(900);
      return [host.querySelectorAll(".pv-math-inline").length, host.querySelectorAll(".pv-math-block").length];
    };
    const typst = await count("typst");
    check("typst mode: `$ x $` is inline math and a lone `$ x $` line is a display formula", typst[0] === 2 && typst[1] === 1);
    editor.view.dispatch({ changes: { from: 0, to: editor.getDoc().length, insert: "$\n  a &= b \\\n    &= c\n$\n\nText $ x $ and $ y_1 $.\n" } });
    await sleep(3000);
    check("typst mode: a `$ … $` over several lines is one display formula; formulas are images on the baseline",
      host.querySelectorAll(".pv-math-block").length === 1 && host.querySelectorAll("img.pv-typst").length === 3 && !host.querySelector("#preview style, .preview style"));
    const tex = await count("latex");
    check("latex mode: spaced `$ x $` stays text", tex[0] === 0 && tex[1] === 0);
    setMode("source");
    const sc = document.createElement("div"); sc.className = "ext-editor"; sc.innerHTML = '<div class="cm-editor"><div class="cm-scroller"></div></div>'; document.body.append(sc);
    check("code field scroller scrolls itself", getComputedStyle(sc.querySelector(".cm-scroller")).overflowY === "auto"); sc.remove();
  }
  closeSettings();

  // Drawing: editor widget, overlay editor, save through the note
  setMode("source");
  editor.view.dispatch({ changes: { from: 0, to: editor.getDoc().length, insert: "# Draw\n\n```nib-draw\n[]\n```\n\nafter\n" } });
  await sleep(700);
  check("drawing shows an editor widget below its block", !!document.querySelector(".cm-ext-widget .nd-block"));
  document.querySelector(".cm-ext-widget .nd-edit").click(); await sleep(800);
  const ov = document.querySelector(".nd-overlay");
  check("Edit drawing opens the whiteboard overlay", !!ov && !!ov.querySelector(".nd-canvas") && ov.querySelectorAll(".nd-btn.tool").length === 11);
  if (ov) {
    const cv = ov.querySelector(".nd-canvas"), r = cv.getBoundingClientRect();
    const fire = (type, x, y) => cv.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: r.left + x, clientY: r.top + y, button: 0, pointerId: 7, isPrimary: true }));
    ov.querySelector('[data-tool="r"]').click(); fire("pointerdown", 100, 100); fire("pointermove", 200, 160); fire("pointerup", 200, 160);
    ov.querySelector('[data-tool="e"]').click(); fire("pointerdown", 300, 100); fire("pointermove", 400, 160); fire("pointerup", 400, 160);
    ov.querySelector('[data-tool="a"]').click(); fire("pointerdown", 150, 130); fire("pointermove", 350, 130); fire("pointerup", 350, 130);
    await sleep(100);
    check("whiteboard draws shapes and a bound arrow", cv.querySelectorAll("g[data-id]").length === 3);
    ov.querySelector('[data-act="undo"]').click();
    check("whiteboard undo removes the last element", cv.querySelectorAll("g[data-id]").length === 2);
    ov.querySelector('[data-act="redo"]').click();
    ov.dispatchEvent(new KeyboardEvent("keydown", { key: "v", bubbles: true }));
    await sleep(1200); // autosave: the scene reaches the note while the whiteboard is still open
    check("whiteboard autosaves into the note without a save button", !!document.querySelector(".nd-overlay") && !ov.querySelector(".btn.primary") && /```nib-draw\n\[/.test(editor.getDoc()));
    ov.querySelector(".nd-btn.close-btn").click(); await sleep(500);
    const doc = editor.getDoc();
    const m = /```nib-draw\n([\s\S]*?)\n```/.exec(doc);
    let parsed = null; try { parsed = JSON.parse(m?.[1] || "x"); } catch { /* checked below */ }
    check("saving writes the scene into the note through the editor", !document.querySelector(".nd-overlay") && Array.isArray(parsed) && parsed.length === 3 && parsed.some((e) => e.k === "a" && e.start && e.end) && doc.endsWith("after\n"));
  }

  // Handwriting: a pen writes a new page into the note, fingers do not draw
  {
    setMode("source");
    editor.view.dispatch({ changes: { from: 0, to: editor.getDoc().length, insert: "# Ink\n\nbefore\n" }, selection: { anchor: 13 } });
    await sleep(300);
    check("toolbar offers a handwriting page", !!document.querySelector('[data-ext-btn="ink"]'));
    ext.commands().find((c) => c.id === "draw:ink").run(); await sleep(800);
    const stage = document.querySelector(".nd-ink-stage");
    check("handwriting opens full screen", !!stage);
    if (stage) {
      const r = stage.getBoundingClientRect();
      const fire = (type, x, y, pointerType, id, pressure = 0.5) => stage.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: r.left + x, clientY: r.top + y, button: 0, buttons: 1, pointerId: id, pointerType, pressure, isPrimary: true }));
      const line = (y, pointerType, id) => { fire("pointerdown", 60, y, pointerType, id); for (let i = 1; i <= 20; i++) fire("pointermove", 60 + i * 8, y + (i % 4) * 4, pointerType, id, i / 20); fire("pointerup", 220, y, pointerType, id); };
      line(60, "pen", 11); line(120, "pen", 12);
      await sleep(2000);
      const saved = () => /```nib-draw\n(\{"ink":1[\s\S]*?\]\})\n```/.exec(editor.getDoc())?.[1];
      const count = () => { try { return JSON.parse(saved()).s.length; } catch { return -1; } };
      check("pen strokes are saved into the note while writing", count() === 2);
      const fingerOn = stage.closest(".ext-overlay").querySelector('[data-act="finger"]');
      if (fingerOn.getAttribute("aria-pressed") === "true") fingerOn.click();
      await sleep(400); line(200, "touch", 13);
      document.querySelector('.nd-ink-overlay [data-act="undo"]').click();
      document.querySelector(".nd-ink-done").click(); await sleep(500);
      check("a finger does not draw, undo takes back the last stroke", count() === 1);
      check("the editor shows the handwriting instead of its data", !!document.querySelector(".cm-ext-widget .nd-ink-svg") && !document.querySelector(".cm-content").textContent.includes('"ink"'));
    }
  }

  // Database table: grid in the editor, edits go through the note, static table in the preview
  {
    setMode("source");
    const block = ['{"table":1,"name":"Costs"}', '{"col":"a","name":"Item","type":"text"}', '{"col":"b","name":"Cost","type":"number"}', '{"a":"Rent","b":2}'].join("\n");
    editor.view.dispatch({ changes: { from: 0, to: editor.getDoc().length, insert: "# Table\n\n```nib-table\n" + block + "\n```\n\nafter\n" }, selection: { anchor: 0 } });
    await sleep(900);
    const cell = () => document.querySelector('.cm-content .nt-cell[data-r="0"][data-c="0"]');
    check("table shows a grid instead of its source", cell()?.textContent === "Rent" && !document.querySelector(".cm-content").textContent.includes('"table":1'));
    cell()?.click(); await sleep(150);
    const input = document.querySelector(".nt-edit");
    if (input) { input.value = "Food"; input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }
    await sleep(400);
    check("editing a cell rewrites its row in the note", editor.getDoc().includes('{"a":"Food","b":2}') && editor.getDoc().endsWith("after\n"));
    editor.undo(); await sleep(400);
    check("undo takes the cell edit back", editor.getDoc().includes('{"a":"Rent","b":2}') && cell()?.textContent === "Rent");
    setMode("preview"); await sleep(900);
    check("preview shows a static table with an edit button", !!$("preview").querySelector(".nt-static td") && !!$("preview").querySelector(".nt-preview button"));
    editor.view.dispatch({ changes: { from: editor.getDoc().length, insert: "\n```nib-chart\ntype: bar\ndata: Costs\n```\n" } });
    await sleep(900);
    check("a chart draws the table's numbers", !!$("preview").querySelector(".nib-chart svg .ch-m[data-tip='Rent: 2']"));
    setMode("source");
  }

  // Kanban: board view, card operations, and the file stays Markdown
  const board = "---\nkanban: true\n---\n\n## Todo\n- [ ] One\n- [ ] Two\n\n## Done\n- [x] Three\n";
  const created = await pluginHost.createNote({ folder: "", title: "Board test", body: board });
  await openNote(created.id); await sleep(700);
  check("kanban note opens as a board", !!document.querySelector(".kb") && document.querySelectorAll(".kb-col").length === 2 && document.querySelectorAll(".kb-card").length === 3 && !!document.querySelector("#btn-ext-view:not([hidden])"));
  document.querySelector('.kb-col[data-ci="0"] [data-act="add"]').click();
  const inp = document.querySelector(".kb-input"); inp.value = "Fresh"; inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await sleep(200);
  { const want = board.replace(/^---\n[\s\S]*?\n---\n\n?/, "").replace("- [ ] Two\n", "- [ ] Two\n- [ ] Fresh\n"); const got = editor.getDoc().replace(/^---\n[\s\S]*?\n---\n\n?/, ""); check("adding a card edits only that column in the Markdown", got === want); }
  document.querySelector('.kb-card[data-ci="0"][data-ki="0"] .kb-check').click(); await sleep(150);
  check("checking a card rewrites one line", editor.getDoc().includes("- [x] One\n- [ ] Two"));
  const c2 = document.querySelector('.kb-card[data-ci="0"][data-ki="1"]'); c2.focus();
  c2.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true })); await sleep(150);
  check("Alt+Arrow moves a card to the next column", (() => { const [t, d] = editor.getDoc().split("## Done"); return !t.includes("Two") && d.includes("- [ ] Two") && d.includes("- [x] Three"); })());
  document.querySelector('.kb-card[data-ci="1"][data-ki="1"] [data-act="delete-card"]').click(); await sleep(150);
  const afterDel = editor.getDoc();
  check("deleting a card removes its line", !afterDel.includes("Two") && afterDel.includes("Three") && afterDel.includes("One"));
  document.querySelector(".kb-snack [data-act=undo]").click(); await sleep(250);
  check("undo restores the deleted card", editor.getDoc().includes("- [ ] Two"));
  await ext.setEnabled("kanban", false); await sleep(300);
  check("kanban off: board and button are gone, note shows as Markdown", !document.querySelector(".kb") && !!$("scroller") && !$("scroller").hidden && !document.querySelector("#btn-ext-view:not([hidden])"));
  await ext.setEnabled("kanban", true); await sleep(500);
  check("kanban on again: board returns", !!document.querySelector(".kb"));
  document.querySelector("#btn-ext-view").click(); await sleep(200);
  check("board toggle button switches to the plain note", !document.querySelector(".kb") && !$("scroller").hidden);
  document.querySelector("#btn-ext-view").click(); await sleep(200);
  check("board toggle button switches back", !!document.querySelector(".kb"));

  // Presentations
  const slidesNote = await pluginHost.createNote({ folder: "", title: "Slides test", body: "# First\n\nHello $x$\n\n---\n\n## Second\n\n- a\n- b\n\n---\n\nThird" });
  await openNote(slidesNote.id); await sleep(500);
  ext.commands().find((c) => c.id === "present:present").run(); await sleep(900);
  const pr = document.querySelector(".pr-overlay");
  check("present opens a full-screen overlay with the first slide", !!pr && pr.querySelector(".pr-count")?.textContent === "1 / 3" && !!pr.querySelector(".pr-slide h1"));
  const press = (k, o2 = {}) => pr.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o2 }));
  press("ArrowRight"); await sleep(500);
  check("arrow key moves to the next slide", pr.querySelector(".pr-count").textContent === "2 / 3" && !!pr.querySelector(".pr-slide h2"));
  press("End"); press("1"); press("Enter"); await sleep(400);
  check("End, then number + Enter jumps", pr.querySelector(".pr-count").textContent === "1 / 3");
  {
    // a tall window gets a tall slide: resize the overlay body as a narrow window would
    const root = pr.querySelector(".pr-root"), slides = pr.querySelector(".pr-slides");
    root.style.cssText += ";flex:none;width:400px;height:700px"; await sleep(500);
    const tall = slides.offsetWidth === 720 && slides.offsetHeight > 1200 && root.classList.contains("narrow");
    const s = slides.getBoundingClientRect(), r = root.getBoundingClientRect();
    check("present adapts its slide to a tall window and fills it", tall && s.width > r.width - 2 && s.height > r.height - 8);
    root.style.width = "960px"; root.style.height = "543px"; await sleep(500);
    check("present returns to a wide slide", slides.offsetWidth === 1280 && slides.offsetHeight === 720 && !root.classList.contains("narrow"));
    root.style.flex = root.style.width = root.style.height = ""; await sleep(300);
  }
  press("o"); await sleep(400);
  check("O opens the overview grid with a thumbnail per slide", !pr.querySelector(".pr-grid").hidden && pr.querySelectorAll(".pr-thumb").length === 3);
  press("Escape"); await sleep(200);
  check("Esc closes the overview first", pr.querySelector(".pr-grid").hidden && !!document.querySelector(".pr-overlay"));
  press("Escape"); await sleep(200);
  check("Esc leaves the presentation", !document.querySelector(".pr-overlay"));

  await openNote(S.current);

  // Language check, with no server: nothing may leave, the built-in rules still work.
  {
    const was = ext.isEnabled("langcheck"), local = localStorage.getItem("ext.local.v1");
    localStorage.removeItem("ext.local.v1");
    setMode("source");
    await ext.setEnabled("langcheck", true); await ext.ensureLoaded("langcheck");
    editor.view.dispatch({ changes: { from: 0, to: editor.getDoc().length, insert: "The the cat.\n\n`the the`" }, selection: { anchor: 0 } });
    await sleep(1200);
    const marks = () => editor.view.dom.querySelectorAll(".lc-mark");
    check("language check marks a doubled word, not code", marks().length === 1 && marks()[0].textContent === "The the");
    ext.commands().find((c) => c.id === "langcheck:next").run(); await sleep(200);
    check("language check opens its popover from the keyboard command", !!document.querySelector(".lc-pop .lc-fix"));
    ext.commands().find((c) => c.id === "langcheck:accept").run(); await sleep(900);
    check("language check applies the first suggestion", editor.getDoc().startsWith("The cat."));
    editor.undo(); await sleep(900);
    check("language check: the suggestion is one undo step", editor.getDoc().startsWith("The the cat."));
    await ext.setEnabled("langcheck", false); await sleep(200);
    check("language check off removes underlines and its button", marks().length === 0 && !document.querySelector('[data-ext-btn="langcheck"]'));
    if (was) await ext.setEnabled("langcheck", true);
    if (local != null) localStorage.setItem("ext.local.v1", local);
  }
  {
    const was = ext.isEnabled("annot"), before = editor.getDoc();
    setMode("source");
    await ext.setEnabled("annot", true); await ext.ensureLoaded("annot");
    const annot = (await import("./ext/annot.js")).current();
    const text = "A passage worth a remark, and ==a highlight== beside it.";
    editor.view.dispatch({ changes: { from: 0, to: editor.getDoc().length, insert: text }, selection: { anchor: 0 } });
    await sleep(1500);
    const id = annot.create({ path: annot.list()[0]?.note ?? (await import("./ext/annot-core.js")).notePath(byId(S.current)), from: 2, to: 9 });
    await annot.settled(); await sleep(300);
    const mine = () => editor.view.dom.querySelector(`[data-annot="${id}"]`);
    check("annotations: a highlight appears and the note's text is untouched", mine()?.textContent === "passage" && editor.getDoc() === text);
    editor.view.dispatch({ changes: { from: 0, insert: "Intro. " }, userEvent: "input.type" }); await sleep(300);
    check("annotations: the highlight follows the typing", mine()?.textContent === "passage");
    annot.reply(id, "<img src=x onerror=alert(1)>"); await annot.settled(); annot.open(id); await sleep(400);
    check("annotations: a comment is shown as text", !document.querySelector(".annot-card img") && [...document.querySelectorAll(".annot-text")].some((n) => n.textContent.startsWith("<img")));
    setMode("preview"); await sleep(900);
    check("annotations: ==highlight== stays a mark, the annotation adds no markup to the preview", host.querySelectorAll("mark").length === 1 && !host.querySelector("[data-annot]"));
    setMode("source");
    annot.remove(id); await annot.settled(); await sleep(300);
    check("annotations: delete removes the highlight and can be undone", !mine() && (annot.undo(), true));
    await annot.settled(); await sleep(300);
    check("annotations: undo brings it back", !!mine());
    await ext.setEnabled("annot", false); await sleep(300);
    check("annotations off: no highlight, no button, no command", !editor.view.dom.querySelector("[data-annot]") && !document.querySelector('[data-ext-btn="annot"]') && !ext.commands().some((c) => c.ext === "annot"));
    await ext.setEnabled("annot", was);
    editor.view.dispatch({ changes: { from: 0, to: editor.getDoc().length, insert: before } });
  }
}
