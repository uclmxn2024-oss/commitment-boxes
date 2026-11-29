// Data layer. Exposes the same small API the page was first written against
// (collection().onSnapshot / add, doc().set / update / delete), on top of Supabase.
// With no Supabase address in config.js it runs in memory ("demo mode") and saves nothing.

const NAMES = ["items", "events", "imports", "grades"];
const CACHE_KEY = "cb-cache-v1";

export function createStore(cfg) {
  const memory = !cfg || !cfg.url || !cfg.anonKey;
  const rows = Object.fromEntries(NAMES.map((n) => [n, new Map()]));
  const listeners = Object.fromEntries(NAMES.map((n) => [n, new Set()]));
  const authListeners = new Set();
  let sb = null, session = null, userId = null;

  const snap = (name) => ({ docs: [...rows[name].values()].map((r) => ({ id: r.id, data: () => r.data })) });
  const notify = (name) => { for (const cb of listeners[name]) { try { cb(snap(name)); } catch (e) { console.error(e); } } };
  const cacheSave = () => {
    if (memory) return;
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ u: userId, rows: Object.fromEntries(NAMES.map((n) => [n, [...rows[n].values()]])) })); } catch (e) { /* storage full or blocked */ }
  };
  const cacheLoad = () => {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      if (!c || (userId && c.u !== userId)) return false;
      for (const n of NAMES) { rows[n].clear(); for (const r of c.rows[n] || []) rows[n].set(r.id, r); }
      return true;
    } catch (e) { return false; }
  };
  const newId = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "").slice(0, 20) : Math.random().toString(36).slice(2, 22));
  const fail = (e) => { const err = new Error(e && e.message ? e.message : "save failed"); err.code = e && e.code; return err; };

  async function write(name, id, data) {
    const prev = rows[name].get(id);
    rows[name].set(id, { id, data });
    notify(name);
    if (memory) return;
    const { error } = await sb.from(name).upsert({ id, user_id: userId, data });
    if (error) { if (prev) rows[name].set(id, prev); else rows[name].delete(id); notify(name); throw fail(error); }
    cacheSave();
  }
  async function remove(name, id) {
    const prev = rows[name].get(id);
    rows[name].delete(id); notify(name);
    if (memory) return;
    const { error } = await sb.from(name).delete().eq("id", id).eq("user_id", userId);
    if (error) { if (prev) rows[name].set(id, prev); notify(name); throw fail(error); }
    cacheSave();
  }

  const api = {
    memory,
    get email() { return session && session.user ? session.user.email : memory ? "Demo mode" : ""; },
    get signedIn() { return memory || !!session; },

    collection(name) {
      return {
        onSnapshot(cb) { listeners[name].add(cb); cb(snap(name)); return () => listeners[name].delete(cb); },
        add(data) { const id = newId(); return write(name, id, data).then(() => ({ id })); },
      };
    },
    doc(path) {
      const [name, id] = path.split("/");
      return {
        set: (data) => write(name, id, data),
        update: (patch) => { const cur = rows[name].get(id); return write(name, id, { ...(cur ? cur.data : {}), ...patch }); },
        delete: () => remove(name, id),
      };
    },
    /** Whole-object read for the Grades tab and tests. */
    get(name, id) { const r = rows[name].get(id); return r ? r.data : null; },

    onAuth(cb) { authListeners.add(cb); },

    async init() {
      if (memory) {
        const seed = window.__CB_SEED || {};
        for (const n of NAMES) for (const [id, data] of Object.entries(seed[n] || {})) rows[n].set(id, { id, data });
        return;
      }
      sb = window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
      const { data } = await sb.auth.getSession();
      session = data.session; userId = session ? session.user.id : null;
      sb.auth.onAuthStateChange((_e, s) => {
        const was = userId; session = s; userId = s ? s.user.id : null;
        if (userId !== was) for (const cb of authListeners) cb(!!s);
      });
    },

    async signIn(email, password) {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw fail(error);
      session = data.session; userId = session.user.id;
    },
    async signUp(email, password) {
      const { data, error } = await sb.auth.signUp({ email, password });
      if (error) throw fail(error);
      if (!data.session) throw Object.assign(new Error("Check your email to confirm your account, then sign in."), { code: "confirm" });
      session = data.session; userId = session.user.id;
    },
    async signOut() { if (sb) await sb.auth.signOut(); session = null; userId = null; for (const n of NAMES) { rows[n].clear(); notify(n); } try { localStorage.removeItem(CACHE_KEY); } catch (e) { /* ignore */ } },

    /** Load everything for the signed-in user, then keep it live. */
    async load(onOffline) {
      if (memory) { for (const n of NAMES) notify(n); return; }
      const hadCache = cacheLoad();
      if (hadCache) for (const n of NAMES) notify(n);
      try {
        for (const n of NAMES) {
          const fresh = new Map(); let from = 0;
          for (;;) {
            const { data, error } = await sb.from(n).select("id,data").order("id").range(from, from + 999);
            if (error) throw error;
            for (const r of data) fresh.set(r.id, { id: r.id, data: r.data });
            if (data.length < 1000) break; from += 1000;
          }
          rows[n] = fresh; notify(n);
        }
        cacheSave();
        const ch = sb.channel("cb-live");
        for (const n of NAMES) {
          ch.on("postgres_changes", { event: "*", schema: "public", table: n }, (p) => {
            if (p.eventType === "DELETE") rows[n].delete(p.old.id);
            else rows[n].set(p.new.id, { id: p.new.id, data: p.new.data });
            notify(n); cacheSave();
          });
        }
        ch.subscribe();
      } catch (e) { if (onOffline) onOffline(hadCache, e); }
    },

    /* ----- preferences, secrets, notifications ----- */
    async getPrefs() { if (memory) return {}; const { data } = await sb.from("prefs").select("data").maybeSingle(); return (data && data.data) || {}; },
    async setPrefs(p) { if (memory) return; const { error } = await sb.from("prefs").upsert({ user_id: userId, data: p }); if (error) throw fail(error); },
    async privateStatus() { if (memory) return { has_moodle: false, feed_token: "demo", last_sync: null, last_result: null }; const { data, error } = await sb.rpc("private_status"); if (error) throw fail(error); return data; },
    async saveMoodleUrl(u) { if (memory) return; const { error } = await sb.rpc("save_moodle_url", { u }); if (error) throw fail(error); },
    async savePushSub(sub) { if (memory) return; const { error } = await sb.from("push_subscriptions").upsert({ endpoint: sub.endpoint, user_id: userId, sub: sub.toJSON(), ua: navigator.userAgent.slice(0, 200) }); if (error) throw fail(error); },
    async dropPushSub(endpoint) { if (memory) return; await sb.from("push_subscriptions").delete().eq("endpoint", endpoint); },
    async callFn(route) {
      if (memory) return { ok: false, error: "Demo mode: connect Supabase first." };
      const res = await fetch(cfg.url + "/functions/v1/cb/" + route, { method: "POST", headers: { Authorization: "Bearer " + session.access_token, apikey: cfg.anonKey, "Content-Type": "application/json" }, body: "{}" });
      let body = null; try { body = await res.json(); } catch (e) { /* not json */ }
      if (!res.ok) return { ok: false, error: (body && body.error) || "Server answered " + res.status };
      return body;
    },
    feedUrl(token) { return cfg.url ? cfg.url + "/functions/v1/cb/feed?t=" + token : ""; },
  };
  return api;
}
