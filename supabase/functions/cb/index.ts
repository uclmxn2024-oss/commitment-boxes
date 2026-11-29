// One edge function with four routes:
//   POST /cb/tick       called every 5 minutes by the database scheduler (needs x-cron-secret)
//   POST /cb/sync       "Sync now" button (needs the signed-in user's token)
//   POST /cb/push-test  "Send a test notification" button (same)
//   GET  /cb/feed?t=…   calendar feed for the iPhone Calendar app (secret token in the link)
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import * as L from "./lib.js";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC") ?? "", VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") ?? "";
if (VAPID_PUBLIC && VAPID_PRIVATE) webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@example.com", VAPID_PUBLIC, VAPID_PRIVATE);

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, x-cron-secret", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });

type Doc = Record<string, any> & { id: string };
const flat = (rows: any[] | null): Doc[] => (rows ?? []).map((r) => ({ ...r.data, id: r.id }));

async function loadData(userId: string) {
  const [items, events, imports] = await Promise.all(["items", "events", "imports"].map((t) => admin.from(t).select("id,data").eq("user_id", userId).limit(5000)));
  return { items: flat(items.data), events: flat(events.data), imports: flat(imports.data) };
}
async function loadPrefs(userId: string) {
  const { data } = await admin.from("prefs").select("data").eq("user_id", userId).maybeSingle();
  return { ...L.DEFAULT_PREFS, ...(data?.data ?? {}) };
}

async function sendPush(userId: string, payload: Record<string, unknown>) {
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return { sent: 0, failed: 0, error: "VAPID keys are not set" };
  const { data: subs } = await admin.from("push_subscriptions").select("endpoint,sub").eq("user_id", userId);
  let sent = 0, failed = 0, lastError = "";
  for (const s of subs ?? []) {
    try { await webpush.sendNotification(s.sub, JSON.stringify(payload), { TTL: 3600 }); sent++; }
    catch (e: any) {
      failed++; lastError = `${e?.statusCode ?? ""} ${e?.body ?? e?.message ?? ""}`.trim();
      if (e?.statusCode === 404 || e?.statusCode === 410) await admin.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
    }
  }
  return { sent, failed, error: lastError };
}

function safeCalendarUrl(raw: string): URL | null {
  let u: URL;
  try { u = new URL(raw.replace(/^webcal:/i, "https:")); } catch { return null; }
  if (u.protocol !== "https:" || !u.hostname.includes(".") || /^[\d.]+$/.test(u.hostname) || u.hostname.includes(":") || u.hostname === "localhost") return null;
  return u;
}

async function syncMoodle(userId: string) {
  const { data: ps } = await admin.from("private_settings").select("*").eq("user_id", userId).maybeSingle();
  const fail = async (error: string) => { await admin.from("private_settings").update({ moodle_last_sync: new Date().toISOString(), moodle_last_result: { ok: false, error } }).eq("user_id", userId); return { ok: false, error }; };
  if (!ps?.moodle_url) return { ok: false, error: "No Moodle link saved yet." };
  const url = safeCalendarUrl(ps.moodle_url);
  if (!url) return await fail("That doesn't look like a Moodle calendar link.");
  let text: string;
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20000), headers: { Accept: "text/calendar" } });
    if (!res.ok) return await fail(`Moodle answered ${res.status}. The link may have expired: export a new one.`);
    text = await res.text();
  } catch (e: any) { return await fail("Couldn't reach Moodle: " + (e?.message ?? e)); }
  if (!text.includes("BEGIN:VCALENDAR")) return await fail("Moodle didn't return a calendar. Check the link.");

  const prefs = await loadPrefs(userId), tz = prefs.tz, today = L.localParts(new Date(), tz).date;
  const events = L.parseICS(text, tz), { items } = await loadData(userId);
  const fallback = items.find((i) => i.id === "s-gen-tasks")?.id ?? items.find((i) => i.kind === "sub" && /^tasks$/i.test(i.title))?.id ?? items.find((i) => i.kind === "sub")?.id ?? null;
  const plan = L.planMoodleSync({ events, items, seen: ps.moodle_seen ?? [], today, fallbackBoxId: fallback });

  const byId = new Map(items.map((i) => [i.id, i]));
  const rows = [
    ...plan.creates.map((c: any) => ({ id: c.id, user_id: userId, data: c.data })),
    ...plan.updates.map((u: any) => { const { id: _id, ...cur } = byId.get(u.id)!; return { id: u.id, user_id: userId, data: { ...cur, ...u.patch } }; }),
  ];
  if (rows.length) { const { error } = await admin.from("items").upsert(rows); if (error) return await fail("Couldn't save tasks: " + error.message); }
  const result = { ok: true, created: plan.creates.length, updated: plan.updates.length, skipped: plan.skipped, unmatched: plan.unmatched, events: events.length, at: new Date().toISOString() };
  await admin.from("private_settings").update({ moodle_last_sync: result.at, moodle_last_result: result, moodle_seen: [...new Set([...(ps.moodle_seen ?? []), ...plan.newSeen])].slice(-3000) }).eq("user_id", userId);
  return result;
}

async function userFromRequest(req: Request) {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data } = await admin.auth.getUser(jwt);
  return data?.user ?? null;
}

async function tick() {
  const ids = new Set<string>();
  const { data: subs } = await admin.from("push_subscriptions").select("user_id");
  for (const s of subs ?? []) ids.add(s.user_id);
  const { data: mo } = await admin.from("private_settings").select("user_id").not("moodle_url", "is", null);
  for (const m of mo ?? []) ids.add(m.user_id);
  const instant = new Date(), summary: Record<string, unknown>[] = [];
  for (const userId of ids) {
    const [prefs, data, logRows, ps] = await Promise.all([
      loadPrefs(userId), loadData(userId),
      admin.from("sent_log").select("key").eq("user_id", userId).gte("at", new Date(Date.now() - 3 * 864e5).toISOString()),
      admin.from("private_settings").select("moodle_url,moodle_last_sync").eq("user_id", userId).maybeSingle(),
    ]);
    const lastSync = ps.data?.moodle_last_sync ? L.localParts(new Date(ps.data.moodle_last_sync), prefs.tz).date : null;
    const actions = L.decideTick({ instant, prefs, sent: new Set((logRows.data ?? []).map((r: any) => r.key)), data, hasMoodle: !!ps.data?.moodle_url, lastSyncDate: lastSync });
    const done: string[] = [];
    for (const a of actions) {
      if (a.type === "mark" || a.type === "moodle") {
        const { data: ins } = await admin.from("sent_log").upsert({ user_id: userId, key: a.key }, { onConflict: "user_id,key", ignoreDuplicates: true }).select();
        if (!ins?.length) { done.push("skip:" + a.key); continue; }
        if (a.type === "moodle") { const r = await syncMoodle(userId); done.push("moodle:" + JSON.stringify(r)); }
      } else if (a.type === "push") { const r = await sendPush(userId, a.payload as Record<string, unknown>); done.push(`push:${a.key}:${r.sent}/${r.sent + r.failed}`); }
    }
    summary.push({ user: userId.slice(0, 8), actions: done });
  }
  await admin.from("sent_log").delete().lt("at", new Date(Date.now() - 14 * 864e5).toISOString());
  return summary;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const url = new URL(req.url), route = url.pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "tick") {
      const secret = Deno.env.get("CRON_SECRET");
      if (!secret || req.headers.get("x-cron-secret") !== secret) return json({ error: "forbidden" }, 403);
      return json({ ok: true, users: await tick() });
    }
    if (route === "feed") {
      const t = url.searchParams.get("t") ?? "";
      if (t.length < 32) return new Response("Not found", { status: 404, headers: cors });
      const { data: ps } = await admin.from("private_settings").select("user_id").eq("feed_token", t).maybeSingle();
      if (!ps) return new Response("Not found", { status: 404, headers: cors });
      const d = await loadData(ps.user_id);
      return new Response(L.buildFeed(d), { headers: { ...cors, "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-cache" } });
    }
    if (route === "sync" || route === "push-test") {
      const user = await userFromRequest(req);
      if (!user) return json({ error: "Sign in again." }, 401);
      if (route === "sync") return json(await syncMoodle(user.id));
      return json(await sendPush(user.id, { title: "Commitment Boxes", body: "Notifications are working. Your daily schedule will arrive here.", tag: "test", url: "./" }));
    }
    return json({ error: "not found" }, 404);
  } catch (e: any) { console.error(e); return json({ error: String(e?.message ?? e) }, 500); }
});
