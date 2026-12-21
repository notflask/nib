// One tab per vault may write (and sync). Web Locks decide who that is and free the vault when a tab closes or crashes;
// browsers without them ask the other tabs instead. Neither is what keeps the data safe: that is the fence in
// store.js, a token every write checks, so a tab that lost the vault (frozen and stolen from) cannot write any more.
const ACK = 1500;      // an awake owner answers at once
const SAVE = 12000;    // ... and then gets this long to save
const ASK = 500;       // without Web Locks: how long to wait for an owner to say it exists

const sleep = (ms, v) => new Promise((r) => setTimeout(r, ms, v));
export const newToken = () => Date.now().toString(36) + Math.random().toString(36).slice(2);
const lockName = (vault) => "nib-vault:" + vault;

/** A message channel between the tabs of one vault: BroadcastChannel, or storage events in older browsers. */
function channel(name, onMessage) {
  if (typeof BroadcastChannel === "function") {
    const c = new BroadcastChannel(name);
    c.onmessage = (e) => onMessage(e.data);
    return { post: (m) => c.postMessage(m), close: () => c.close() };
  }
  const listen = (e) => { if (e.key === name && e.newValue) onMessage(JSON.parse(e.newValue).m); };
  addEventListener("storage", listen);
  return {
    post: (m) => { try { localStorage.setItem(name, JSON.stringify({ m, n: newToken() })); localStorage.removeItem(name); } catch { /* storage blocked */ } },
    close: () => removeEventListener("storage", listen),
  };
}

export class TabOwner {
  /**
   * `release()`: save everything and stop writing, resolve false to keep the vault. `lost()`: someone else took it.
   * `rescue()`: another tab left text for the owner to store.
   */
  constructor(vault, { release, lost, rescue }, locks = globalThis.navigator?.locks) {
    this.vault = vault;
    this.hooks = { release, lost, rescue };
    this.locks = locks;
    this.id = newToken();   // also the fence token this tab writes with
    this.owner = false;
    this.unlock = null;
    this.waiting = null;    // messages a claim is waiting for
    this.ch = channel("nib-tabs:" + vault, (m) => this.receive(m));
  }

  post(t) { this.ch.post({ t, from: this.id }); }

  async receive({ t, from }) {
    if (from === this.id) return;
    this.waiting?.(t);
    if (t === "claimed") this.drop(true);
    if (!this.owner) return;
    if (t === "who") this.post("here");
    else if (t === "rescue") this.hooks.rescue?.();
    else if (t === "release" && !this.releasing) {
      this.releasing = true;
      this.post("ack");
      const ok = await this.hooks.release().catch(() => false);
      this.releasing = false;
      if (ok && this.owner) { this.drop(); this.post("done"); } else this.post("refused");
    }
  }

  /** The next message of one of these types, or null after `ms`. */
  message(types, ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(null), ms);
      const done = (t) => { clearTimeout(timer); this.waiting = null; resolve(t); };
      this.waiting = (t) => { if (types.includes(t)) done(t); };
    });
  }

  /** Resolves true once the lock is ours, false when it is not to be had. */
  lock(options) {
    return new Promise((resolve) => {
      let held = false;
      this.locks.request(lockName(this.vault), options, (l) => {
        if (!l) return resolve(false);
        held = true;
        const kept = new Promise((r) => (this.unlock = r));
        resolve(true);
        return kept;
      }).catch(() => { if (held) this.drop(true); else resolve(false); });   // held and rejected: stolen
    });
  }

  /** Lets go of the vault. `taken`: not by choice, the app has to hear about it. */
  drop(taken = false) {
    if (!this.owner) return;
    this.owner = false;
    this.unlock?.();
    this.unlock = null;
    if (taken) this.hooks.lost?.();
  }

  /** Tries to become the owner; with `takeover` also from a tab that has the vault now. */
  async claim(takeover = false) {
    if (this.owner) return true;
    const got = this.locks ? await this.claimLock(takeover) : await this.claimAsking(takeover);
    if (got) { this.owner = true; this.post("claimed"); }
    return got;
  }

  async claimLock(takeover) {
    if (await this.lock({ ifAvailable: true })) return true;
    if (!takeover) return false;
    const answer = this.message(["ack"], ACK);
    this.post("release");
    const abort = new AbortController();
    const queued = this.lock({ signal: abort.signal });   // also covers an owner that simply closes
    const first = await Promise.race([queued, answer]);
    if (first === true) return true;
    if (first === "ack") {
      const then = await Promise.race([queued, this.message(["refused"], SAVE)]);
      if (then === true) return true;
      if (then === "refused") { abort.abort(); return await queued; }
    }
    abort.abort();
    if (await queued) return true;   // granted just before the abort
    return this.lock({ steal: true });   // frozen or stuck: its writes are fenced off from now on
  }

  async claimAsking(takeover) {
    const here = this.message(["here"], ASK);
    this.post("who");
    if (!(await here)) return true;
    if (!takeover) return false;
    const answer = this.message(["ack"], ACK);
    this.post("release");
    if (!(await answer)) return true;
    return (await this.message(["done", "refused"], SAVE)) !== "refused";
  }

  /** Whether some tab holds the vault (only knowable with Web Locks or an answering owner). */
  async held() {
    if (this.locks) return !(await new Promise((resolve) => this.locks.request(lockName(this.vault), { ifAvailable: true }, (l) => resolve(!!l))));
    const here = this.message(["here"], ASK);
    this.post("who");
    return !!(await here);
  }

  close() { this.drop(); this.ch.close(); }
}
