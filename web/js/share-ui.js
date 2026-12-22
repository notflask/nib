// The share dialog ("Share as web page") and the list of shared pages in Settings. Nothing leaves the device before
// "Create link" or "Update page" is pressed; the preview shows exactly what the reader will get.
import { i18nObject, f, locale, getLanguage } from "./i18n.js";
import { icon } from "./icons.js";
import { toast } from "./toast.js";
import { el } from "./history-ui.js";
import { showPage } from "./share-view.js";
import * as share from "./share-api.js";

export const TEXT = i18nObject("share-ui", {
  title: "Share as web page",
  menu: "Share as web page…",
  close: "Close",
  preview: "Preview of the shared page",
  preparing: "Preparing…",
  create: "Create link",
  creating: "Encrypting…",
  update: "Update page",
  updated: "Page updated",
  copy: "Copy link",
  copied: "Link copied",
  link: "Link",
  stop: "Stop sharing",
  stopConfirm: "Click again to stop",
  stopped: "Sharing stopped. The page is deleted.",
  expires: "Expires",
  day1: "1 day", day7: "7 days", day30: "30 days", never: "Never",
  until: f("Available until {0}"),
  forever: "Available until you stop sharing",
  password: "Password",
  passwordPlaceholder: "At least 8 characters",
  passwordKeep: "Unchanged",
  passwordShort: "Use at least 8 characters.",
  privacy: "Encrypted on this device. Anyone with the link can read it.",
  privacyPassword: "Encrypted on this device. Readers need the link and the password.",
  notIncluded: "Not included",
  frontMatter: "Front matter and tags",
  localFiles: "Local files",
  remoteImages: "Images from the web",
  privateLinks: "Private links",
  embeds: "Embeds",
  figures: "Diagrams that could not be drawn",
  wikiLinks: "Links to other notes become plain text",
  noAccount: "Sharing needs a Nib account: the page is stored there, encrypted.",
  openAccount: "Open account settings",
  noShares: "Shared links are not available on this server yet.",
  failedRender: "This note could not be prepared.",
  tooLarge: "This note is too large to share.",
  list: "Shared links",
  listHint: "Pages you share from a note. Their links can only be copied on the device that made them.",
  empty: "Nothing is shared.",
  elsewhere: "Shared from another device",
  expiresOn: f("Expires {0}"),
  noExpiry: "Never expires",
  retry: "Try again",
});
const T = TEXT;
const DAYS = [[1, "day1"], [7, "day7"], [30, "day30"], [0, "never"]];
// a server without the share routes answers a bare 404
const message = (e) => { const s = String(e?.message || e); return /answered 404/.test(s) ? T.noShares : s; };
const dateOf = (secs) => new Date(secs * 1000).toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" });
const theme = () => document.documentElement.dataset.theme || "";

function button(parent, text, cls, run, glyph) {
  const b = el(parent, "button", "", "btn " + cls);
  b.type = "button";
  if (glyph) b.innerHTML = icon(glyph, 16);
  const label = el(b, "span", text);
  b.setLabel = (s) => { label.textContent = s; };
  b.onclick = () => run(b);
  return b;
}
function labelled(parent, glyph, text) {
  const l = el(parent, "span", "", "share-label");
  l.innerHTML = icon(glyph, 16);
  el(l, "span", text);
}
/** Runs once at a time; the failure lands in `error`. */
function guard(error, run) {
  return async (b) => {
    if (b.ariaBusy === "true") return;
    b.ariaBusy = "true";
    error.textContent = "";
    try { await run(b); } catch (e) { error.textContent = message(e); }
    finally { b.ariaBusy = "false"; }
  };
}
/** A button that asks for a second click before it acts. */
function confirmButton(parent, text, again, error, run, glyph) {
  let armed = 0;
  return button(parent, text, "quiet", guard(error, async (b) => {
    if (!armed) {
      b.classList.add("danger");
      b.setLabel(again);
      armed = setTimeout(() => { armed = 0; b.classList.remove("danger"); b.setLabel(text); }, 3000);
      return;
    }
    clearTimeout(armed);
    armed = 0;
    await run(b);
  }), glyph);
}
async function copy(link) {
  await navigator.clipboard.writeText(link);
  toast(T.copied);
}

let open = null;

/**
 * note: { id (stable key), title, body }. `vault` names the vault, `openAccount` leads to the sign-in settings.
 */
export async function openShare({ note, vault, openAccount, exists }) {
  open?.close();
  const d = el(document.body, "dialog", "", "share-sheet");
  open = d;
  d.setAttribute("aria-label", T.title);
  d.onkeydown = (e) => e.stopPropagation();
  d.onclose = () => { d.remove(); if (open === d) open = null; };
  d.addEventListener("mousedown", (e) => { if (e.target === d) d.close(); });
  const head = el(d, "header", "", "share-head");
  head.insertAdjacentHTML("beforeend", `<span class="share-badge">${icon("share", 18)}</span>`);
  el(head, "strong", T.title);
  const x = el(head, "button", "", "icon-btn");
  x.innerHTML = icon("close");
  x.setAttribute("aria-label", T.close);
  x.onclick = () => d.close();
  d.showModal();

  const account = await share.account().catch(() => null);
  if (!account?.signedIn) {
    d.classList.add("small");
    const box = el(d, "div", "", "share-gate");
    el(box, "p", T.noAccount);
    button(box, T.openAccount, "primary", () => { d.close(); openAccount(); });
    return;
  }

  const body = el(d, "div", "", "share-body");
  const pane = el(body, "div", "", "share-preview");
  const wait = el(pane, "p", T.preparing, "share-wait");
  wait.setAttribute("role", "status");
  const frame = el(pane, "iframe");
  frame.title = T.preview;
  frame.style.visibility = "hidden";
  const side = el(body, "div", "", "share-side");

  let page = null, current = null, days = 30;
  const [render, shares] = await Promise.all([
    import("./share-render.js").then((m) => m.renderShare(note.body, { origin: new URL(account.server).origin, exists })).catch((e) => { console.error(e); return null; }),
    share.list().catch((e) => e),
  ]);
  if (!d.isConnected) return;
  if (!render) { wait.textContent = T.failedRender; return; }
  page = { title: note.title, html: render.html };
  wait.remove();
  frame.style.visibility = "";
  showPage(frame, page, { cssUrl: "share-page/reader.css", origin: new URL(account.server).origin, lang: getLanguage(), theme: theme(), inert: true });
  if (!Array.isArray(shares)) { el(side, "p", message(shares), "share-error").setAttribute("role", "alert"); return; }
  const all = share.keys.all();
  current = shares.find((s) => all[s.id]?.note === note.id && all[s.id]?.vault === vault) || null;
  if (current) days = null;

  function draw() {
    side.textContent = "";
    const group = (cls = "") => el(side, "div", "", "share-group " + cls);
    const known = current && share.keys.get(current.id);
    const error = document.createElement("p");
    error.className = "share-error";
    error.setAttribute("role", "alert");

    if (current) {
      const row = el(group(), "div", "", "share-link");
      const input = el(row, "input", "", "s-input");
      input.readOnly = true;
      input.value = share.linkOf(account.server, current.id, known.key);
      input.setAttribute("aria-label", T.link);
      input.onfocus = () => input.select();
      button(row, T.copy, "primary", guard(error, () => copy(input.value)), "copy");
      el(row, "p", current.expires ? T.until(dateOf(current.expires)) : T.forever, "share-fine");
    }

    const access = group();
    const exp = el(access, "div", "", "share-field");
    labelled(exp, "clock", T.expires);
    const seg = el(exp, "div", "", "segmented text");
    seg.setAttribute("role", "radiogroup");
    seg.setAttribute("aria-label", T.expires);
    for (const [n, key] of DAYS) {
      const b = el(seg, "button", T[key]);
      b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(days === n));
      b.onclick = guard(error, async () => {
        if (current) {
          const r = await share.setExpiry(current.id, n);
          current.expires = r.expires;
        }
        days = n;
        draw();
      });
    }

    const pw = el(access, "div", "", "share-field inline");
    labelled(pw, "lock", T.password);
    const sw = el(pw, "button", "", "switch");
    sw.type = "button";
    sw.setAttribute("role", "switch");
    sw.setAttribute("aria-label", T.password);
    let wanted = !!known?.password;
    sw.setAttribute("aria-checked", String(wanted));
    const input = el(access, "input", "", "s-input share-password");
    input.type = "password";
    input.autocomplete = "new-password";
    input.placeholder = known?.password ? T.passwordKeep : T.passwordPlaceholder;
    input.setAttribute("aria-label", T.password);
    input.hidden = !wanted;
    const privacy = () => { note_.textContent = wanted ? T.privacyPassword : T.privacy; };
    sw.onclick = () => {
      wanted = !wanted;
      sw.setAttribute("aria-checked", String(wanted));
      input.hidden = !wanted;
      privacy();
      if (wanted) input.focus();
    };

    const out = omitted(render.skipped);
    const box = group("share-out");
    el(box, "h3", T.notIncluded);
    const ul = el(box, "ul");
    for (const [glyph, text, n] of out) {
      const li = el(ul, "li");
      li.innerHTML = icon(glyph, 16);
      el(li, "span", text);
      if (n) el(li, "b", String(n));
    }

    const fine = el(side, "p", "", "share-fine share-safe");
    fine.innerHTML = icon("shield", 16);
    const note_ = el(fine, "span");
    privacy();
    const actions = el(side, "div", "", "share-actions");
    const send = async (b) => {
      // null keeps the password the page has; "" removes it
      let password = "";
      if (wanted) {
        password = input.value;
        if (!password && known?.password) password = null;
        else if (password.length < 8) { input.focus(); throw new Error(T.passwordShort); }
      }
      const label = current ? T.update : T.create;
      b.setLabel(T.creating);
      try {
        const r = await share.publish({ ...page, updated: Date.now() }, { existing: current?.id, days: days ?? 30, password, note: note.id, vault, title: note.title });
        const fresh = !current;
        current = { id: r.id, expires: r.expires };
        days = null;
        draw();
        if (fresh) { await copy(share.linkOf(account.server, r.id, r.key)).catch(() => {}); side.querySelector(".share-link .btn")?.focus({ preventScroll: true }); }
        else toast(T.updated);
      } catch (e) {
        b.setLabel(label);
        throw /too large/i.test(message(e)) ? new Error(T.tooLarge) : e;
      }
    };
    if (current) {
      button(actions, T.update, "quiet", guard(error, send), "restore");
      confirmButton(actions, T.stop, T.stopConfirm, error, async () => {
        await share.revoke(current.id);
        current = null;
        days = 30;
        draw();
        toast(T.stopped, { kind: "info" });
      }, "close");
    } else button(actions, T.create, "primary wide", guard(error, send), "link");
    side.append(error);
    side.scrollTop = 0;
  }
  draw();
}

function omitted(s) {
  const out = [["hash", T.frontMatter, 0]];
  for (const [key, glyph] of [["localFiles", "folder"], ["remoteImages", "image"], ["privateLinks", "lock"], ["embeds", "notes"], ["figures", "chart"], ["wikiLinks", "link"]]) if (s[key]) out.push([glyph, T[key], s[key]]);
  return out;
}

/** Settings → Shared links. */
export async function sharesPage(host, { openAccount }) {
  host.textContent = "";
  const root = el(host, "section", "", "share-list");
  el(root, "p", T.listHint, "share-fine");
  const error = document.createElement("p");
  error.className = "share-error";
  error.setAttribute("role", "alert");
  const account = await share.account().catch(() => null);
  if (!root.isConnected) return;
  if (!account?.signedIn) {
    el(root, "p", T.noAccount);
    button(root, T.openAccount, "primary", openAccount);
    return;
  }
  let shares;
  try { shares = await share.list(); }
  catch (e) {
    error.textContent = message(e);
    root.append(error);
    button(root, T.retry, "quiet", () => sharesPage(host, { openAccount }));
    return;
  }
  if (!root.isConnected) return;
  const all = share.keys.all();
  const empty = () => el(root, "p", T.empty, "share-empty");
  if (!shares.length) empty();
  for (const s of shares) {
    const known = all[s.id];
    const row = el(root, "div", "", "s-row share-row");
    const label = el(row, "div", "", "s-label");
    const name = el(label, "span", "", "share-name");
    name.innerHTML = icon("globe", 16);
    el(name, "span", known?.title || T.elsewhere);
    if (known?.password) name.insertAdjacentHTML("beforeend", icon("lock", 14));
    el(label, "span", s.expires ? T.expiresOn(dateOf(s.expires)) : T.noExpiry, "s-hint");
    const actions = el(row, "div", "", "share-row-actions");
    if (known) button(actions, T.copy, "quiet", guard(error, () => copy(share.linkOf(account.server, s.id, known.key))), "copy");
    confirmButton(actions, T.stop, T.stopConfirm, error, async () => {
      await share.revoke(s.id);
      row.remove();
      if (!root.querySelector(".share-row")) empty();
      toast(T.stopped, { kind: "info" });
    });
  }
  root.append(error);
}
