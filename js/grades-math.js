// Grade projection maths. Pure functions, no page code, so they can be tested on their own.
//
// A module has components (coursework, tests, exams) with weights that add up to 100.
// A year's average is the credit-weighted average of its module marks.
// A degree is the weighted average of its years.

export const BOUNDARIES = [[70, "First"], [60, "2:1"], [50, "2:2"], [40, "Third"]];

export function num(v) { if (v === "" || v == null) return null; const n = +v; return Number.isFinite(n) ? n : null; }
export function classify(avg) { if (avg == null) return ""; for (const [t, name] of BOUNDARIES) if (avg >= t - 1e-9) return name; return "Below a Third"; }

/** What one module has so far. Weights are scaled to add up to 100 if they don't. */
export function moduleStats(m) {
  const comps = (m && m.components) || [];
  const totalW = comps.reduce((s, c) => s + (num(c.weight) || 0), 0), k = totalW > 0 ? 100 / totalW : 0;
  let knownPts = 0, knownW = 0, predPts = 0, predW = 0, remW = 0;
  for (const c of comps) {
    const w = (num(c.weight) || 0) * k, mk = num(c.mark), pr = num(c.pred);
    if (mk != null) { knownPts += w * mk / 100; knownW += w; }
    else if (pr != null) { predPts += w * pr / 100; predW += w; }
    else remW += w;
  }
  const marked = comps.filter((c) => num(c.mark) != null).length;
  return { totalW, weightOk: Math.abs(totalW - 100) < 0.01, knownPts, knownW, predPts, predW, remW, marked, count: comps.length, complete: comps.length > 0 && remW < 1e-9 && predW < 1e-9 };
}

/** The mark a module is heading for if everything unmarked lands on `assume`. */
export function moduleHeading(m, assume, usePred = true) {
  const s = moduleStats(m);
  if (!s.count) return null;
  return s.knownPts + (usePred ? s.predPts : 0) + (s.remW + (usePred ? 0 : s.predW)) * (assume == null ? 0 : assume) / 100;
}

/** Totals for a set of modules (one year). With usePred, predicted marks count as if earned. */
export function yearStats(modules, usePred = false) {
  let C = 0, known = 0, rem = 0, markedCredits = 0;
  for (const m of modules) {
    const cr = num(m.credits) || 0, s = moduleStats(m);
    if (!cr || !s.count) continue;
    C += cr; known += cr * (s.knownPts + (usePred ? s.predPts : 0)); rem += cr * (s.remW + (usePred ? 0 : s.predW)) / 100; markedCredits += cr * s.knownW / 100;
  }
  return { C, known, rem, doneShare: C ? markedCredits / C : 0 };
}

/** The marks earned so far, as an average over the work that has been marked. */
export function currentAverage(modules) {
  let pts = 0, w = 0;
  for (const m of modules) { const cr = num(m.credits) || 0, s = moduleStats(m); pts += cr * s.knownPts; w += cr * s.knownW / 100; }
  return w > 0 ? pts / w : null;
}

/**
 * What the unmarked work must average to reach a target year average.
 * status: achieved / missed (nothing left to mark), secured (even zeros would do),
 *         impossible (even 100% is not enough), needed, none (no modules).
 */
export function needed(target, st) {
  if (!st.C) return { status: "none" };
  if (st.rem < 1e-9) { const final = st.known / st.C; return { status: final >= target - 1e-9 ? "achieved" : "missed", final }; }
  const x = (target * st.C - st.known) / st.rem, best = (st.known + st.rem * 100) / st.C;
  if (x <= 1e-9) return { status: "secured", x: 0, best };
  if (x > 100 + 1e-9) return { status: "impossible", x, best };
  return { status: "needed", x, best };
}

/** The year average projected if unmarked work lands on `assume`. */
export function projectedYear(st, assume) { return st.C ? (st.known + st.rem * assume) / st.C : null; }

/** Weighted degree average from year averages. Years without an average are left out and reported. */
export function degreeAverage(years) {
  let w = 0, s = 0; const missing = [];
  for (const y of years) { if (!(y.weight > 0)) continue; if (y.avg == null) { missing.push(y.id); continue; } w += y.weight; s += y.weight * y.avg; }
  return { avg: w ? s / w : null, missing };
}

/**
 * The year average the open year needs so the whole degree reaches `target`.
 * years: [{id, weight, avg}], the open year's avg is ignored.
 */
export function targetForOpenYear(target, years, openId) {
  const open = years.find((y) => y.id === openId);
  if (!open || !(open.weight > 0)) return { status: "no_open_year" };
  let wTotal = 0, fixed = 0; const missing = [];
  for (const y of years) {
    if (!(y.weight > 0)) continue; wTotal += y.weight;
    if (y.id === openId) continue;
    if (y.avg == null) missing.push(y.id); else fixed += y.weight * y.avg;
  }
  if (missing.length) return { status: "need_years", missing };
  return { status: "ok", yearTarget: (target * wTotal - fixed) / open.weight };
}

/** Everything the Grades tab shows, for both targets and both scopes. */
export function summarise({ config, modules, assume }) {
  const years = (config.years || []).map((y) => ({ id: y.id, name: y.name, weight: num(y.weight) || 0, avg: num(y.avg) }));
  const open = config.currentYear, inOpen = modules.filter((m) => m.year === open);
  const st = yearStats(inOpen, false), stPred = yearStats(inOpen, true);
  const targets = [["First", num(config.first) ?? 70], ["2:1", num(config.upper) ?? 60]];
  const out = { openName: (years.find((y) => y.id === open) || {}).name || "This year", stats: st, current: currentAverage(inOpen), targets: [] };
  for (const [name, t] of targets) {
    const yearNeed = needed(t, st), yearNeedPred = needed(t, stPred);
    const tf = targetForOpenYear(t, years, open);
    let degree = { status: tf.status, missing: tf.missing };
    if (tf.status === "ok") degree = { ...needed(tf.yearTarget, st), yearTarget: tf.yearTarget, withPred: needed(tf.yearTarget, stPred) };
    out.targets.push({ name, threshold: t, year: { ...yearNeed, withPred: yearNeedPred }, degree });
  }
  const proj = assume == null ? null : projectedYear(stPred, assume);
  out.projectedYear = proj;
  const others = years.map((y) => (y.id === open ? { ...y, avg: proj } : y));
  out.projectedDegree = proj == null ? null : degreeAverage(others);
  return out;
}
