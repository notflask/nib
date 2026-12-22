// Dictation: the system's own speech recognition (Web Speech API) types into the editor at the caret, through ordinary
// transactions. It listens only while its pill is on screen: leaving the window or the note, or a note that cannot be
// edited, ends it. Nothing is recorded or kept; the level meter only reads the microphone's loudness.
import { icon } from "./icons.js";
import { i18nObject, locale } from "./i18n.js";
import { lazyStyle } from "./lazy-style.js";
import { LANGUAGES, errorKind, joined, preferredLanguage, systemName } from "./dictation-model.js";
import { speechSupported } from "./dictation-entry.js";

export const TEXT = i18nObject("dictation", {
  title: "Dictation", listening: "Speak now", stop: "Stop dictation", language: "Language", close: "Close",
  go: "Start dictating", cancel: "Cancel",
  notice: "Speech is recognised by your system or browser. Some of them send the audio to their maker (for example Google, Apple or Microsoft) to do it. Nib records and stores no audio.",
  blocked: "Microphone access is blocked. Allow it in the system or browser settings.",
  nomic: "No microphone found.",
  offline: "Speech recognition could not reach its service.",
  unavailable: "This window has no speech recognition.",
  mac: "Use macOS dictation instead: Edit ▸ Start Dictation, or the microphone key.",
  ios: "Use the keyboard's dictation instead: tap its microphone key.",
  windows: "Use Windows dictation instead: press Win+H.",
  elsewhere: "Use your system's own dictation instead.",
});

const CONSENT = "dictation.consent", LANG = "dictation.lang";
const stored = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* storage blocked */ } };
const system = () => systemName(navigator.platform, navigator.maxTouchPoints);
const languageName = (tag) => new Intl.DisplayNames([locale()], { type: "language" }).of(tag);

const el = (parent, tag, cls = "", text = "") => {
  const n = parent.appendChild(document.createElement(tag));
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
};
const button = (parent, cls, glyph, label, run, withText = false) => {
  const b = el(parent, "button", cls);
  b.type = "button";
  b.innerHTML = icon(glyph, 16);
  if (withText) el(b, "span", "", label);
  else b.title = label;
  b.setAttribute("aria-label", label);
  b.onclick = run;
  return b;
};

/** host: { noteId(), canType(), showEditor(), view() } */
export function createDictation(host) {
  let box = null;       // the pill, the first-use notice or a message
  let session = null;   // { rec, noteId, interim, started, meter }
  let lang = stored(LANG) || preferredLanguage([locale(), ...navigator.languages]);
  if (!LANGUAGES.includes(lang)) lang = LANGUAGES[0];

  function surface(cls, role) {
    box?.remove();
    box = el(document.body, "div", "dct " + cls);
    box.setAttribute("role", role);
    box.setAttribute("aria-label", TEXT.title);
    box.addEventListener("mousedown", (e) => e.preventDefault());   // the caret stays where it is
    box.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); stop(true); } });
    return box;
  }
  const close = () => { box?.remove(); box = null; };

  function message(text, hint = true) {
    const d = surface("dct-note", "alert");
    el(d, "span", "dct-badge").innerHTML = icon("mic", 18);
    const body = el(d, "div", "dct-words");
    el(body, "p", "", text);
    if (hint) el(body, "p", "dct-hint", TEXT[system()]);
    button(d, "dct-btn", "close", TEXT.close, close);
  }

  function notice() {
    const d = surface("dct-note", "dialog");
    el(d, "span", "dct-badge").innerHTML = icon("shield", 18);
    const body = el(d, "div", "dct-words");
    el(body, "p", "", TEXT.notice);
    const row = el(body, "div", "dct-actions");
    button(row, "dct-act primary", "mic", TEXT.go, () => { store(CONSENT, "1"); close(); begin(); }, true);
    button(row, "dct-act", "close", TEXT.cancel, close, true);
  }

  function pill() {
    const d = surface("dct-pill", "group");
    const level = el(d, "span", "dct-level");
    level.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 5; i++) el(level, "i");
    const words = el(d, "span", "dct-interim", TEXT.listening);
    words.setAttribute("aria-live", "polite");
    const pick = button(d, "dct-lang", "globe", TEXT.language, () => languages(pick), true);
    pick.querySelector("span").textContent = lang.slice(0, 2).toUpperCase();
    pick.title = languageName(lang);
    pick.setAttribute("aria-haspopup", "menu");
    button(d, "dct-btn dct-stop", "stop", TEXT.stop, () => stop(true));
  }

  function languages(anchor) {
    const open = box.querySelector(".dct-menu");
    if (open) { open.remove(); return; }
    const menu = el(box, "div", "dct-menu");
    menu.setAttribute("role", "menu");
    for (const tag of LANGUAGES) {
      const b = button(menu, "", tag === lang ? "check" : "globe", languageName(tag), () => {
        lang = tag;
        store(LANG, tag);
        anchor.querySelector("span").textContent = tag.slice(0, 2).toUpperCase();
        anchor.title = languageName(tag);
        menu.remove();
        if (session) listen();   // a running recogniser keeps its language: start a new one
      }, true);
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(tag === lang));
    }
    menu.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest" });
  }

  const stillHere = () => !!session && host.noteId() === session.noteId && host.canType();

  function type(phrase) {
    if (!stillHere()) return stop();
    const view = host.view(), { from, to } = view.state.selection.main;
    const text = joined(view.state.sliceDoc(Math.max(0, from - 1), from), phrase, view.state.sliceDoc(to, to + 1), lang);
    if (text) view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.dictation", scrollIntoView: true });
  }

  function show(interim) {
    session.interim = interim;
    const words = box?.querySelector(".dct-interim");
    if (!words) return;
    words.textContent = interim || TEXT.listening;
    words.classList.toggle("on", !!interim);
  }

  /** A recogniser for the running session. Browsers end one after a silence: then the next one takes over. */
  function listen() {
    const s = session;
    s.rec?.abort();
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = (s.rec = new Recognition());
    Object.assign(rec, { lang, continuous: true, interimResults: true });
    const mine = () => session === s && s.rec === rec;
    let since = 0;
    rec.onstart = () => {
      since = Date.now();
      s.started = true;
      if (mine() && !document.hasFocus()) stop();
    };
    rec.onresult = (e) => {
      if (!mine()) return;
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) type(r[0].transcript);
        else interim += r[0].transcript;
      }
      if (session === s) show(interim);
    };
    rec.onspeechstart = () => box?.classList.add("heard");
    rec.onspeechend = () => box?.classList.remove("heard");
    rec.onerror = (e) => {
      const kind = errorKind(e.error);
      if (!mine() || kind === "ignore") return;
      stop();
      message(TEXT[kind], kind !== "blocked" && kind !== "nomic");
    };
    rec.onend = () => {
      if (!mine()) return;
      if (!stillHere()) return stop();
      s.quick = Date.now() - since < 800 ? (s.quick || 0) + 1 : 0;
      if (s.quick >= 4) { stop(); message(TEXT.unavailable); return; }
      try { rec.start(); } catch { stop(); }
    };
    try { rec.start(); } catch { stop(); message(TEXT.unavailable); }
  }

  /** The loudness, for the meter. Not on iOS, where a second capture silences the recogniser. */
  async function meter(s) {
    if (system() === "ios" || !navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const release = () => stream.getTracks().forEach((t) => t.stop());
      if (session !== s) return release();
      const audio = new AudioContext(), analyser = audio.createAnalyser(), data = new Uint8Array(256);
      analyser.fftSize = data.length;
      audio.createMediaStreamSource(stream).connect(analyser);
      let frame = 0;
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        const loud = Math.sqrt(data.reduce((sum, v) => sum + (v - 128) ** 2, 0) / data.length) / 128;
        box?.style.setProperty("--level", Math.min(1, loud * 5).toFixed(2));
        frame = requestAnimationFrame(tick);
      };
      box?.classList.add("metered");
      tick();
      s.meter = () => { cancelAnimationFrame(frame); release(); audio.close(); };
    } catch { /* the meter then follows the recogniser's speech events */ }
  }

  const leave = () => { if (session?.started) stop(); };
  const hidden = () => { if (document.hidden) stop(); };

  /** `keep`: stopped by hand, so what was heard but not yet final goes in too. */
  function stop(keep = false) {
    const s = session;
    if (s) {
      if (keep && s.interim && stillHere()) type(s.interim);
      if (session !== s) return;
      session = null;
      s.rec?.abort();
      s.meter?.();
      window.removeEventListener("blur", leave);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hidden);
    }
    close();
  }

  function begin() {
    if (host.noteId() == null || !host.canType()) return;
    host.showEditor();
    session = { noteId: host.noteId(), interim: "" };
    window.addEventListener("blur", leave);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
    pill();
    listen();
    if (session) meter(session);
  }

  return {
    async toggle() {
      await lazyStyle("dictation");
      if (session) return stop(true);
      if (box) return close();
      if (!speechSupported()) return message(TEXT.unavailable);
      if (host.noteId() == null || !host.canType()) return;
      if (!stored(CONSENT)) return notice();
      begin();
    },
    check() { if (session && !stillHere()) stop(); },
  };
}
