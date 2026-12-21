// Graph view checks for the app selftest (NOTES_SELFTEST=1), through the real UI and backend.
import { closeGraph } from "./view.js";

export async function graphSelftest({ check, sleep, api, showGraph, openNote, S }) {
  const edges = await api.graph();
  check("graph: the backend lists note links", edges.length > 0 && edges.every(([a, b]) => a !== b && S.notes.some((n) => n.id === a) && S.notes.some((n) => n.id === b)));
  const back = S.current;
  const until = async (state) => { for (let i = 0; i < 200 && document.querySelector(".graph-scrim")?.dataset.state !== state; i++) await sleep(50); };
  await showGraph();
  await until("settled");
  const scrim = document.querySelector(".graph-scrim");
  check("graph: opens with a node per note and settles", scrim?.dataset.state === "settled" && Number(scrim.dataset.nodes) === S.notes.filter((n) => !n.trashed).length);
  await sleep(400);
  const frames = scrim._graph.stats.frames;
  await sleep(300);
  check("graph: nothing is drawn or scheduled once settled", scrim._graph.stats.frames === frames && scrim._graph.idle());
  const canvas = scrim.querySelector("canvas");
  const key = (k, extra) => canvas.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra }));
  check("graph: the canvas has keyboard focus", document.activeElement === canvas);
  key("ArrowRight");
  const picked = scrim.querySelector(".graph-live").textContent;
  check("graph: arrow keys announce a note", picked.length > 0);
  key("Enter");
  await sleep(300);
  check("graph: Enter opens the note and closes the graph", !document.querySelector(".graph-scrim") && picked.startsWith(S.notes.find((n) => n.id === S.current).title));
  await openNote(edges[0][0]);
  await showGraph(true);
  await until("settled");
  const local = document.querySelector(".graph-scrim");
  check("graph: the local graph shows the note's neighbourhood", Number(local.dataset.nodes) >= 2 && local.querySelector('[data-scope="local"]').getAttribute("aria-pressed") === "true");
  local.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await sleep(250);
  check("graph: Esc closes it", !document.querySelector(".graph-scrim"));
  closeGraph();
  await openNote(back);
}
