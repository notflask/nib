// The login page of the web version, and the step after it: picking the vault. Everything else is the app itself.
import { TEXT as PT, standalone, iosSafari, canInstall, install, onInstallChange } from "./pwa.js";
import { i18nObject, setLanguage } from "../js/i18n.js";
import * as acct from "./account.js";
import { session, loadState, setGoogle, driveVaults, openVault } from "./backend.js";

const T = i18nObject("gate", {
  title: "Sign in to Nib",
  lead: "Use the Nib account you created in the desktop app. Your notes stay in your own Google Drive.",
  email: "E-mail",
  password: "Password",
  signIn: "Sign in",
  working: "Signing in…",
  openingDrive: "Opening your notes…",
  noGoogleTitle: "No Google Drive connection yet",
  noGoogleText: "Your Nib account does not carry a Google Drive connection. Open Nib on your computer, connect Google Drive, then sign in to the Nib account there once. After that, sign in here again.",
  localOnly: "Continue with a local vault",
  signOutBtn: "Use another account",
  expiredTitle: "Google Drive needs a new sign-in",
  vaultsTitle: "Choose a vault",
  vaultsLead: "These vaults exist on your Google Drive.",
  newVault: "New vault",
  newVaultPh: "Vault name",
  create: "Create",
  open: "Open",
  footer: "No account yet? Create it in the desktop app. Registration on the server is closed.",
});

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const MARK = '<img src="icon-192.png" alt="" width="64" height="64" decoding="async">';

function card(html) {
  let host = document.getElementById("gate");
  if (!host) { host = document.createElement("div"); host.id = "gate"; document.body.append(host); }
  host.innerHTML = `<div class="gate-card" role="dialog" aria-modal="true"><div class="gate-mark">${MARK}</div>${html}</div>`;
  return host;
}

function installHint(box) {
  if (standalone()) return;
  const draw = () => {
    box.hidden = false; box.textContent = "";
    if (canInstall()) {
      const b = Object.assign(document.createElement("button"), { type: "button", className: "gate-btn", textContent: PT.installTitle });
      b.onclick = () => install();
      box.append(b);
    } else if (iosSafari()) box.append(Object.assign(document.createElement("p"), { className: "gate-foot", textContent: PT.installTitle + ": " + PT.installIos }));
    else box.hidden = true;
  };
  draw(); onInstallChange(draw);
}
export const done = () => { document.getElementById("gate")?.remove(); document.documentElement.classList.remove("gating"); };

/** Resolves once a vault is open. `fresh` is what loadState() returned. */
export async function runGate(fresh) {
  let lang = "auto";
  try { lang = JSON.parse(localStorage.getItem("settings.v1") || "{}").language || "auto"; } catch { /* default */ }
  await setLanguage(lang);
  document.documentElement.classList.add("gating");
  if (fresh.signedIn && fresh.google) return chooseVault();
  return credentials();
}

function credentials(note = "") {
  const g = card(`
    <h1>${esc(T.title)}</h1>
    <p class="gate-lead">${esc(T.lead)}</p>
    <form class="gate-form" novalidate>
      <label>${esc(T.email)}<input name="email" type="email" inputmode="email" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
      <label>${esc(T.password)}<input name="password" type="password" autocomplete="current-password" required></label>
      <p class="gate-error" role="alert">${esc(note)}</p>
      <button class="gate-btn primary" type="submit">${esc(T.signIn)}</button>
    </form>
    <p class="gate-foot">${esc(T.footer)}</p>
    <div class="gate-install" hidden></div>`);
  installHint(g.querySelector(".gate-install"));
  const form = g.querySelector("form"), err = g.querySelector(".gate-error"), btn = g.querySelector("button");
  form.email.focus();
  return new Promise((resolve) => {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const email = form.email.value.trim(), password = form.password.value;
      if (!email || !password) { err.textContent = T.email + " / " + T.password; return; }
      btn.disabled = true; btn.textContent = T.working; err.textContent = "";
      try {
        const r = await acct.signIn(email, password);
        session.set({ token: r.token, email: r.email || email });
        btn.textContent = T.openingDrive;
        let google = null;
        try { google = await acct.googleOf(r.token, password); } catch (ex) { await setGoogle(null); return resolve(noGoogle(ex.message)); }
        if (!google) return resolve(noGoogle());
        await setGoogle(google);
        resolve(await chooseVault());
      } catch (ex) {
        err.textContent = ex.message;
        btn.disabled = false; btn.textContent = T.signIn;
      }
    };
  });
}

function noGoogle(why = "") {
  const g = card(`
    <h1>${esc(T.noGoogleTitle)}</h1>
    <p class="gate-lead">${esc(why || T.noGoogleText)}</p>
    <button class="gate-btn primary" data-local>${esc(T.localOnly)}</button>
    <button class="gate-btn" data-other>${esc(T.signOutBtn)}</button>`);
  return new Promise((resolve) => {
    g.querySelector("[data-local]").onclick = async () => { await openVault("Notes"); resolve(); };
    g.querySelector("[data-other]").onclick = async () => { session.clear(); resolve(credentials()); };
  });
}

async function chooseVault() {
  const st = await loadState();
  let names = [];
  try { names = await driveVaults(); } catch { /* offline or expired: fall back to what is on this device */ }
  const all = [...new Set([...st.names, ...names])];
  if (all.length === 1 && st.names.length <= 1) { await openVault(all[0]); return; }
  if (all.length === 0) { await openVault("Notes"); return; }
  if (st.names.length) { await openVault(st.names[0]); return; }
  const g = card(`
    <h1>${esc(T.vaultsTitle)}</h1>
    <p class="gate-lead">${esc(T.vaultsLead)}</p>
    <div class="gate-list">${all.map((n) => `<button class="gate-btn" data-vault="${esc(n)}">${esc(n)}<span>${esc(T.open)}</span></button>`).join("")}</div>
    <form class="gate-new"><input name="name" placeholder="${esc(T.newVaultPh)}" aria-label="${esc(T.newVault)}" autocapitalize="sentences"><button class="gate-btn" type="submit">${esc(T.create)}</button></form>`);
  return new Promise((resolve) => {
    g.querySelectorAll("[data-vault]").forEach((b) => { b.onclick = async () => { await openVault(b.dataset.vault); resolve(); }; });
    g.querySelector(".gate-new").onsubmit = async (e) => { e.preventDefault(); const n = e.target.name.value.trim(); if (n) { await openVault(n); resolve(); } };
  });
}
