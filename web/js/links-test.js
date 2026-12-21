import { api } from "./api.js";

export async function testLinks({editor, check, sleep, newNote, openWiki, S, go, setMode}) {
  await newNote();
  setMode("split");
  editor.focus();
  const view = editor.view, source = S.current;
  function type(insert) {
    view.dispatch({changes: {from: 0, to: view.state.doc.length, insert},
      selection: {anchor: insert.length}, userEvent: "input.type"});
  }
  type("[[qckcp");
  await sleep(420);
  check("fuzzy picker shows candidate excerpt", !!document.querySelector(".link-preview"));
  view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true, cancelable:true}));
  check("accept wiki completion", editor.getDoc() === "[[Quick capture]]");
  type("[[Nib unique link probe");
  await sleep(350);
  view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true, cancelable:true}));
  await sleep(400);
  check("create and link stays on source", S.current === source && editor.getDoc() === "[[Nib unique link probe]]" &&
    S.notes.some(n => n.title === "Nib unique link probe"));
  type("");
  const event = new Event("paste", {bubbles:true, cancelable:true});
  Object.defineProperty(event, "clipboardData", {value: {getData: () => "https://example.invalid/"}});
  view.contentDOM.dispatchEvent(event);
  const items = document.querySelectorAll("#menu .menu-item");
  items[2]?.click();
  check("URL choices and empty label caret", items.length === 4 && editor.getDoc() === "[](https://example.invalid/)" && view.state.selection.main.head === 1);
  type("## Test section\nSecond\nThird\n[[Quick capture#L1]] Quick capture");
  await sleep(900);
  const name = S.notes.find(n => n.id === source).title;
  document.querySelector("#preview a.wikilink")?.click();
  await sleep(350);
  check("preview click follows a line link", S.current !== source && view.state.selection.main.to === view.state.doc.line(1).to);
  const target = await api.read(S.current);
  check("fragment backlinks and mentions", target.mentions > 0 && target.backlinks.some(l => l.id === source && l.snippet.includes("#L1")));
  await openWiki(name + "#L2-L3");
  const selected = () => view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to);
  check("line range selects complete lines", selected() === "Second\nThird");
  await go(-1);
  await go(1);
  check("forward restores range", S.current === source && selected() === "Second\nThird");
  await sleep(100);
  const number = [...view.dom.querySelectorAll(".cm-numbers .cm-num")].find(el => el.textContent === "2");
  number?.dispatchEvent(new MouseEvent("contextmenu", {bubbles:true, cancelable:true}));
  check("line gutter offers copy action", !!document.querySelector("#menu .menu-item"));
  document.querySelector("#menu")?.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true}));
  const heading = document.querySelector("#preview h2");
  heading?.dispatchEvent(new MouseEvent("contextmenu", {bubbles:true, cancelable:true}));
  check("heading offers copy action", !!document.querySelector("#menu .menu-item"));
  document.querySelector("#menu")?.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true}));
  await openWiki(name + "#test-section");
  check("section link focuses heading", document.activeElement === document.querySelector("#preview h2"));
  // block and section references
  await newNote();
  const own = S.current;
  setMode("split");
  type("## Kept\nA block ^st1\n\n## Other\nother text\n\n![[#Kept]]\n\n![[Nib missing note]]\n");
  await sleep(700);
  const embeds = [...document.querySelectorAll("#preview span.embed")];
  check("embed shows only its section", embeds[0]?.textContent.includes("A block") && !embeds[0].textContent.includes("other text"));
  check("embed of a missing note says so", !!embeds[1]?.querySelector(".embed-note"));
  check("block id is hidden but findable", document.querySelector("#preview > p[data-block=st1]")?.textContent === "A block");
  const mine = S.notes.find(n => n.id === own).title;
  await openWiki(mine + "^st1");
  check("block link focuses the block", S.current === own && document.activeElement?.dataset.block === "st1");
  setMode("source");
  type("## Other\n\n[[#Oth");
  await sleep(420);
  view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true, cancelable:true}));
  check("heading completion", editor.getDoc() === "## Other\n\n[[#Other]]", editor.getDoc());
}
