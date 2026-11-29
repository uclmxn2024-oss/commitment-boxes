// Server-side logic for Commitment Boxes. Plain ES module with no Deno or Node APIs,
// so the same file runs in the edge function and in the node tests.

export const DEFAULT_TZ = "Europe/London";
export const DEFAULT_PREFS = { digestTime: "07:30", eveningTime: "20:00", remindMins: 30, moodleDay: 0, moodleTime: "18:00", tz: DEFAULT_TZ };

/* ---------- dates ---------- */
export function toMin(t) { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ""); return m ? +m[1] * 60 + +m[2] : null; }
export function pad(n) { return String(n).padStart(2, "0"); }
export function addDaysStr(ds, n) { const d = new Date(ds + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
export function weekdayOf(ds) { return new Date(ds + "T00:00:00Z").getUTCDay(); }
export function daysBetween(a, b) { return Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / 864e5); }

/** The wall-clock date and time in a time zone for an instant. */
export function localParts(instant, tz = DEFAULT_TZ) {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const p = {}; for (const x of f.formatToParts(instant)) p[x.type] = x.value;
  const date = `${p.year}-${p.month}-${p.day}`, time = `${p.hour}:${p.minute}`;
  return { date, time, minutes: +p.hour * 60 + +p.minute, weekday: weekdayOf(date) };
}

export function longDate(ds) { return new Date(ds + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }); }

/* ---------- what is on a given day ---------- */
export function eventsOn(ds, events, imports) {
  const wd = weekdayOf(ds), out = [];
  for (const e of events || []) {
    if (!e || !e.date) continue;
    if (e.date === ds) out.push(e);
    else if (e.weekly && ds > e.date && weekdayOf(e.date) === wd && (!e.until || ds <= e.until)) out.push(e);
  }
  for (const im of imports || []) for (const e of (im && im.events) || []) if (e && e.date === ds) out.push(e);
  return out.sort((a, b) => (toMin(a.start) ?? -1) - (toMin(b.start) ?? -1));
}

const openDue = (items, pred) => (items || []).filter((i) => i && i.kind === "task" && !i.done && i.due && pred(i.due));

function lines(evs, tasks, max) {
  const out = [];
  for (const e of evs) out.push((toMin(e.start) != null ? e.start : "All day") + " " + e.title + (e.location ? " · " + e.location : ""));
  for (const t of tasks) out.push("Due: " + t.title);
  if (out.length > max) { const extra = out.length - (max - 1); return out.slice(0, max - 1).concat("+" + extra + " more"); }
  return out;
}

/** Morning summary. Returns null when there is nothing to say. */
export function buildDigest(ds, data) {
  const evs = eventsOn(ds, data.events, data.imports);
  const today = openDue(data.items, (d) => d === ds), late = openDue(data.items, (d) => d < ds);
  if (!evs.length && !today.length && !late.length) return null;
  const bits = [];
  if (evs.length) bits.push(evs.length + (evs.length === 1 ? " event" : " events"));
  if (today.length) bits.push(today.length + " due");
  if (late.length) bits.push(late.length + " overdue");
  const body = lines(evs, today, 5);
  if (late.length) body.push("Overdue: " + late.slice(0, 2).map((t) => t.title).join(", ") + (late.length > 2 ? " +" + (late.length - 2) : ""));
  return { title: longDate(ds) + " · " + bits.join(", "), body: body.join("\n"), tag: "digest-" + ds };
}

/** Evening heads-up about tomorrow. Returns null when tomorrow is clear. */
export function buildEvening(ds, data) {
  const tm = addDaysStr(ds, 1), evs = eventsOn(tm, data.events, data.imports), tasks = openDue(data.items, (d) => d === tm);
  if (!evs.length && !tasks.length) return null;
  return { title: "Tomorrow, " + longDate(tm), body: lines(evs, tasks, 5).join("\n"), tag: "evening-" + tm };
}

/** Timed events that start within the next `mins` minutes. */
export function upcomingStarts(now, data, mins) {
  if (!mins) return [];
  return eventsOn(now.date, data.events, data.imports).filter((e) => { const s = toMin(e.start); return s != null && s > now.minutes && s - now.minutes <= mins; });
}

/**
 * Decide what to do right now for one user. Pure: the caller does the sending and records the keys.
 * `sent` is a Set of keys already used.
 */
export function decideTick({ instant, prefs, sent, data, hasMoodle, lastSyncDate }) {
  const p = { ...DEFAULT_PREFS, ...(prefs || {}) }, now = localParts(instant, p.tz), actions = [];
  const within = (t, hours) => { const m = toMin(t); return m != null && now.minutes >= m && now.minutes < m + hours * 60; };
  if (p.digestTime && within(p.digestTime, 3) && !sent.has("digest:" + now.date)) {
    actions.push({ type: "mark", key: "digest:" + now.date });
    const d = buildDigest(now.date, data);
    if (d) actions.push({ type: "push", key: "digest:" + now.date, payload: { ...d, url: "./#today" } });
  }
  if (p.eveningTime && within(p.eveningTime, 3) && !sent.has("evening:" + now.date)) {
    actions.push({ type: "mark", key: "evening:" + now.date });
    const d = buildEvening(now.date, data);
    if (d) actions.push({ type: "push", key: "evening:" + now.date, payload: { ...d, url: "./#today" } });
  }
  for (const e of upcomingStarts(now, data, +p.remindMins)) {
    const key = `evt:${now.date}:${e.start}:${e.title}`.slice(0, 160);
    if (sent.has(key)) continue;
    actions.push({ type: "mark", key });
    actions.push({ type: "push", key, payload: { title: "Starts at " + e.start + ": " + e.title, body: [e.location, e.end ? "Until " + e.end : ""].filter(Boolean).join(" · ") || "Coming up", tag: key, url: "./#today" } });
  }
  if (hasMoodle && now.minutes >= (toMin(p.moodleTime) ?? 1080) && !sent.has("moodle:" + now.date)) {
    const stale = lastSyncDate ? daysBetween(lastSyncDate, now.date) >= 7 : true;
    if (now.weekday === +p.moodleDay || stale) actions.push({ type: "moodle", key: "moodle:" + now.date });
  }
  return actions;
}

/* ---------- reading calendar (.ics) files ---------- */
const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
function unescapeText(s) {
  return String(s || "").replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m]).trim();
}

export function parseICS(text, tz = DEFAULT_TZ) {
  const raw = String(text).replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n"), evs = [];
  let cur = null;
  for (const line of raw) {
    if (line === "BEGIN:VEVENT") cur = {};
    else if (line === "END:VEVENT") { if (cur) evs.push(cur); cur = null; }
    else if (cur) {
      const i = line.indexOf(":"); if (i < 1) continue;
      const head = line.slice(0, i).split(";"), name = head[0].toUpperCase();
      cur[name] = { v: line.slice(i + 1), params: head.slice(1).join(";") };
    }
  }
  const stamp = (prop) => {
    if (!prop) return null;
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(prop.v.trim()); if (!m) return null;
    let date = `${m[1]}-${m[2]}-${m[3]}`, time = "", allDay = true, utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    if (m[4]) {
      allDay = false;
      if (m[7]) { const lp = localParts(new Date(utc), tz); date = lp.date; time = lp.time; } else time = `${m[4]}:${m[5]}`;
    }
    return { date, time, allDay, utc };
  };
  const out = [];
  for (const v of evs) {
    const st = stamp(v.DTSTART); if (!st) continue;
    const en = stamp(v.DTEND), durationMin = en ? Math.round((en.utc - st.utc) / 60000) : 0;
    out.push({ uid: v.UID ? v.UID.v.trim() : "", summary: unescapeText(v.SUMMARY && v.SUMMARY.v), description: unescapeText(v.DESCRIPTION && v.DESCRIPTION.v), categories: unescapeText(v.CATEGORIES && v.CATEGORIES.v), url: v.URL ? v.URL.v.trim() : "", date: st.date, time: st.time, allDay: st.allDay, durationMin });
  }
  return out;
}

/* ---------- Moodle deadlines to tasks ---------- */
export function codesOf(code) { return (String(code || "").toUpperCase().match(/[A-Z]{3,5}\d{3,5}/g) || []); }

export function cleanTitle(summary) {
  const s = String(summary || "").trim();
  if (/\s+is due$/i.test(s)) return s.replace(/\s+is due$/i, "");
  if (/\s+closes$/i.test(s)) return s.replace(/\s+closes$/i, "") + " (closes)";
  return s;
}

export function moodleTaskId(uid) { return "mdl-" + String(uid).replace(/[^a-z0-9]/gi, "").slice(0, 60); }

/**
 * Work out what to change. Never deletes anything.
 *   items: all item docs as {id, ...data}; seen: uids already turned into tasks once.
 */
export function planMoodleSync({ events, items, seen, today, fallbackBoxId }) {
  const subs = items.filter((i) => i.kind === "sub"), byId = new Map(items.map((i) => [i.id, i]));
  const codeToBox = new Map();
  for (const s of subs) for (const c of codesOf(s.code)) if (!codeToBox.has(c)) codeToBox.set(c, s.id);
  const seenSet = new Set(seen || []), creates = [], updates = [], newSeen = [];
  let skipped = 0, unmatched = 0, sessions = 0;
  for (const e of events) {
    if (!e.uid || !e.date) { skipped++; continue; }
    if (/\bopens?\b/i.test(e.summary) && !/due|closes/i.test(e.summary)) { skipped++; continue; }
    if (e.durationMin > 0) { skipped++; sessions++; continue; }   // a timed session such as an attendance register, not a deadline
    const id = moodleTaskId(e.uid), title = cleanTitle(e.summary) || "Moodle deadline", existing = byId.get(id);
    if (existing) {
      const patch = {};
      if (existing.due !== e.date) patch.due = e.date;
      if (existing.moodleTitle !== title) { patch.moodleTitle = title; if (existing.title === existing.moodleTitle) patch.title = title; }
      if (Object.keys(patch).length) updates.push({ id, patch });
      continue;
    }
    if (seenSet.has(e.uid)) { skipped++; continue; }                 // you deleted it: leave it deleted
    if (daysBetween(e.date, today) > 7) { skipped++; continue; }     // old history, not worth adding
    const hay = (e.summary + " " + e.categories + " " + e.description + " " + e.url).toUpperCase();
    let parent = null;
    for (const [c, box] of codeToBox) if (hay.includes(c)) { parent = box; break; }
    if (!parent) { parent = fallbackBoxId || null; unmatched++; }
    if (!parent) { skipped++; continue; }
    const notes = ["Moodle" + (e.time ? " · " + e.time : ""), e.url].filter(Boolean).join("\n");
    creates.push({ id, data: { kind: "task", parentId: parent, title, due: e.date, notes, steps: [], done: false, order: Date.now() + creates.length, source: "moodle", moodleUid: e.uid, moodleTitle: title } });
    newSeen.push(e.uid);
  }
  return { creates, updates, newSeen, skipped, unmatched, sessions };
}

/* ---------- calendar feed for the iPhone Calendar app ---------- */
const esc = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
function fold(l) { const out = []; let s = l; while (s.length > 74) { out.push(s.slice(0, 74)); s = " " + s.slice(74); } out.push(s); return out.join("\r\n"); }
const dt = (ds, t) => ds.replace(/-/g, "") + "T" + t.replace(":", "") + "00";

const LONDON_TZ = ["BEGIN:VTIMEZONE", "TZID:Europe/London", "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0100", "TZNAME:BST", "DTSTART:19700329T010000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT", "BEGIN:STANDARD", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0000", "TZNAME:GMT", "DTSTART:19701025T020000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD", "END:VTIMEZONE"];

export function buildFeed({ items, events, imports, now = new Date() }) {
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Commitment Boxes//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Commitment Boxes", "X-WR-TIMEZONE:Europe/London", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H", ...LONDON_TZ];
  const stamp = now.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const add = (uid, o) => {
    L.push("BEGIN:VEVENT", "UID:" + uid + "@commitment-boxes", "DTSTAMP:" + stamp);
    if (o.allDay) { L.push("DTSTART;VALUE=DATE:" + o.date.replace(/-/g, ""), "DTEND;VALUE=DATE:" + addDaysStr(o.date, 1).replace(/-/g, "")); }
    else {
      const sm = toMin(o.start); let em = toMin(o.end); if (em == null || em <= sm) em = Math.min(sm + 60, 1439);
      L.push("DTSTART;TZID=Europe/London:" + dt(o.date, o.start), "DTEND;TZID=Europe/London:" + dt(o.date, pad(Math.floor(em / 60)) + ":" + pad(em % 60)));
    }
    if (o.rrule) L.push(o.rrule);
    L.push("SUMMARY:" + esc(o.title)); if (o.location) L.push("LOCATION:" + esc(o.location)); if (o.notes) L.push("DESCRIPTION:" + esc(o.notes));
    L.push("END:VEVENT");
  };
  for (const e of events || []) {
    if (!e.date) continue;
    const timed = toMin(e.start) != null;
    const rrule = e.weekly ? "RRULE:FREQ=WEEKLY" + (e.until ? ";UNTIL=" + e.until.replace(/-/g, "") + (timed ? "T235959" : "") : "") : "";
    add("ev-" + e.id, { allDay: !timed, date: e.date, start: e.start, end: e.end, title: e.title, location: e.location, notes: e.notes, rrule });
  }
  for (const im of imports || []) (im.events || []).forEach((e, i) => {
    if (!e || !e.date) return;
    add(`im-${im.id}-${i}`, { allDay: toMin(e.start) == null, date: e.date, start: e.start, end: e.end, title: e.title, location: e.location });
  });
  const byId = new Map((items || []).map((i) => [i.id, i]));
  for (const t of items || []) {
    if (t.kind !== "task" || t.done || !t.due) continue;
    const sub = byId.get(t.parentId);
    add("task-" + t.id, { allDay: true, date: t.due, title: "Due: " + t.title, notes: sub ? sub.title : "" });
  }
  L.push("END:VCALENDAR");
  return L.map(fold).join("\r\n") + "\r\n";
}
