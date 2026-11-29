import { createStore } from "./store.js";
import * as G from "./grades-math.js";

const cfg = window.CB_CONFIG || {};
const store = createStore(cfg);
const $ = (id) => document.getElementById(id);
const ACCENTS = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)"];
const KIND = { uni: { label: "Uni", color: "var(--c3)" }, society: { label: "Society", color: "var(--c1)" }, personal: { label: "Personal", color: "var(--c2)" }, other: { label: "Other", color: "var(--c4)" } };

let items = [], events = [], imports = [], importsByDate = {}, gradeDocs = [];
let ready = false, started = false, hideDone = false, folded = {}, prefs = {}, tab = "today";
try { folded = JSON.parse(localStorage.getItem("cb-folded") || "{}") || {}; hideDone = localStorage.getItem("cb-hide") === "1"; tab = localStorage.getItem("cb-tab") || "today"; } catch (e) { /* storage blocked */ }
$("hide-done").checked = hideDone;

/* ---------- helpers ---------- */
function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
const str = (v) => (typeof v === "string" ? v : "");
const byOrder = (a, b) => a.order - b.order || (a.id < b.id ? -1 : 1);
const kids = (id, kind) => items.filter((i) => i.parentId === id && (!kind || i.kind === kind)).sort(byOrder);
const find = (id) => items.find((i) => i.id === id);
const setStatus = (m) => { const s = $("status"); s.textContent = m || ""; s.hidden = !m; };
const fail = (e) => setStatus(e && e.message ? "That change didn't save: " + e.message : "That change didn't save. Check your connection and try again.");
function persist() { try { localStorage.setItem("cb-folded", JSON.stringify(folded)); localStorage.setItem("cb-hide", hideDone ? "1" : "0"); } catch (e) { /* ignore */ } }
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const todayStr = () => ymd(new Date());
const hm = (d) => pad(d.getHours()) + ":" + pad(d.getMinutes());
function addDays(ds, n) { const d = new Date(ds + "T00:00:00"); d.setDate(d.getDate() + n); return ymd(d); }
function daysUntil(due) { return Math.round((new Date(due + "T00:00:00") - new Date(todayStr() + "T00:00:00")) / 86400000); }
const fmtDate = (due) => new Date(due + "T00:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const longDate = (ds) => new Date(ds + "T00:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
const toMin = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ""); return m ? +m[1] * 60 + +m[2] : null; };
const kindOf = (k) => KIND[k] || KIND.other;
function dueText(due) {
  const n = daysUntil(due), rel = n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : n < 0 ? -n + " days ago" : "in " + n + " days";
  return { text: (n < 0 ? "Overdue · " : "Due ") + fmtDate(due) + " · " + rel, cls: n < 0 ? "late" : n <= 3 ? "soon-due" : "" };
}
function linkify(text, node) {
  const re = /(https?:\/\/[^\s]+)/g; let last = 0, m;
  while ((m = re.exec(text))) {
    node.appendChild(document.createTextNode(text.slice(last, m.index)));
    const a = el("a", null, m[1].length > 60 ? m[1].slice(0, 57) + "…" : m[1]); a.href = m[1]; a.target = "_blank"; a.rel = "noopener"; node.appendChild(a);
    last = m.index + m[1].length;
  }
  node.appendChild(document.createTextNode(text.slice(last)));
  return node;
}
function toast(msg) { const b = $("banner"); b.textContent = msg; b.hidden = !msg; if (msg) setTimeout(() => { if (b.textContent === msg) b.hidden = true; }, 6000); }

/* ---------- tasks and boxes ---------- */
function taskEl(t, pre) {
  const li = el("li", "task" + (t.done ? " done" : ""));
  const row = el("div", "t-row");
  const cb = document.createElement("input"); cb.type = "checkbox"; cb.id = (pre || "cb-") + t.id; cb.checked = t.done;
  cb.addEventListener("change", () => store.doc("items/" + t.id).update({ done: cb.checked }).catch(fail));
  const lab = el("label", "t-title", t.title); lab.htmlFor = cb.id;
  if (t.source === "moodle") lab.appendChild(el("span", "src-tag", "Moodle"));
  const edit = el("button", "icon-btn", "Edit"); edit.type = "button"; edit.setAttribute("aria-label", "Edit task " + t.title);
  edit.addEventListener("click", () => openEditor("task", t));
  row.append(cb, lab, edit); li.appendChild(row);
  if (t.due) { const d = dueText(t.due); li.appendChild(el("div", "due " + (t.done ? "" : d.cls), t.done ? "Done · was due " + fmtDate(t.due) : d.text)); }
  if (t.notes) li.appendChild(linkify(t.notes, el("p", "t-notes")));
  if (t.steps.length) {
    const ul = el("ul", "steps");
    t.steps.forEach((s, i) => {
      const sli = el("li", s.done ? "s-done" : ""), l = el("label"), c = document.createElement("input"); c.type = "checkbox"; c.checked = s.done;
      c.addEventListener("change", () => store.doc("items/" + t.id).update({ steps: t.steps.map((x, j) => ({ text: x.text, done: j === i ? c.checked : x.done })) }).catch(fail));
      l.append(c, el("span", null, s.text)); sli.appendChild(l); ul.appendChild(sli);
    });
    li.appendChild(ul);
  }
  return li;
}

function boxEl(s) {
  const box = el("article", "box"), head = el("div", "box-head"), tt = el("div", "box-title");
  tt.appendChild(el("h3", null, s.title));
  const edit = el("button", "icon-btn", "Edit"); edit.type = "button"; edit.setAttribute("aria-label", "Edit " + s.title);
  edit.addEventListener("click", () => openEditor("sub", s));
  tt.appendChild(edit); head.appendChild(tt);
  const tags = el("div", "tags");
  if (s.role) tags.appendChild(el("span", "tag", s.role));
  if (s.code) tags.appendChild(el("span", "tag code", s.code)); else if (s.wantsCode) tags.appendChild(el("span", "tag code missing", "add module code"));
  if (tags.childNodes.length) head.appendChild(tags);
  if (s.notes) head.appendChild(linkify(s.notes, el("p", "box-notes")));
  box.appendChild(head);
  const ts = kids(s.id, "task").filter((t) => !(hideDone && t.done));
  ts.sort((a, b) => (a.done - b.done) || ((a.due || "9999") < (b.due || "9999") ? -1 : (a.due || "9999") > (b.due || "9999") ? 1 : byOrder(a, b)));
  if (ts.length) { const ul = el("ul", "tasks"); ts.forEach((t) => ul.appendChild(taskEl(t))); box.appendChild(ul); }
  else box.appendChild(el("p", "no-tasks", kids(s.id, "task").length ? "All tasks finished." : "No current tasks."));
  const foot = el("div", "box-foot"), add = el("button", "add-task", "+ Add a task"); add.type = "button";
  add.addEventListener("click", () => openEditor("task", null, s.id));
  foot.appendChild(add); box.appendChild(foot);
  return box;
}

function render() {
  const areas = items.filter((i) => i.kind === "area").sort(byOrder), root = $("areas");
  root.innerHTML = "";
  areas.forEach((a, idx) => {
    const sec = el("section", "area"); sec.style.setProperty("--accent", ACCENTS[idx % ACCENTS.length]);
    const subs = kids(a.id, "sub"); let openCount = 0; subs.forEach((s) => { openCount += kids(s.id, "task").filter((t) => !t.done).length; });
    const head = el("div", "area-head"), fold = el("button", "fold", folded[a.id] ? "+" : "−"); fold.type = "button";
    fold.setAttribute("aria-expanded", String(!folded[a.id])); fold.setAttribute("aria-label", (folded[a.id] ? "Open " : "Close ") + a.title);
    fold.addEventListener("click", () => { if (folded[a.id]) delete folded[a.id]; else folded[a.id] = 1; persist(); render(); });
    head.append(fold, el("h2", null, a.title), el("span", "count", subs.length + " boxes · " + openCount + " open"));
    const e = el("button", null, "Edit"); e.type = "button"; e.addEventListener("click", () => openEditor("area", a)); head.appendChild(e);
    sec.appendChild(head);
    if (!folded[a.id]) {
      const body = el("div", "area-body"); subs.forEach((s) => body.appendChild(boxEl(s)));
      const add = el("button", "add-box", "+ New box in " + a.title); add.type = "button"; add.addEventListener("click", () => openEditor("sub", null, a.id)); body.appendChild(add);
      sec.appendChild(body);
    }
    root.appendChild(sec);
  });
  if (ready && !areas.length) root.appendChild(el("p", "status", 'No boxes yet. Use "+ New big box" to make your first one.'));

  const tasks = items.filter((i) => i.kind === "task"), open = tasks.filter((t) => !t.done);
  $("st-open").textContent = open.length; $("st-done").textContent = tasks.length - open.length;
  $("st-late").textContent = open.filter((t) => t.due && daysUntil(t.due) < 0).length;
  $("st-week").textContent = open.filter((t) => t.due && daysUntil(t.due) >= 0 && daysUntil(t.due) <= 7).length;
  const soon = open.filter((t) => t.due).sort((a, b) => (a.due < b.due ? -1 : 1)).slice(0, 6), sl = $("soon-list"); sl.innerHTML = "";
  soon.forEach((t) => {
    const li = el("li"), d = dueText(t.due), dd = el("span", "mono due " + d.cls, fmtDate(t.due)); dd.style.paddingLeft = "0";
    li.append(dd, el("span", null, t.title));
    const s = find(t.parentId), a = s && find(s.parentId);
    li.appendChild(el("small", null, (a ? a.title + " › " : "") + (s ? s.title : "") + " · " + d.text.replace(/^(Due|Overdue) · [^·]+· /, "")));
    sl.appendChild(li);
  });
  $("soon-empty").hidden = soon.length > 0;
  renderToday(); renderTimeline(); renderDay(); refreshGrades();
}

/* ---------- editors ---------- */
let edState = null, armed = false;
const dlg = $("editor");
function openEditor(kind, item, parentId) {
  edState = { kind, item, parentId: parentId || (item && item.parentId) || "" };
  $("ed-title").textContent = (item ? "Edit " : "New ") + { area: "big box", sub: "box", task: "task" }[kind];
  document.querySelectorAll("#ed-form [data-k]").forEach((f) => { f.hidden = f.getAttribute("data-k").split(" ").indexOf(kind) < 0; });
  $("ed-name").value = item ? item.title : ""; $("ed-role").value = item ? item.role : ""; $("ed-code").value = item ? item.code : "";
  $("ed-due").value = item ? item.due : ""; $("ed-notes").value = item ? item.notes : ""; $("ed-steps").value = item ? item.steps.map((s) => s.text).join("\n") : "";
  $("ed-error").textContent = ""; const del = $("ed-delete"); del.hidden = !item; armed = false; del.textContent = "Delete";
  try { dlg.showModal(); } catch (e) { dlg.setAttribute("open", ""); }
  $("ed-name").focus();
}
function closeEditor() { try { dlg.close(); } catch (e) { dlg.removeAttribute("open"); } edState = null; }
$("ed-cancel").addEventListener("click", closeEditor);
function descendants(id) { let out = []; kids(id).forEach((k) => { out.push(k); out = out.concat(descendants(k.id)); }); return out; }
$("ed-delete").addEventListener("click", () => {
  if (!edState || !edState.item) return;
  const inside = descendants(edState.item.id), b = $("ed-delete");
  if (!armed) { armed = true; b.textContent = inside.length ? "Delete it and " + inside.length + " things inside?" : "Click again to delete"; return; }
  const all = inside.concat([edState.item]); closeEditor();
  all.reduce((p, it) => p.then(() => store.doc("items/" + it.id).delete()), Promise.resolve()).catch(fail);
});
$("ed-form").addEventListener("submit", (e) => {
  e.preventDefault(); if (!edState) return;
  const title = $("ed-name").value.trim(); if (!title) { $("ed-error").textContent = "Give it a title."; return; }
  const k = edState.kind, it = edState.item, data = { title };
  if (k === "sub") { data.role = $("ed-role").value.trim(); data.code = $("ed-code").value.trim(); data.notes = $("ed-notes").value.trim(); }
  if (k === "task") {
    data.due = $("ed-due").value; data.notes = $("ed-notes").value.trim();
    const old = it ? it.steps : [];
    data.steps = $("ed-steps").value.split("\n").map((x) => x.trim()).filter(Boolean).map((txt) => { const prev = old.find((o) => o.text === txt); return { text: txt, done: !!(prev && prev.done) }; });
  }
  const save = $("ed-save"); save.disabled = true;
  const p = it ? store.doc("items/" + it.id).update(data) : store.collection("items").add({ kind: k, parentId: edState.parentId, order: Date.now(), done: false, ...data });
  p.then(() => closeEditor(), (err) => { $("ed-error").textContent = err.message || "That didn't save. Try again."; }).then(() => { save.disabled = false; });
});
$("add-area").addEventListener("click", () => openEditor("area", null, ""));
$("hide-done").addEventListener("change", () => { hideDone = $("hide-done").checked; persist(); render(); });
$("today").textContent = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/* ---------- schedule helpers ---------- */
let selDate = todayStr();
const tasksDue = (ds) => items.filter((i) => i.kind === "task" && i.due === ds);
function colorOfTask(t) {
  const s = find(t.parentId), a = s && find(s.parentId), areas = items.filter((i) => i.kind === "area").sort(byOrder);
  return ACCENTS[Math.max(0, a ? areas.indexOf(a) : 0) % ACCENTS.length];
}
function eventsOn(ds) {
  const wd = new Date(ds + "T00:00:00").getDay(), out = [];
  events.forEach((e) => {
    if (!e.date) return;
    if (e.date === ds) out.push(e);
    else if (e.weekly && ds > e.date && new Date(e.date + "T00:00:00").getDay() === wd && (!e.until || ds <= e.until)) out.push(e);
  });
  (importsByDate[ds] || []).forEach((e) => out.push(e));
  return out.sort((a, b) => (toMin(a.start) ?? -1) - (toMin(b.start) ?? -1));
}

/* ---------- Today tab ---------- */
function itemRow(e) {
  const li = el("li", "item-row"), t = el("span", "t", e.start || "All day"); t.style.setProperty("--kc", kindOf(e.kind).color);
  li.append(t, el("span", null, e.title));
  const meta = [kindOf(e.kind).label]; if (e.location) meta.push(e.location); if (e.end) meta.push("until " + e.end);
  li.appendChild(el("small", null, meta.join(" · "))); return li;
}
function renderToday() {
  const today = todayStr(), tm = addDays(today, 1), open = items.filter((i) => i.kind === "task" && !i.done && i.due);
  $("today-sub").textContent = longDate(today);
  const late = open.filter((t) => t.due < today).sort((a, b) => (a.due < b.due ? -1 : 1)), lb = $("today-late");
  lb.hidden = !late.length; lb.innerHTML = "";
  if (late.length) { lb.appendChild(el("b", null, late.length + (late.length === 1 ? " task is overdue" : " tasks are overdue"))); const ul = el("ul", "tasks"); ul.style.padding = "0"; late.slice(0, 5).forEach((t) => ul.appendChild(taskEl(t, "late-"))); lb.appendChild(ul); if (late.length > 5) lb.appendChild(el("span", "status", "+" + (late.length - 5) + " more in Boxes")); }
  const evs = eventsOn(today), el1 = $("today-events"); el1.innerHTML = ""; evs.forEach((e) => el1.appendChild(itemRow(e))); $("today-events-empty").hidden = evs.length > 0;
  const due = open.filter((t) => t.due === today), tl = $("today-tasks"); tl.innerHTML = ""; due.forEach((t) => tl.appendChild(taskEl(t, "today-"))); $("today-tasks-empty").hidden = due.length > 0;
  const tEv = eventsOn(tm), tTasks = open.filter((t) => t.due === tm), tu = $("tomorrow"); tu.innerHTML = "";
  tEv.forEach((e) => tu.appendChild(itemRow(e)));
  tTasks.forEach((t) => { const li = el("li", "item-row"); li.append(el("span", "t", "Due"), el("span", null, t.title)); tu.appendChild(li); });
  $("tomorrow-empty").hidden = tEv.length + tTasks.length > 0;
}

/* ---------- Timeline ---------- */
const TL_BACK = 14, TL_DAYS = 200, PX = 0.8;
let schedScrolledFor = null;
function renderTimeline() {
  const track = $("tl-days"), today = todayStr(), start = addDays(today, -TL_BACK); track.innerHTML = "";
  for (let i = 0; i < TL_DAYS; i++) {
    const ds = addDays(start, i), d = new Date(ds + "T00:00:00"), due = tasksDue(ds), evs = eventsOn(ds);
    const b = el("button", "day"); b.type = "button"; b.setAttribute("data-date", ds);
    if (ds < today) b.classList.add("past"); if (ds === today) b.classList.add("today"); if (ds === selDate) b.classList.add("sel");
    if (d.getDay() === 0 || d.getDay() === 6) b.classList.add("wkend"); if (d.getDay() === 1) b.classList.add("wk"); if (due.length) b.classList.add("has-due");
    const top = el("span", "tl-top");
    if (d.getDate() === 1 || ds === start) top.appendChild(el("span", "tl-month", d.toLocaleDateString("en-GB", { month: "short" })));
    if (due.length) {
      const open = due.filter((t) => !t.done).length, r = el("span", "reward" + (!open ? " claimed" : ds < today ? " late" : ""), open ? String(open) : "✓");
      r.style.setProperty("--rc", colorOfTask(due[0])); top.appendChild(r);
    }
    b.appendChild(top); b.appendChild(el("span", "dot"));
    const bot = el("span", "tl-bot");
    bot.append(el("span", "tl-wd", d.toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 2)), el("span", "tl-dn", String(d.getDate())));
    if (evs.length) { const pips = el("span", "pips"); evs.slice(0, 4).forEach((e) => { const p = el("i"); p.style.background = kindOf(e.kind).color; pips.appendChild(p); }); bot.appendChild(pips); }
    b.appendChild(bot);
    b.setAttribute("aria-label", longDate(ds) + (due.length ? ", " + due.length + " due" : "") + (evs.length ? ", " + evs.length + " events" : ""));
    b.setAttribute("aria-pressed", String(ds === selDate));
    b.title = due.map((t) => (t.done ? "✓ " : "• ") + t.title).concat(evs.map((e) => (e.start ? e.start + " " : "") + e.title)).join("\n");
    b.addEventListener("click", () => selectDay(ds, false));
    track.appendChild(b);
  }
}
function scrollTimelineTo(ds) { const b = document.querySelector('#tl-days .day[data-date="' + ds + '"]'), sc = $("tl-scroll"); if (b && sc.clientWidth) sc.scrollLeft = b.offsetLeft - sc.clientWidth / 2 + 23; }
function selectDay(ds, scroll) {
  selDate = ds;
  document.querySelectorAll("#tl-days .day").forEach((b) => { const on = b.getAttribute("data-date") === ds; b.classList.toggle("sel", on); b.setAttribute("aria-pressed", String(on)); });
  if (scroll) scrollTimelineTo(ds);
  renderDay();
}
function renderDay() {
  const ds = selDate, today = todayStr(), n = daysUntil(ds);
  $("day-h").textContent = longDate(ds);
  $("day-eyebrow").textContent = n === 0 ? "Today" : n === 1 ? "Tomorrow" : n === -1 ? "Yesterday" : n > 0 ? "In " + n + " days" : -n + " days ago";
  const evs = eventsOn(ds), grid = $("grid24"), layer = $("evlayer");
  grid.querySelectorAll(".hour, .now").forEach((x) => x.remove());
  for (let h = 0; h < 24; h++) { const row = el("div", "hour" + (h < 7 || h >= 22 ? " night" : "")); row.style.top = h * 60 * PX + "px"; row.appendChild(el("span", null, pad(h) + ":00")); grid.insertBefore(row, layer); }
  layer.innerHTML = ""; const allday = $("allday"); allday.innerHTML = ""; const timed = [];
  evs.forEach((e) => {
    const s = toMin(e.start);
    if (s == null) { const a = el("span", null, e.title); a.style.borderLeft = "4px solid " + kindOf(e.kind).color; allday.appendChild(a); return; }
    let f = toMin(e.end); if (f == null || f <= s) f = s + 60; timed.push({ e, s, f: Math.min(f, 1440) });
  });
  let cols = [], cluster = [], maxEnd = -1;
  const flush = () => { const nc = cols.length; cluster.forEach((x) => { x.n = nc; }); cluster = []; cols = []; };
  timed.forEach((x) => {
    if (x.s >= maxEnd) { flush(); maxEnd = -1; }
    let c = -1; for (let k = 0; k < cols.length; k++) if (cols[k] <= x.s) { c = k; break; }
    if (c < 0) { c = cols.length; cols.push(x.f); } else cols[c] = x.f;
    x.c = c; cluster.push(x); maxEnd = Math.max(maxEnd, x.f);
  });
  flush();
  timed.forEach((x) => {
    const e = x.e, editable = !!e.id, box = el(editable ? "button" : "div", "ev");
    if (editable) { box.type = "button"; box.addEventListener("click", () => openEvent(e)); }
    box.style.setProperty("--kc", kindOf(e.kind).color); box.style.top = x.s * PX + "px"; box.style.height = Math.max(18, (x.f - x.s) * PX - 2) + "px";
    box.style.left = (x.c / x.n) * 100 + "%"; box.style.width = "calc(" + 100 / x.n + "% - 4px)";
    box.append(el("b", null, e.title), el("small", null, e.start + (e.end ? "–" + e.end : "") + (e.location ? " · " + e.location : "")));
    box.title = e.title + "\n" + e.start + (e.end ? "–" + e.end : "") + (e.location ? "\n" + e.location : "") + (e.importName ? "\nFrom " + e.importName : "");
    layer.appendChild(box);
  });
  if (ds === today) { const now = new Date(), nl = el("div", "now"); nl.style.top = (now.getHours() * 60 + now.getMinutes()) * PX + "px"; grid.appendChild(nl); }
  const sched = $("sched");
  if (schedScrolledFor !== ds && sched.clientHeight) {
    schedScrolledFor = ds; const first = timed.length ? timed[0].s : 8 * 60, target = ds === today ? Math.min(first, new Date().getHours() * 60) : first;
    sched.scrollTop = Math.max(0, (target - 60) * PX);
  }
  const tl = $("day-tasks"); tl.innerHTML = ""; const due = tasksDue(ds); due.forEach((t) => tl.appendChild(taskEl(t, "day-"))); $("day-tasks-empty").hidden = due.length > 0;
  const list = $("day-events"); list.innerHTML = "";
  evs.forEach((e) => {
    const li = el("li", "ev-row"), t = el("span", "t", e.start ? e.start : "All day"); t.style.borderLeft = "3px solid " + kindOf(e.kind).color; t.style.paddingLeft = "6px"; li.appendChild(t);
    if (e.id) { const b = el("button", null, e.title); b.type = "button"; b.addEventListener("click", () => openEvent(e)); li.appendChild(b); } else li.appendChild(el("span", null, e.title));
    const meta = [kindOf(e.kind).label]; if (e.location) meta.push(e.location); if (e.weekly) meta.push("weekly"); if (e.importName) meta.push("from " + e.importName);
    li.appendChild(el("small", null, meta.join(" · "))); list.appendChild(li);
  });
  $("day-events-empty").hidden = evs.length > 0;
  const il = $("imp-list"); il.innerHTML = ""; const batches = {};
  imports.forEach((im) => { const b = batches[im.batch] || (batches[im.batch] = { name: im.name, count: 0, ids: [] }); b.count += im.events.length; b.ids.push(im.id); });
  Object.keys(batches).forEach((k) => {
    const b = batches[k], row = el("div", "imp-row"); row.appendChild(el("span", null, b.name + " · " + b.count + " events"));
    const del = el("button", "icon-btn", "Remove"); del.type = "button"; let arm = false;
    del.addEventListener("click", () => { if (!arm) { arm = true; del.textContent = "Click again to remove"; return; } b.ids.reduce((p, id) => p.then(() => store.doc("imports/" + id).delete()), Promise.resolve()).catch(fail); });
    row.appendChild(del); il.appendChild(row);
  });
}
$("tl-today").addEventListener("click", () => selectDay(todayStr(), true));
$("day-today").addEventListener("click", () => selectDay(todayStr(), true));
$("day-prev").addEventListener("click", () => selectDay(addDays(selDate, -1), true));
$("day-next").addEventListener("click", () => selectDay(addDays(selDate, 1), true));
setInterval(() => { if (selDate === todayStr()) renderDay(); renderToday(); }, 60000);

/* ---------- event editor ---------- */
const evDlg = $("ev-editor"); let evState = null, evArmed = false;
function openEvent(e) {
  evState = e || null; $("ev-h").textContent = e ? "Edit event" : "New event";
  $("ev-title").value = e ? e.title : ""; $("ev-kind").value = e ? (KIND[e.kind] ? e.kind : "other") : "society"; $("ev-date").value = e ? e.date : selDate;
  $("ev-start").value = e ? e.start : ""; $("ev-end").value = e ? e.end : ""; $("ev-loc").value = e ? e.location : ""; $("ev-weekly").checked = e ? e.weekly : false;
  $("ev-until").value = e ? e.until : ""; $("ev-until-f").hidden = !$("ev-weekly").checked; $("ev-notes").value = e ? e.notes : ""; $("ev-error").textContent = "";
  const del = $("ev-delete"); del.hidden = !e; evArmed = false; del.textContent = e && e.weekly ? "Delete every week" : "Delete";
  try { evDlg.showModal(); } catch (x) { evDlg.setAttribute("open", ""); }
  $("ev-title").focus();
}
function closeEvent() { try { evDlg.close(); } catch (x) { evDlg.removeAttribute("open"); } evState = null; }
$("ev-add").addEventListener("click", () => openEvent(null));
$("ev-cancel").addEventListener("click", closeEvent);
$("ev-weekly").addEventListener("change", () => { $("ev-until-f").hidden = !$("ev-weekly").checked; });
$("ev-delete").addEventListener("click", () => {
  if (!evState) return; if (!evArmed) { evArmed = true; $("ev-delete").textContent = "Click again to delete"; return; }
  const id = evState.id; closeEvent(); store.doc("events/" + id).delete().catch(fail);
});
$("ev-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const title = $("ev-title").value.trim(), date = $("ev-date").value, start = $("ev-start").value, end = $("ev-end").value, err = $("ev-error");
  if (!title) { err.textContent = "Say what the event is."; return; } if (!date) { err.textContent = "Pick a date."; return; }
  if (end && !start) { err.textContent = "Add a start time, or clear the end time for an all-day event."; return; }
  if (start && end && end <= start) { err.textContent = "The end time must be after the start time."; return; }
  const weekly = $("ev-weekly").checked;
  const data = { title, kind: $("ev-kind").value, date, start, end, location: $("ev-loc").value.trim(), weekly, until: weekly ? $("ev-until").value : "", notes: $("ev-notes").value.trim() };
  const save = $("ev-save"); save.disabled = true;
  (evState ? store.doc("events/" + evState.id).update(data) : store.collection("events").add(data))
    .then(() => { closeEvent(); if (date !== selDate) selectDay(date, true); }, () => { err.textContent = "That didn't save. Try again."; }).then(() => { save.disabled = false; });
});

/* ---------- .ics import ---------- */
function unesc(s) { return String(s || "").replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim(); }
function icsDate(v) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(v || "").trim()); if (!m) return null;
  if (!m[4]) return { d: new Date(+m[1], +m[2] - 1, +m[3]), allDay: true };
  if (m[7]) return { d: new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))), allDay: false };
  return { d: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)), allDay: false };
}
function parseICS(text) {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n"), raw = []; let cur = null;
  lines.forEach((line) => {
    if (line === "BEGIN:VEVENT") cur = {}; else if (line === "END:VEVENT") { if (cur) raw.push(cur); cur = null; }
    else if (cur) { const i = line.indexOf(":"); if (i > 0) cur[line.slice(0, i).split(";")[0].toUpperCase()] = line.slice(i + 1); }
  });
  const out = [];
  raw.forEach((v) => {
    const st = icsDate(v.DTSTART); if (!st) return;
    const en = icsDate(v.DTEND), dur = en ? en.d - st.d : st.allDay ? 86400000 : 3600000, occ = [st.d];
    if (v.RRULE) {
      const r = {}; v.RRULE.split(";").forEach((p) => { const kv = p.split("="); r[kv[0]] = kv[1]; });
      if (r.FREQ === "WEEKLY" || r.FREQ === "DAILY") {
        const step = (r.FREQ === "WEEKLY" ? 7 : 1) * (+r.INTERVAL || 1), count = +r.COUNT || 0, until = r.UNTIL ? icsDate(r.UNTIL) : null;
        for (let k = 1; k < 400; k++) {
          if (count && k >= count) break; if (!count && !until && k >= 30) break;
          const d = new Date(st.d.getTime()); d.setDate(d.getDate() + step * k); if (until && d > until.d) break; occ.push(d);
        }
      }
    }
    const title = unesc(v.SUMMARY) || "Untitled", loc = unesc(v.LOCATION);
    occ.forEach((d) => out.push({ title: title.slice(0, 140), location: loc.slice(0, 140), date: ymd(d), start: st.allDay ? "" : hm(d), end: st.allDay ? "" : hm(new Date(d.getTime() + dur)) }));
  });
  return out;
}
$("ics-file").addEventListener("change", () => {
  const f = $("ics-file").files && $("ics-file").files[0], st = $("ics-status"); if (!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    const evs = parseICS(String(reader.result || ""));
    if (!evs.length) { st.textContent = "No events found in that file. Make sure it's a calendar (.ics) export."; return; }
    const batch = "b" + Date.now(), name = f.name.replace(/\.ics$/i, "").slice(0, 60) || "Timetable", parts = [];
    for (let i = 0; i < evs.length; i += 300) parts.push(evs.slice(i, i + 300));
    st.textContent = "Importing " + evs.length + " events…";
    parts.reduce((p, chunk, idx) => p.then(() => store.doc("imports/" + batch + "-" + idx).set({ batch, name, kind: "uni", part: idx, importedAt: new Date().toISOString(), events: chunk })), Promise.resolve())
      .then(() => { st.textContent = "Imported " + evs.length + " events from " + f.name + "."; $("ics-file").value = ""; const first = evs.map((e) => e.date).filter((d) => d >= todayStr()).sort()[0]; if (first) selectDay(first, true); },
        () => { st.textContent = "The import didn't finish. Try again."; });
  };
  reader.onerror = () => { st.textContent = "Couldn't read that file."; }; reader.readAsText(f);
});

/* ---------- Grades ---------- */
const defaultConfig = () => ({ kind: "config", currentYear: "y3", first: 70, upper: 60, years: [{ id: "y2", name: "Year 2", weight: 1, avg: null }, { id: "y3", name: "Year 3", weight: 2, avg: null }] });
const gradeConfig = () => { const c = gradeDocs.find((d) => d.id === "config"); return c ? { ...defaultConfig(), ...c } : defaultConfig(); };
const gradeModules = () => gradeDocs.filter((d) => d.kind === "module").sort(byOrder);
let assume = null;
const fx = (v, d = 1) => (v == null || !Number.isFinite(v) ? "–" : v.toFixed(d));
const attr = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cleanNum = (v, lo, hi) => { const n = G.num(v); return n == null ? "" : Math.min(hi, Math.max(lo, n)); };

function describe(r, ctx) {
  const rest = ctx.stats.C ? (ctx.stats.rem / ctx.stats.C) * 100 : 0;
  switch (r.status) {
    case "needed": { const cls = ctx.current == null ? "" : r.x <= ctx.current ? "ok" : r.x <= ctx.current + 10 ? "mid" : "bad"; return { v: fx(r.x) + "%", cls, sub: `Average needed across the ${fx(rest, 0)}% of ${ctx.openName} still to come. Best possible: ${fx(r.best)}%.` }; }
    case "secured": return { v: "Secured", cls: "ok", sub: "Even 0% on what's left would still get you there." };
    case "impossible": return { v: "Out of reach", cls: "bad", sub: `Even 100% on everything left gives ${fx(r.best)}%.` };
    case "achieved": return { v: "Achieved", cls: "ok", sub: `Final average ${fx(r.final)}%.` };
    case "missed": return { v: "Missed", cls: "bad", sub: `Final average ${fx(r.final)}%.` };
    case "need_years": return { v: "–", cls: "", sub: "Enter the average for " + r.missing.map((id) => (ctx.years.find((y) => y.id === id) || {}).name || id).join(" and ") + " in Degree set-up." };
    case "no_open_year": return { v: "–", cls: "", sub: "Choose the current year in Degree set-up." };
    default: return { v: "–", cls: "", sub: "Add this year's modules below." };
  }
}
function predLine(r, ctx) {
  if (!r.withPred || ctx.hasPred === false) return "";
  const d = describe(r.withPred, ctx);
  return `<div class="sub">With your predicted marks: <b>${attr(d.v)}</b> on the rest.</div>`;
}

function whatIfHtml(S, openYear) {
  const dg = S.projectedDegree && S.projectedDegree.missing.length === 0;
  return `<div><b>${fx(S.projectedYear)}%</b><span>${attr(openYear.name)} average · ${attr(G.classify(S.projectedYear) || "–")}</span></div><div><b>${dg ? fx(S.projectedDegree.avg) + "%" : "–"}</b><span>${dg ? "whole degree · " + attr(G.classify(S.projectedDegree.avg)) : "enter your other years' averages in set-up"}</span></div>`;
}
function currentAssume(cur) { if (assume == null) { try { assume = +localStorage.getItem("cb-assume") || null; } catch (e) { /* ignore */ } } return assume == null ? Math.round(cur != null ? cur : 60) : assume; }

/** Everything the Grades tab needs, worked out from the saved data. */
function gradeView() {
  const config = gradeConfig(), modules = gradeModules(), mods = modules.map((m) => ({ ...m }));
  const openYear = config.years.find((y) => y.id === config.currentYear) || config.years[config.years.length - 1] || { name: "This year" };
  const inYear = mods.filter((m) => m.year === config.currentYear), cur = G.currentAverage(inYear), asm = currentAssume(cur);
  const S = G.summarise({ config, modules: mods, assume: asm });
  const hasPred = mods.some((m) => (m.components || []).some((c) => G.num(c.mark) == null && G.num(c.pred) != null));
  const ctx = { stats: S.stats, openName: openYear.name, current: S.current, years: config.years, hasPred };
  const nMarked = inYear.reduce((n, m) => n + (m.components || []).filter((c) => G.num(c.mark) != null).length, 0), nAll = inYear.reduce((n, m) => n + (m.components || []).length, 0);
  return { config, modules, mods, openYear, S, asm, ctx, nMarked, nAll };
}
function targetCard(t, v) {
  const yd = describe(t.year, v.ctx), dd = describe(t.degree, v.ctx), dg = t.degree.yearTarget, degOk = ["needed", "secured", "impossible"].includes(t.degree.status);
  return `<div class="gr-target"><h3>To get a ${attr(t.name)} (${fx(t.threshold, 0)}%)</h3>
      <div class="gr-line"><span class="k">${attr(v.openYear.name)} average</span><span class="v ${yd.cls}">${attr(yd.v)}</span><span class="sub">${attr(yd.sub)}</span>${predLine(t.year, v.ctx)}</div>
      <div class="gr-line"><span class="k">Whole degree</span><span class="v ${dd.cls}">${attr(dd.v)}</span><span class="sub">${attr(dd.sub)}${dg != null && degOk ? ` Needs a ${attr(v.openYear.name)} average of ${fx(dg)}%.` : ""}</span>${degOk ? predLine(t.degree, v.ctx) : ""}</div></div>`;
}
const progressHtml = (v) => `<div class="gr-foot"><b>${attr(v.openYear.name)}: ${v.nMarked} of ${v.nAll} assessments marked</b><span>${v.S.current == null ? "No marks yet" : "Average on marked work: " + fx(v.S.current) + "% (" + (G.classify(v.S.current) || "") + ")"}</span></div><div class="gr-bar" aria-hidden="true"><i style="width:${Math.round(v.S.stats.doneShare * 100)}%"></i></div>`;
function modSummary(m, v) {
  const s = G.moduleStats(m), heading = G.moduleHeading(m, v.asm);
  return !s.count ? "Add the assessments for this module." : s.complete ? `Final mark ${fx(heading)}% · ${G.classify(heading)}` : `${fx(s.knownW, 0)}% of the module marked. Heading for ${fx(heading)}% if the rest land on ${v.asm}%.`;
}
function weightWarn(m) { const s = G.moduleStats(m); return !s.weightOk && s.count ? `Weights add up to ${fx(s.totalW, 0)}%, not 100%. They're scaled to fit.` : ""; }

function renderGrades() {
  const root = $("grades-root"); if (!root) return;
  const v = gradeView(), { config, modules, asm } = v, years = config.years;
  const yearRows = years.map((y, i) => `<div class="gr-year">
      <input class="inp" data-f="year:${i}:name" value="${attr(y.name)}" aria-label="Year name">
      <input class="inp" type="number" min="0" step="0.5" data-f="year:${i}:weight" value="${attr(y.weight)}" aria-label="Weight of ${attr(y.name)}" title="How much this year counts">
      <input class="inp" type="number" min="0" max="100" step="0.1" data-f="year:${i}:avg" value="${attr(y.avg == null ? "" : y.avg)}" placeholder="avg %" aria-label="Average for ${attr(y.name)}" title="Your average, for a year that's finished">
      <label class="toggle"><input type="radio" name="cur-year" data-f="cur:${i}" ${y.id === config.currentYear ? "checked" : ""}> current</label>
      <button type="button" class="icon-btn" data-act="year-del:${i}">Remove</button></div>`).join("");
  const setup = `<details class="gr-card gr-setup" ${years.every((y) => y.id === config.currentYear || y.avg != null) ? "" : "open"}><summary>Degree set-up</summary>
      <p class="hint" style="margin-top:8px">Weights say how much each year counts towards your degree (for example 1 and 2 means the later year counts double). Check them in your programme handbook. For a year that's finished, type your average in the last box.</p>
      <div class="row2" style="margin-top:8px"><label class="f"><span>First-class from (%)</span><input class="inp" type="number" min="0" max="100" data-f="cfg:first" value="${attr(config.first)}"></label><label class="f"><span>2:1 from (%)</span><input class="inp" type="number" min="0" max="100" data-f="cfg:upper" value="${attr(config.upper)}"></label></div>
      <div class="gr-years"><div class="gr-year hint"><span>Year</span><span>Weight</span><span>Average</span><span></span><span></span></div>${yearRows}</div>
      <div class="row-btns" style="margin-top:8px"><button type="button" class="btn ghost small" data-act="year-add">+ Add a year</button></div></details>`;
  const whatif = `<div class="gr-card gr-whatif"><h3>What if I score…</h3><label class="f"><span id="assume-label">${asm}% on everything still to come</span><input type="range" id="assume" min="30" max="100" step="1" value="${asm}"></label>
      <div class="gr-big" id="whatif-big">${whatIfHtml(v.S, v.openYear)}</div>
      <p class="hint">Uses your marks so far, your predicted marks, and this score for anything left. Classification boundaries are the usual 70 / 60 / 50 / 40; your university's borderline rules aren't included.</p></div>`;
  const yearOpts = (sel) => years.map((y) => `<option value="${attr(y.id)}" ${y.id === sel ? "selected" : ""}>${attr(y.name)}</option>`).join("");
  const modCards = modules.map((m) => {
    const cell = (label, inner) => `<label class="gc"><span>${label}</span>${inner}</label>`;
    const rows = (m.components || []).map((c) => { const k = `${attr(m.id)}:${attr(c.id)}`; return `<div class="gr-comp">
        ${cell("Assessment", `<input class="inp" data-f="comp:${k}:name" value="${attr(c.name)}" placeholder="Coursework, test, exam…" aria-label="Assessment name">`)}
        ${cell("Weight %", `<input class="inp" type="number" min="0" max="100" step="0.5" data-f="comp:${k}:weight" value="${attr(c.weight)}" aria-label="Weight %">`)}
        ${cell("Mark %", `<input class="inp" type="number" min="0" max="100" step="0.1" data-f="comp:${k}:mark" value="${attr(c.mark)}" placeholder="–" aria-label="Mark %">`)}
        ${cell("Predict %", `<input class="inp" type="number" min="0" max="100" step="0.1" data-f="comp:${k}:pred" value="${attr(c.pred)}" placeholder="–" aria-label="Predicted mark %" ${G.num(c.mark) != null ? "disabled" : ""}>`)}
        ${cell("Due", `<input class="inp due-in" type="date" data-f="comp:${k}:due" value="${attr(c.due)}" aria-label="Due date">`)}
        <button type="button" class="icon-btn" data-act="comp-del:${k}" aria-label="Remove assessment">✕</button></div>`; }).join("");
    const warn = weightWarn(m);
    return `<div class="gr-mod"><div class="gr-mod-head">
        <label class="f"><span>Module</span><input class="inp" data-f="mod:${attr(m.id)}:name" value="${attr(m.name)}" placeholder="Module name"></label>
        <label class="f"><span>Credits</span><input class="inp" type="number" min="0" max="120" data-f="mod:${attr(m.id)}:credits" value="${attr(m.credits)}"></label>
        <label class="f"><span>Year</span><select class="inp" data-f="mod:${attr(m.id)}:year">${yearOpts(m.year)}</select></label>
        <button type="button" class="icon-btn" data-act="mod-del:${attr(m.id)}">Remove</button></div>
      ${m.code ? `<div class="hint">${attr(m.code)}</div>` : ""}
      <div class="gr-comps"><div class="gr-comp head"><span>Assessment</span><span>Weight %</span><span>Mark %</span><span>Predict %</span><span>Due</span><span></span></div>${rows}</div>
      <div class="gr-foot"><span data-sum="${attr(m.id)}">${attr(modSummary(m, v))}</span><button type="button" class="btn ghost small" data-act="comp-add:${attr(m.id)}">+ Add assessment</button></div>
      <div class="gr-warn" data-warn="${attr(m.id)}" ${warn ? "" : "hidden"}>${attr(warn)}</div></div>`;
  }).join("");
  const boxes = items.filter((i) => i.kind === "sub" && i.code);
  const adder = `<div class="gr-card"><h3>Add a module</h3><div class="row-btns" style="align-items:center"><select class="inp" id="mod-from" style="width:auto;max-width:100%"><option value="">Blank module</option>${boxes.map((b) => `<option value="${attr(b.id)}">${attr(b.title)} (${attr(b.code)})</option>`).join("")}</select><button type="button" class="btn small" data-act="mod-add">+ Add module</button></div></div>`;
  root.innerHTML = `<div class="gr-card" id="gr-progress">${progressHtml(v)}</div><div class="gr-targets" id="gr-targets">${v.S.targets.map((t) => targetCard(t, v)).join("")}</div>` + whatif +
    (modules.length ? modCards : '<div class="gr-card"><p class="status">No modules yet. Add each module you take this year, then its coursework and exams with their weights. Enter marks as you get them and this page works out what the rest need to be.</p></div>') + adder + setup;
}
/** Refresh the numbers without touching the input boxes, so typing isn't interrupted. */
function updateDerived() {
  const v = gradeView(), set = (id, html) => { const n = $(id); if (n) n.innerHTML = html; };
  set("gr-progress", progressHtml(v)); set("gr-targets", v.S.targets.map((t) => targetCard(t, v)).join("")); set("whatif-big", whatIfHtml(v.S, v.openYear));
  const lab = $("assume-label"); if (lab) lab.textContent = v.asm + "% on everything still to come";
  v.modules.forEach((m) => {
    const sm = document.querySelector(`[data-sum="${m.id}"]`); if (sm) sm.textContent = modSummary(m, v);
    const w = document.querySelector(`[data-warn="${m.id}"]`); if (w) { const t = weightWarn(m); w.textContent = t; w.hidden = !t; }
    (m.components || []).forEach((c) => { const pr = document.querySelector(`[data-f="comp:${m.id}:${c.id}:pred"]`); if (pr) pr.disabled = G.num(c.mark) != null; });
  });
}
let editing = 0;
function refreshGrades() {
  const root = $("grades-root"), a = document.activeElement;
  // While a value is being edited (or an input has focus) refresh only the numbers: redrawing the boxes would lose what's being typed.
  if (editing > 0 || (root.contains(a) && a.matches("input, select"))) updateDerived(); else renderGrades();
}
function refreshWhatIf() { updateDerived(); }
const saveGrade = (id, data) => store.doc("grades/" + id).set(data).catch(fail);
const saveEdit = (id, data) => { editing++; try { return saveGrade(id, data); } finally { editing--; } };
const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
$("grades-root").addEventListener("input", (e) => {
  if (e.target.id !== "assume") return;
  assume = +e.target.value; try { localStorage.setItem("cb-assume", String(assume)); } catch (x) { /* ignore */ }
  refreshWhatIf();
});
$("grades-root").addEventListener("change", (e) => {
  const t = e.target, f = t.dataset.f;
  if (t.id === "assume") { t.blur(); renderGrades(); return; }
  if (!f) return;
  const p = f.split(":"), config = gradeConfig();
  if (p[0] === "cfg") { saveEdit("config", { ...config, [p[1]]: cleanNum(t.value, 0, 100) === "" ? (p[1] === "first" ? 70 : 60) : cleanNum(t.value, 0, 100) }); return; }
  if (p[0] === "year") { const years = config.years.map((y) => ({ ...y })), y = years[+p[1]]; if (p[2] === "name") y.name = t.value.trim().slice(0, 30) || y.name; else if (p[2] === "weight") y.weight = cleanNum(t.value, 0, 100) === "" ? 0 : cleanNum(t.value, 0, 100); else y.avg = cleanNum(t.value, 0, 100) === "" ? null : cleanNum(t.value, 0, 100); saveEdit("config", { ...config, years }); return; }
  if (p[0] === "cur") { saveEdit("config", { ...config, currentYear: config.years[+p[1]].id }); return; }
  const mod = gradeModules().find((m) => m.id === p[1]); if (!mod) return;
  const next = { ...mod, components: (mod.components || []).map((c) => ({ ...c })) }; delete next.id;
  if (p[0] === "mod") { if (p[2] === "name") next.name = t.value.trim().slice(0, 80); else if (p[2] === "credits") next.credits = cleanNum(t.value, 0, 120) === "" ? 0 : cleanNum(t.value, 0, 120); else if (p[2] === "year") next.year = t.value; }
  if (p[0] === "comp") {
    const c = next.components.find((x) => x.id === p[2]); if (!c) return;
    if (p[3] === "name") c.name = t.value.trim().slice(0, 80); else if (p[3] === "weight") c.weight = cleanNum(t.value, 0, 100); else if (p[3] === "mark") c.mark = cleanNum(t.value, 0, 100); else if (p[3] === "pred") c.pred = cleanNum(t.value, 0, 100); else if (p[3] === "due") c.due = t.value;
  }
  saveEdit(mod.id, next);
});
$("grades-root").addEventListener("focusout", (e) => { if (!$("grades-root").contains(e.relatedTarget)) setTimeout(() => { if (!$("grades-root").contains(document.activeElement)) renderGrades(); }, 0); });
const armedDel = {};
$("grades-root").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  const [act, a, c] = b.dataset.act.split(":"), config = gradeConfig();
  if (["year-del", "mod-del", "comp-del"].includes(act)) { const k = b.dataset.act; if (!armedDel[k]) { armedDel[k] = 1; b.textContent = "Sure?"; setTimeout(() => { delete armedDel[k]; if (b.isConnected) b.textContent = act === "comp-del" ? "✕" : "Remove"; }, 3000); return; } delete armedDel[k]; }
  if (act === "year-add") { const years = config.years.map((y) => ({ ...y })); years.push({ id: "y" + uid(), name: "Year " + (years.length + 2), weight: 1, avg: null }); saveGrade("config", { ...config, years }); }
  else if (act === "year-del") { const years = config.years.filter((_, i) => i !== +a); if (!years.length) return; saveGrade("config", { ...config, years, currentYear: years.some((y) => y.id === config.currentYear) ? config.currentYear : years[years.length - 1].id }); }
  else if (act === "mod-add") {
    const from = $("mod-from").value, box = from ? find(from) : null, id = "m" + uid();
    saveGrade(id, { kind: "module", name: box ? box.title : "", code: box ? box.code : "", credits: 15, year: config.currentYear, order: Date.now(), components: [] });
  }
  else if (act === "mod-del") store.doc("grades/" + a).delete().catch(fail);
  else if (act === "comp-add") { const mod = gradeModules().find((m) => m.id === a); if (!mod) return; const next = { ...mod }; delete next.id; next.components = [...(mod.components || []), { id: "c" + uid(), name: "", weight: 0, mark: "", pred: "", due: "" }]; saveGrade(a, next); }
  else if (act === "comp-del") { const mod = gradeModules().find((m) => m.id === a); if (!mod) return; const next = { ...mod }; delete next.id; next.components = (mod.components || []).filter((x) => x.id !== c); saveGrade(a, next); }
});

/* ---------- tabs and layout ---------- */
function layoutMode() {
  let p = "auto"; try { p = localStorage.getItem("cb-layout") || "auto"; } catch (e) { /* ignore */ }
  if (p === "tabs" || p === "stacked") return p;
  return window.matchMedia("(max-width: 800px)").matches ? "tabs" : "stacked";
}
function applyLayout() {
  const m = layoutMode(); document.body.classList.toggle("tabs", m === "tabs"); document.body.classList.toggle("stacked", m === "stacked");
  if (!["today", "timeline", "boxes", "grades"].includes(tab)) tab = "today";
  document.querySelectorAll(".tab-sec").forEach((s) => s.classList.toggle("active", s.dataset.tab === tab));
  document.querySelectorAll("#tabbar button").forEach((b) => { if (b.dataset.go === tab) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  if (m === "tabs" && tab === "timeline") requestAnimationFrame(() => { schedScrolledFor = null; renderDay(); scrollTimelineTo(selDate); });
}
function setTab(t) { tab = t; try { localStorage.setItem("cb-tab", t); } catch (e) { /* ignore */ } applyLayout(); window.scrollTo(0, 0); }
$("tabbar").addEventListener("click", (e) => { const b = e.target.closest("button[data-go]"); if (b) setTab(b.dataset.go); });
window.matchMedia("(max-width: 800px)").addEventListener("change", applyLayout);

/* ---------- settings ---------- */
const sdlg = $("settings"), isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
function b64ToU8(b64) { const p = "=".repeat((4 - (b64.length % 4)) % 4), s = atob((b64 + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from([...s].map((c) => c.charCodeAt(0))); }

async function pushState() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return { can: false, on: false, msg: isIOS && !standalone() ? "On iPhone, add this app to your Home Screen first: open it in Safari, tap Share, then Add to Home Screen, and open it from there." : "This browser can't show notifications." };
  }
  if (Notification.permission === "denied") return { can: false, on: false, msg: "Notifications are blocked. Allow them for this app in your phone's Settings, then come back." };
  if (!cfg.vapidPublicKey) return { can: false, on: false, msg: "Notifications aren't set up on the server yet." };
  const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
  return { can: true, on: Notification.permission === "granted" && !!sub, msg: Notification.permission === "granted" && sub ? "On for this device." : "Off for this device." };
}
async function refreshPushUi() {
  const s = await pushState().catch(() => ({ can: false, on: false, msg: "Couldn't check notifications." }));
  $("push-status").textContent = s.msg; $("push-enable").hidden = !s.can || s.on; $("push-test").hidden = !s.on; $("push-off").hidden = !s.on;
}
async function enablePush() {
  const out = $("push-status");
  try {
    if (await Notification.requestPermission() !== "granted") { out.textContent = "Permission wasn't given, so notifications stay off."; return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(cfg.vapidPublicKey) }));
    await store.savePushSub(sub);
    if (!prefs.tz) { prefs.tz = Intl.DateTimeFormat().resolvedOptions().timeZone; await store.setPrefs(prefs); }
    out.textContent = "On for this device. Press Send a test to check.";
  } catch (e) { out.textContent = "Couldn't turn notifications on: " + (e.message || e); }
  refreshPushUi();
}
async function disablePush() {
  try { const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription(); if (sub) { await store.dropPushSub(sub.endpoint); await sub.unsubscribe(); } } catch (e) { /* ignore */ }
  refreshPushUi();
}
async function openSettings() {
  $("acct-email").textContent = store.email ? "Signed in as " + store.email : "";
  let lay = "auto"; try { lay = localStorage.getItem("cb-layout") || "auto"; } catch (e) { /* ignore */ }
  $("pref-layout").value = lay;
  try { prefs = await store.getPrefs(); } catch (e) { prefs = {}; }
  $("pref-digest").value = prefs.digestTime ?? "07:30"; $("pref-evening").value = prefs.eveningTime ?? "20:00"; $("pref-remind").value = String(prefs.remindMins ?? 30);
  $("pref-mday").value = String(prefs.moodleDay ?? 0); $("pref-mtime").value = prefs.moodleTime ?? "18:00";
  try { sdlg.showModal(); } catch (e) { sdlg.setAttribute("open", ""); }
  refreshPushUi();
  try {
    const ps = await store.privateStatus(), ms = $("moodle-status");
    $("feed-url").value = store.feedUrl(ps.feed_token) || "Available once the server is connected.";
    const r = ps.last_result, when = ps.last_sync ? new Date(ps.last_sync).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
    ms.textContent = !ps.has_moodle ? "No link saved yet." : !r ? "Link saved. It will sync once a week, or press Sync now." : r.ok ? `Link saved. Last sync ${when}: ${r.created} new, ${r.updated} changed.` : `Link saved. Last sync ${when} failed: ${r.error}`;
  } catch (e) { $("moodle-status").textContent = "Couldn't load Moodle status."; }
}
async function savePrefs() {
  prefs = { ...prefs, digestTime: $("pref-digest").value, eveningTime: $("pref-evening").value, remindMins: +$("pref-remind").value, moodleDay: +$("pref-mday").value, moodleTime: $("pref-mtime").value || "18:00", tz: prefs.tz || Intl.DateTimeFormat().resolvedOptions().timeZone };
  try { await store.setPrefs(prefs); } catch (e) { toast("Couldn't save that setting."); }
}
$("open-settings").addEventListener("click", openSettings);
$("set-close").addEventListener("click", () => { try { sdlg.close(); } catch (e) { sdlg.removeAttribute("open"); } });
["pref-digest", "pref-evening", "pref-remind", "pref-mday", "pref-mtime"].forEach((id) => $(id).addEventListener("change", savePrefs));
$("pref-layout").addEventListener("change", () => { try { localStorage.setItem("cb-layout", $("pref-layout").value); } catch (e) { /* ignore */ } applyLayout(); });
$("push-enable").addEventListener("click", enablePush);
$("push-off").addEventListener("click", disablePush);
$("push-test").addEventListener("click", async () => { $("push-status").textContent = "Sending…"; const r = await store.callFn("push-test"); $("push-status").textContent = r.sent ? "Sent. It should arrive in a few seconds." : "Not sent: " + (r.error || "no device is registered."); });
$("moodle-save").addEventListener("click", async () => {
  const v = $("moodle-url").value.trim(), ms = $("moodle-status");
  if (!v) { ms.textContent = "Paste the link first."; return; }
  try { await store.saveMoodleUrl(v); $("moodle-url").value = ""; ms.textContent = "Link saved privately. Press Sync now to try it."; } catch (e) { ms.textContent = "Couldn't save the link: " + e.message; }
});
$("moodle-sync").addEventListener("click", async () => {
  const ms = $("moodle-status"); ms.textContent = "Syncing…"; const r = await store.callFn("sync");
  ms.textContent = r.ok ? `Done: ${r.created} new, ${r.updated} changed, ${r.skipped} skipped (${r.events} events in the calendar).${r.unmatched ? " " + r.unmatched + " didn't match a module code and went to General › Tasks." : ""}` : "Sync failed: " + (r.error || "unknown error");
});
$("feed-copy").addEventListener("click", async () => { const i = $("feed-url"); try { await navigator.clipboard.writeText(i.value); toast("Feed link copied."); } catch (e) { i.select(); toast("Press copy on your keyboard to copy the link."); } });
$("sign-out").addEventListener("click", async () => { await store.signOut(); try { sdlg.close(); } catch (e) { /* ignore */ } showAuth(); });

/* ---------- sign-in ---------- */
let signUpMode = false;
function showAuth() { $("auth").hidden = false; $("app").hidden = true; }
$("auth-switch").addEventListener("click", () => {
  signUpMode = !signUpMode;
  $("auth-go").textContent = signUpMode ? "Create account" : "Sign in"; $("auth-switch").textContent = signUpMode ? "Already have an account? Sign in" : "First time? Create your account";
  $("auth-pass").autocomplete = signUpMode ? "new-password" : "current-password"; $("auth-error").textContent = "";
});
$("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault(); const err = $("auth-error"), go = $("auth-go"); err.textContent = ""; go.disabled = true;
  try { const em = $("auth-email").value.trim(), pw = $("auth-pass").value; await (signUpMode ? store.signUp(em, pw) : store.signIn(em, pw)); await start(); }
  catch (x) { err.textContent = x.code === "confirm" ? x.message : /invalid login/i.test(x.message) ? "That email and password don't match." : x.message; }
  go.disabled = false;
});

/* ---------- start-up ---------- */
function subscribeAll() {
  store.collection("items").onSnapshot((s) => {
    items = s.docs.map((x) => {
      const v = x.data() || {};
      return { id: x.id, kind: str(v.kind), parentId: str(v.parentId), title: str(v.title) || "Untitled", role: str(v.role), code: str(v.code), wantsCode: v.wantsCode === true, notes: str(v.notes), due: /^\d{4}-\d{2}-\d{2}$/.test(str(v.due)) ? v.due : "", done: v.done === true,
        steps: Array.isArray(v.steps) ? v.steps.filter((q) => q && typeof q.text === "string").map((q) => ({ text: q.text, done: q.done === true })) : [], order: +v.order || 0, source: str(v.source), moodleUid: str(v.moodleUid) };
    });
    ready = true; setStatus(""); render();
  });
  store.collection("events").onSnapshot((s) => {
    const dt = /^\d{4}-\d{2}-\d{2}$/;
    events = s.docs.map((x) => { const v = x.data() || {}; return { id: x.id, title: str(v.title) || "Untitled", kind: str(v.kind), date: dt.test(str(v.date)) ? v.date : "", start: toMin(str(v.start)) != null ? v.start : "", end: toMin(str(v.end)) != null ? v.end : "", location: str(v.location), weekly: v.weekly === true, until: dt.test(str(v.until)) ? v.until : "", notes: str(v.notes) }; });
    renderToday(); renderTimeline(); renderDay();
  });
  store.collection("imports").onSnapshot((s) => {
    imports = s.docs.map((x) => { const v = x.data() || {}; return { id: x.id, batch: str(v.batch) || x.id, name: str(v.name) || "Timetable", kind: str(v.kind) || "uni", events: Array.isArray(v.events) ? v.events.filter((e) => e && typeof e.date === "string") : [] }; });
    importsByDate = {};
    imports.forEach((im) => im.events.forEach((e) => { (importsByDate[e.date] || (importsByDate[e.date] = [])).push({ id: null, title: str(e.title) || "Untitled", start: toMin(str(e.start)) != null ? e.start : "", end: toMin(str(e.end)) != null ? e.end : "", location: str(e.location), kind: im.kind, date: e.date, importName: im.name }); }));
    renderToday(); renderTimeline(); renderDay();
  });
  store.collection("grades").onSnapshot((s) => { gradeDocs = s.docs.map((x) => ({ id: x.id, ...(x.data() || {}) })); refreshGrades(); });
}
async function start() {
  $("auth").hidden = true; $("app").hidden = false;
  if (store.memory) { const b = $("banner"); b.textContent = "Demo mode: nothing here is saved. Add your Supabase details to config.js to use it for real."; b.hidden = false; }
  applyLayout();
  if (!started) { started = true; subscribeAll(); }
  await store.load((hadCache) => { setStatus(hadCache ? "You're offline. Showing the last copy; changes won't save until you're back online." : "Couldn't reach the server. Check your connection and reload."); });
  setTimeout(() => { selectDay(todayStr(), true); }, 50);
  try { prefs = await store.getPrefs(); } catch (e) { /* ignore */ }
}
async function boot() {
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("sw.js").catch(() => {});
  render();
  try { await store.init(); } catch (e) { showAuth(); $("auth-error").textContent = "Couldn't start: " + e.message; return; }
  store.onAuth((signedIn) => { if (!signedIn) showAuth(); });
  if (store.signedIn) await start(); else showAuth();
}
boot();
