import test from "node:test";
import assert from "node:assert/strict";
import * as L from "../supabase/functions/cb/lib.js";

const items = [
  { id: "a1", kind: "area", title: "Academic" },
  { id: "gen", kind: "sub", parentId: "a1", title: "Tasks", code: "" },
  { id: "cabe", kind: "sub", parentId: "a1", title: "CABE", code: "BENG0025" },
  { id: "bpd", kind: "sub", parentId: "a1", title: "Plant Design", code: "BENG0022 (with BENG0020)" },
  { id: "t1", kind: "task", parentId: "cabe", title: "Report", due: "2026-12-01", done: false },
  { id: "t2", kind: "task", parentId: "cabe", title: "Old thing", due: "2026-11-20", done: false },
  { id: "t3", kind: "task", parentId: "cabe", title: "Finished", due: "2026-12-01", done: true },
];
const events = [{ id: "e1", title: "Basketball", date: "2026-11-02", start: "21:00", end: "22:00", location: "Hoxton", weekly: true, until: "" }];
const imports = [{ id: "imp", events: [{ title: "Lecture", date: "2026-12-01", start: "09:00", end: "11:00", location: "Room 1" }] }];

test("localParts converts UTC to London winter and summer time", () => {
  assert.deepEqual(L.localParts(new Date("2026-12-01T07:30:00Z")), { date: "2026-12-01", time: "07:30", minutes: 450, weekday: 2 });
  assert.equal(L.localParts(new Date("2026-07-01T06:30:00Z")).time, "07:30");
  assert.equal(L.localParts(new Date("2026-12-01T23:30:00Z"), "Europe/London").date, "2026-12-01");
  assert.equal(L.localParts(new Date("2026-06-01T23:30:00Z"), "Europe/London").date, "2026-06-02");
});

test("eventsOn expands weekly events and imports, sorted by time", () => {
  const got = L.eventsOn("2026-12-01", events.map((e) => ({ ...e, date: "2026-11-24" })), imports);
  assert.deepEqual(got.map((e) => e.title), ["Lecture", "Basketball"]);
  assert.equal(L.eventsOn("2026-12-03", events, imports).length, 0);
  assert.equal(L.eventsOn("2026-11-02", events, imports).length, 1);
  assert.equal(L.eventsOn("2026-10-26", events, imports).length, 0, "not before the start date");
});

test("digest lists events, due and overdue tasks; is null on an empty day", () => {
  const d = L.buildDigest("2026-12-01", { items, events: [], imports });
  assert.match(d.title, /1 event, 1 due, 1 overdue/);
  assert.match(d.body, /09:00 Lecture · Room 1/);
  assert.match(d.body, /Due: Report/);
  assert.match(d.body, /Overdue: Old thing/);
  assert.equal(L.buildDigest("2026-12-05", { items: [], events: [], imports: [] }), null);
});

test("evening heads-up covers tomorrow only", () => {
  const e = L.buildEvening("2026-11-30", { items, events: [], imports });
  assert.match(e.title, /^Tomorrow, /); assert.match(e.body, /Lecture/); assert.match(e.body, /Due: Report/);
  assert.equal(L.buildEvening("2026-12-03", { items, events: [], imports }), null);
});

test("long digests are trimmed with a +N more line", () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ id: "x" + i, kind: "task", title: "T" + i, due: "2026-12-01", done: false }));
  const d = L.buildDigest("2026-12-01", { items: many, events: [], imports: [] });
  assert.equal(d.body.split("\n").length, 5); assert.match(d.body, /\+5 more/);
});

test("decideTick sends the digest once, inside its window, and not before it", () => {
  const base = { prefs: {}, sent: new Set(), data: { items, events: [], imports }, hasMoodle: false, lastSyncDate: null };
  assert.equal(L.decideTick({ ...base, instant: new Date("2026-12-01T07:20:00Z") }).length, 0, "too early");
  const a = L.decideTick({ ...base, instant: new Date("2026-12-01T07:35:00Z") });
  assert.deepEqual(a.map((x) => x.type), ["mark", "push"]);
  assert.equal(L.decideTick({ ...base, sent: new Set(["digest:2026-12-01"]), instant: new Date("2026-12-01T07:40:00Z") }).length, 0, "already sent");
  assert.equal(L.decideTick({ ...base, instant: new Date("2026-12-01T12:00:00Z") }).length, 0, "window closed");
});

test("decideTick sends an event reminder 30 minutes ahead, once", () => {
  const data = { items: [], events: [], imports };
  const args = { prefs: { digestTime: "", eveningTime: "" }, sent: new Set(), data, hasMoodle: false, lastSyncDate: null };
  assert.equal(L.decideTick({ ...args, instant: new Date("2026-12-01T08:00:00Z") }).filter((x) => x.type === "push").length, 0, "60 minutes ahead is too early");
  const a = L.decideTick({ ...args, instant: new Date("2026-12-01T08:35:00Z") }).filter((x) => x.type === "push");
  assert.equal(a.length, 1); assert.match(a[0].payload.title, /Starts at 09:00: Lecture/);
  assert.equal(L.decideTick({ ...args, sent: new Set([a[0].key]), instant: new Date("2026-12-01T08:40:00Z") }).length, 0);
  assert.equal(L.decideTick({ ...args, instant: new Date("2026-12-01T09:05:00Z") }).length, 0, "already started");
});

test("decideTick runs the Moodle sync weekly, or when it has gone stale", () => {
  const args = { prefs: { digestTime: "", eveningTime: "", remindMins: 0 }, sent: new Set(), data: { items: [], events: [], imports: [] }, hasMoodle: true };
  const sunday = new Date("2026-11-29T18:10:00Z"), monday = new Date("2026-11-30T18:10:00Z");
  assert.equal(L.decideTick({ ...args, instant: sunday, lastSyncDate: "2026-11-22" })[0].type, "moodle");
  assert.equal(L.decideTick({ ...args, instant: monday, lastSyncDate: "2026-11-29" }).length, 0, "not the sync day");
  assert.equal(L.decideTick({ ...args, instant: monday, lastSyncDate: "2026-11-20" })[0].type, "moodle", "stale for 10 days");
  assert.equal(L.decideTick({ ...args, instant: new Date("2026-11-29T10:00:00Z"), lastSyncDate: null }).length, 0, "before the sync time");
  assert.equal(L.decideTick({ ...args, hasMoodle: false, instant: sunday }).length, 0);
});

const ICS = [
  "BEGIN:VCALENDAR", "VERSION:2.0",
  "BEGIN:VEVENT", "UID:111@moodle.example", "SUMMARY:Coursework 1 is due", "DESCRIPTION:Submit via the portal.\\nGood luck\\, all", "DTSTART:20261201T235900Z", "CATEGORIES:BENG0025: Computer Aided Bioprocess Engineering",
  "URL:https://moodle.example/mod/assign/view.php?id=9", "END:VEVENT",
  "BEGIN:VEVENT", "UID:112@moodle.example", "SUMMARY:Quiz 2 opens", "DTSTART:20261203T090000Z", "CATEGORIES:BENG0025", "END:VEVENT",
  "BEGIN:VEVENT", "UID:113@moodle.example", "SUMMARY:Design report is due", "DTSTART;TZID=Europe/London:20261210T120000", "CATEGORIES:BENG0020", "END:VEVENT",
  "BEGIN:VEVENT", "UID:114@moodle.example", "SUMMARY:Mystery quiz closes", "DTSTART;VALUE=DATE:20261215", "END:VEVENT",
  "BEGIN:VEVENT", "UID:115@moodle.example", "SUMMARY:Ancient task is due", "DTSTART:20250101T120000Z", "CATEGORIES:BENG0025", "END:VEVENT",
  "BEGIN:VEVENT", "UID:116@moodle.example", "SUMMARY:Very long summary that needs folding", "  across lines is due", "DTSTART:20261202T120000Z", "CATEGORIES:BENG0022", "END:VEVENT",
  "END:VCALENDAR"].join("\r\n");

test("parseICS reads UTC, zoned and all-day dates, unfolds lines and unescapes text", () => {
  const ev = L.parseICS(ICS);
  assert.equal(ev.length, 6);
  assert.deepEqual([ev[0].date, ev[0].time], ["2026-12-01", "23:59"]);
  assert.equal(ev[0].description, "Submit via the portal.\nGood luck, all");
  assert.deepEqual([ev[2].date, ev[2].time], ["2026-12-10", "12:00"]);
  assert.equal(ev[3].allDay, true);
  assert.equal(ev[5].summary, "Very long summary that needs folding across lines is due");
  assert.equal(L.parseICS("BEGIN:VEVENT\nSUMMARY:x\nEND:VEVENT").length, 0);
});

test("a late-evening UTC deadline in summer lands on the next London day", () => {
  const ev = L.parseICS("BEGIN:VEVENT\nUID:1\nSUMMARY:x is due\nDTSTART:20260601T233000Z\nEND:VEVENT");
  assert.deepEqual([ev[0].date, ev[0].time], ["2026-06-02", "00:30"]);
});

test("planMoodleSync matches modules by code, skips 'opens' and old events, falls back for the rest", () => {
  const plan = L.planMoodleSync({ events: L.parseICS(ICS), items, seen: [], today: "2026-11-29", fallbackBoxId: "gen" });
  const by = Object.fromEntries(plan.creates.map((c) => [c.data.moodleUid, c.data]));
  assert.equal(by["111@moodle.example"].parentId, "cabe");
  assert.equal(by["111@moodle.example"].title, "Coursework 1");
  assert.equal(by["111@moodle.example"].due, "2026-12-01");
  assert.match(by["111@moodle.example"].notes, /^Moodle · 23:59\nhttps:\/\/moodle\.example/);
  assert.equal(by["113@moodle.example"].parentId, "bpd", "second code in the box's code field matches");
  assert.equal(by["114@moodle.example"].parentId, "gen"); assert.equal(by["114@moodle.example"].title, "Mystery quiz (closes)");
  assert.equal(by["116@moodle.example"].parentId, "bpd");
  assert.equal(by["112@moodle.example"], undefined, "'opens' is not a deadline");
  assert.equal(by["115@moodle.example"], undefined, "old history is skipped");
  assert.equal(plan.creates.length, 4); assert.equal(plan.unmatched, 1); assert.equal(plan.newSeen.length, 4);
  assert.ok(plan.creates.every((c) => c.id.startsWith("mdl-")));
});

test("planMoodleSync updates moved deadlines, keeps renamed titles, and never recreates deleted tasks", () => {
  const existing = { id: L.moodleTaskId("111@moodle.example"), kind: "task", parentId: "cabe", title: "My renamed report", moodleTitle: "Coursework 1", due: "2026-11-30", done: true, moodleUid: "111@moodle.example" };
  const evs = L.parseICS(ICS).filter((e) => e.uid === "111@moodle.example");
  let plan = L.planMoodleSync({ events: evs, items: [...items, existing], seen: ["111@moodle.example"], today: "2026-11-29", fallbackBoxId: "gen" });
  assert.deepEqual(plan.updates, [{ id: existing.id, patch: { due: "2026-12-01" } }]);
  assert.equal(plan.creates.length, 0);
  plan = L.planMoodleSync({ events: evs, items, seen: ["111@moodle.example"], today: "2026-11-29", fallbackBoxId: "gen" });
  assert.equal(plan.creates.length, 0, "deleted by the user: stays deleted");
  plan = L.planMoodleSync({ events: evs, items: [...items, { ...existing, due: "2026-12-01" }], seen: [], today: "2026-11-29" });
  assert.equal(plan.updates.length + plan.creates.length, 0, "nothing changed, nothing to do");
});

test("planMoodleSync without a fallback box skips unmatched events instead of failing", () => {
  const plan = L.planMoodleSync({ events: L.parseICS(ICS), items: items.filter((i) => i.id !== "gen"), seen: [], today: "2026-11-29" });
  assert.equal(plan.creates.some((c) => c.data.moodleUid === "114@moodle.example"), false);
});

test("buildFeed makes a valid calendar with weekly rules, timetable events and open tasks only", () => {
  const f = L.buildFeed({ items, events, imports, now: new Date("2026-11-29T12:00:00Z") });
  assert.ok(f.startsWith("BEGIN:VCALENDAR\r\n") && f.endsWith("END:VCALENDAR\r\n"));
  assert.match(f, /RRULE:FREQ=WEEKLY\r\n/);
  assert.match(f, /DTSTART;TZID=Europe\/London:20261102T210000/);
  assert.match(f, /SUMMARY:Lecture/); assert.match(f, /SUMMARY:Due: Report/);
  assert.doesNotMatch(f, /Finished/, "done tasks are left out");
  assert.equal((f.match(/BEGIN:VEVENT/g) || []).length, (f.match(/END:VEVENT/g) || []).length);
  assert.ok(f.split("\r\n").every((l) => l.length <= 75));
  assert.match(f, /DTSTART;VALUE=DATE:20261201\r\nDTEND;VALUE=DATE:20261202/);
});

// Same shape as a real Moodle export: tab-folded lines, HTML entities, zero-length deadlines, timed attendance sessions.
const MOODLE = [
  "BEGIN:VCALENDAR", "METHOD:PUBLISH", "PRODID:-//Moodle Pty Ltd//NONSGML Moodle Version 2024100716.02//EN", "VERSION:2.0",
  "BEGIN:VEVENT", "UID:1@moodle.example", "SUMMARY:Feedback survey &amp\\; marks closes", "DESCRIPTION:Please tell us what would work well\\, and why.\\n\\nSee https://moodle.example/course/view.php?id=5\\n", "\tmore text on a tab-folded line",
  "CLASS:PUBLIC", "DTSTART:20261201T235900Z", "DTEND:20261201T235900Z", "CATEGORIES:BENG0024_26-27", "END:VEVENT",
  "BEGIN:VEVENT", "UID:2@moodle.example", "SUMMARY:Attendance", "DESCRIPTION:", "DTSTART:20261130T090000Z", "DTEND:20261130T105000Z", "CATEGORIES:BENG0024_26-27", "END:VEVENT",
  "BEGIN:VEVENT", "UID:3@moodle.example", "SUMMARY:CW1 Submission - Report", "DESCRIPTION:", "DTSTART:20261130T170000Z", "DTEND:20261130T170000Z", "CATEGORIES:BENG0025_26-27", "END:VEVENT",
  "BEGIN:VEVENT", "UID:4@moodle.example", "SUMMARY:Survey opens", "DTSTART:20261128T211500Z", "DTEND:20261128T211500Z", "CATEGORIES:BENG0024_26-27", "END:VEVENT",
  "END:VCALENDAR"].join("\n");

test("real Moodle export: entities decoded, tab folds joined, sessions skipped, codes found with a year suffix", () => {
  const ev = L.parseICS(MOODLE);
  assert.equal(ev.length, 4);
  assert.equal(ev[0].summary, "Feedback survey & marks closes");
  assert.match(ev[0].description, /^Please tell us what would work well, and why\.\n\nSee https:\/\/moodle\.example\/course\/view\.php\?id=5\nmore text on a tab-folded line$/);
  assert.equal(ev[0].durationMin, 0); assert.equal(ev[1].durationMin, 110);
  const bre = { id: "bre", kind: "sub", parentId: "a1", title: "Reaction Engineering", code: "BENG0024" };
  const plan = L.planMoodleSync({ events: ev, items: [...items, bre], seen: [], today: "2026-11-29", fallbackBoxId: "gen" });
  const titles = plan.creates.map((c) => c.data.title).sort();
  assert.deepEqual(titles, ["CW1 Submission - Report", "Feedback survey & marks (closes)"]);
  assert.equal(plan.sessions, 1, "the attendance session is not a task");
  assert.equal(plan.creates.find((c) => c.data.title.startsWith("CW1")).data.parentId, "cabe");
  assert.equal(plan.creates.find((c) => c.data.title.startsWith("Feedback")).data.parentId, "bre");
  assert.equal(plan.creates.find((c) => c.data.title.startsWith("CW1")).data.notes.split("\n")[0], "Moodle · 17:00");
});
