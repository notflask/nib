// The reader page of a shared note (served at /s/<id>): fetch the ciphertext, decrypt it with the key from the link's
// fragment, show it. Nothing is stored and the fragment is never sent anywhere.
import { i18nObject, setLanguage, locale, getLanguage } from "./i18n.js";
import * as sc from "./share-crypto.js";
import { showPage } from "./share-view.js";

export const TEXT = i18nObject("share-reader", {
  loading: "Opening…",
  passwordTitle: "This page is protected",
  password: "Password",
  open: "Open",
  wrong: "Wrong password",
  goneTitle: "This page is gone",
  goneText: "It has expired, was removed, or never existed.",
  brokenTitle: "This link is incomplete",
  brokenText: "Copy the whole link again, including everything after the #.",
  offlineTitle: "Cannot load the page",
  offlineText: "Check your connection and try again.",
  busyText: "Too many requests. Try again in a few minutes.",
  retry: "Try again",
  updated: "Updated {date}",
});
const T = TEXT;
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || "", textContent: text || "" });

function card(title, text, ...more) {
  const box = el("section", "card");
  box.append(el("h1", "", title));
  if (text) box.append(el("p", "", text));
  box.append(...more);
  $("state").replaceChildren(box);
  $("state").hidden = false;
  $("page").hidden = true;
  return box;
}
const retry = (run) => { const b = el("button", "go", T.retry); b.type = "button"; b.onclick = run; return b; };

async function show(data) {
  const frame = $("page");
  document.title = String(data.title || "Nib");
  $("state").hidden = true;
  frame.hidden = false;
  frame.title = document.title;
  const date = Number.isFinite(data.updated) ? new Date(data.updated).toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" }) : "";
  await showPage(frame, data, { cssUrl: "/s/assets/reader.css", when: date, lang: getLanguage(), fit: true });
}

function ask(bytes, id, key) {
  const form = el("form", "");
  const input = Object.assign(el("input"), { type: "password", autocomplete: "off", required: true, placeholder: T.password });
  input.setAttribute("aria-label", T.password);
  const go = el("button", "go", T.open);
  const err = el("p", "err");
  err.setAttribute("role", "alert");
  form.append(input, go, err);
  card(T.passwordTitle, "", form);
  input.focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    go.textContent = T.loading;
    err.textContent = "";
    try { await show(await sc.open(bytes, id, key, input.value)); }
    catch { err.textContent = T.wrong; input.select(); go.disabled = false; go.textContent = T.open; }
  };
}

async function start() {
  await setLanguage("auto");
  document.title = "Nib";
  card(T.loading).classList.add("wait");
  const id = location.pathname.split("/").pop(), key = location.hash.slice(1);
  if (!sc.validId(id)) return card(T.goneTitle, T.goneText);
  if (!sc.linkKey(key)) return card(T.brokenTitle, T.brokenText);
  let res;
  try { res = await fetch(`/v1/public/shares/${id}`, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" }); }
  catch { return card(T.offlineTitle, T.offlineText, retry(start)); }
  if (res.status === 404) return card(T.goneTitle, T.goneText);
  if (!res.ok) return card(T.offlineTitle, res.status === 429 ? T.busyText : T.offlineText, retry(start));
  const bytes = new Uint8Array(await res.arrayBuffer());
  const head = sc.inspect(bytes);
  if (!head || !globalThis.crypto?.subtle) return card(T.brokenTitle, T.brokenText);
  if (head.password) return ask(bytes, id, key);
  try { await show(await sc.open(bytes, id, key)); }
  catch { card(T.brokenTitle, T.brokenText); }
}

addEventListener("hashchange", () => location.reload());
// Printing: the frame is already as tall as its content.
start();
