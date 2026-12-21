// The panel shows the end time instead of a countdown, so it only changes when the phase does.
let t = (en) => en;
let cfg = {};
let state = { phase: "idle", end: 0, sessions: 0, minutes: 0, date: "" };
let timer = 0;
let last = null;

const today = () => new Date().toDateString();
const minutes = (v, fallback) => (Number.isFinite(v) && v > 0 ? Math.min(v, 240) : fallback);
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function view() {
  const style = "<style>div{padding:4px 8px;line-height:1.45}small{opacity:.65;display:block}b{font-weight:600}</style>";
  const total = t(`Today: ${state.sessions} sessions · ${state.minutes} min`, `Heute: ${state.sessions} Einheiten · ${state.minutes} Min.`);
  const head = state.phase === "focus" ? t(`Focus until ${clock(state.end)}`, `Fokus bis ${clock(state.end)}`)
    : state.phase === "break" ? t(`Break until ${clock(state.end)}`, `Pause bis ${clock(state.end)}`)
    : state.phase === "done" ? t("Focus done. Take a break!", "Fokus geschafft. Mach Pause!")
    : t("Ready", "Bereit");
  return `${style}<div><b>${head}</b><small>${total}</small></div>`;
}

async function paint() {
  const html = view();
  if (html === last) return;
  last = html;
  await ui.addSidebarSection({ id: "focus-timer-panel", title: t("Focus Timer", "Fokus-Timer"), render: () => last });
}

async function save() {
  await storage.set("state", state);
  clearTimeout(timer);
  if (state.phase === "focus" || state.phase === "break") timer = setTimeout(finish, Math.max(0, state.end - Date.now()));
  await paint();
}

function rollover() {
  if (state.date !== today()) state = { ...state, sessions: 0, minutes: 0, date: today() };
}

async function finish() {
  if (state.phase !== "focus" && state.phase !== "break") return;
  if (Date.now() < state.end - 500) return save(); // woke early
  rollover();
  const focused = state.phase === "focus";
  if (focused) {
    state.sessions++;
    state.minutes += state.length;
  }
  state.phase = focused ? "done" : "idle";
  await save();
  await ui.toast(focused ? t("Focus session finished. Time for a break.", "Fokuszeit vorbei. Zeit für eine Pause.") : t("Break is over.", "Die Pause ist vorbei."));
}

async function begin(phase) {
  rollover();
  const length = phase === "focus" ? minutes(cfg.focusMinutes, 25)
    : state.sessions && state.sessions % 4 === 0 ? minutes(cfg.longBreakMinutes, 15) : minutes(cfg.breakMinutes, 5);
  state = { ...state, phase, length, end: Date.now() + length * 60000 };
  await save();
  await ui.toast(phase === "focus" ? t(`Focus: ${length} min`, `Fokus: ${length} Min.`) : t(`Break: ${length} min`, `Pause: ${length} Min.`));
}

(async () => {
  cfg = await settings.get();
  if (cfg.language === "de" || (cfg.language !== "en" && /^de/i.test(navigator.language))) t = (_, d) => d;
  state = { ...state, ...(await storage.get("state")) };
  rollover();
  const command = (id, en, d, run) => ui.addCommand({ id, title: t(en, d), run });
  command("focus", "Timer: Start focus", "Timer: Fokus starten (focus)", () => begin("focus"));
  command("break", "Timer: Start break", "Timer: Pause starten (break)", () => begin("break"));
  command("stop", "Timer: Stop", "Timer: Stoppen (stop)", async () => { state.phase = "idle"; await save(); });
  command("status", "Timer: Time left", "Timer: Restzeit (time left)", () => {
    if (state.phase !== "focus" && state.phase !== "break") return ui.toast(t("No timer running", "Kein Timer läuft"));
    const s = Math.max(0, Math.round((state.end - Date.now()) / 1000));
    const left = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    return ui.toast(t(`${left} left`, `Noch ${left}`));
  });
  // A timer that ran out while the app was closed or the plugin reloaded is counted now.
  if ((state.phase === "focus" || state.phase === "break") && Date.now() >= state.end) await finish();
  else await save();
})();
