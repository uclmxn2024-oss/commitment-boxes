import test from "node:test";
import assert from "node:assert/strict";
import * as G from "../js/grades-math.js";

const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg || ""} expected ${b}, got ${a}`);
// M1 15cr: coursework 40% marked 65, exam 60% to come.  M2 30cr: test 20% on 80, coursework 30% on 60, exam 50% to come.
const m1 = { id: "m1", name: "M1", credits: 15, year: "y3", components: [{ id: "a", name: "CW", weight: 40, mark: 65 }, { id: "b", name: "Exam", weight: 60, mark: "" }] };
const m2 = { id: "m2", name: "M2", credits: 30, year: "y3", components: [{ id: "a", name: "Test", weight: 20, mark: 80 }, { id: "b", name: "CW", weight: 30, mark: 60 }, { id: "c", name: "Exam", weight: 50, mark: null }] };

test("module stats split marked, predicted and remaining weight", () => {
  const s = G.moduleStats({ components: [{ weight: 40, mark: 65 }, { weight: 30, pred: 50 }, { weight: 30 }] });
  close(s.knownPts, 26); close(s.knownW, 40); close(s.predPts, 15); close(s.predW, 30); close(s.remW, 30); assert.equal(s.weightOk, true); assert.equal(s.complete, false);
  assert.equal(G.moduleStats({ components: [{ weight: 100, mark: 71 }] }).complete, true);
});

test("weights that don't add to 100 are scaled, and flagged", () => {
  const s = G.moduleStats({ components: [{ weight: 20, mark: 50 }, { weight: 20 }] });
  close(s.remW, 50); close(s.knownW, 50); close(s.knownPts, 25); assert.equal(s.weightOk, false);
});

test("needed average to reach 2:1 and First matches the hand calculation", () => {
  const st = G.yearStats([m1, m2]);
  close(st.C, 45); close(st.known, 1410); close(st.rem, 24);
  close(G.needed(60, st).x, 53.75); close(G.needed(70, st).x, 72.5);
  close(G.needed(60, st).best, (1410 + 2400) / 45);
  assert.equal(G.needed(90, st).status, "impossible");
  assert.equal(G.needed(20, st).status, "secured");
  assert.equal(G.needed(60, st).status, "needed");
});

test("a finished year is achieved or missed", () => {
  const done = { ...m1, components: [{ weight: 100, mark: 62 }] };
  assert.equal(G.needed(60, G.yearStats([done])).status, "achieved");
  assert.equal(G.needed(70, G.yearStats([done])).status, "missed");
  assert.equal(G.needed(60, G.yearStats([])).status, "none");
});

test("predictions count as earned when asked to, and shrink what is left", () => {
  const withPred = { ...m1, components: [m1.components[0], { id: "b", weight: 60, mark: "", pred: 60 }] };
  const st = G.yearStats([withPred, m2], true);
  close(st.known, 1950); close(st.rem, 15); close(G.needed(60, st).x, 50);
  close(G.yearStats([withPred, m2], false).rem, 24, "marks-only view is unchanged");
});

test("degree target works back from the other years", () => {
  const years = [{ id: "y2", weight: 1, avg: 62 }, { id: "y3", weight: 2, avg: null }];
  close(G.targetForOpenYear(60, years, "y3").yearTarget, 59); close(G.targetForOpenYear(70, years, "y3").yearTarget, 74);
  assert.deepEqual(G.targetForOpenYear(60, [{ id: "y2", weight: 1, avg: null }, { id: "y3", weight: 2, avg: null }], "y3"), { status: "need_years", missing: ["y2"] });
  assert.equal(G.targetForOpenYear(60, years, "y9").status, "no_open_year");
});

test("summarise gives year and degree figures for both targets", () => {
  const config = { currentYear: "y3", first: 70, upper: 60, years: [{ id: "y2", name: "Year 2", weight: 1, avg: 62 }, { id: "y3", name: "Year 3", weight: 2, avg: null }] };
  const r = G.summarise({ config, modules: [m1, m2], assume: 55 });
  const first = r.targets[0], upper = r.targets[1];
  close(first.year.x, 72.5); close(upper.year.x, 53.75);
  close(upper.degree.x, 51.875); close(first.degree.x, 80); close(first.degree.yearTarget, 74);
  close(r.projectedYear, (1410 + 24 * 55) / 45);
  close(r.projectedDegree.avg, (62 + 2 * ((1410 + 24 * 55) / 45)) / 3);
  close(r.current, 1410 / (15 * 0.4 + 30 * 0.5));
  const noY2 = G.summarise({ config: { ...config, years: [{ id: "y2", name: "Year 2", weight: 1, avg: null }, config.years[1]] }, modules: [m1, m2], assume: 55 });
  assert.equal(noY2.targets[1].degree.status, "need_years");
});

test("classification boundaries", () => {
  assert.equal(G.classify(70), "First"); assert.equal(G.classify(69.99), "2:1"); assert.equal(G.classify(60), "2:1");
  assert.equal(G.classify(59.5), "2:2"); assert.equal(G.classify(40), "Third"); assert.equal(G.classify(39), "Below a Third"); assert.equal(G.classify(null), "");
});

test("module heading uses predictions then an assumed mark for the rest", () => {
  close(G.moduleHeading(m1, 50), 26 + 60 * 50 / 100);
  close(G.moduleHeading({ components: [{ weight: 50, mark: 70 }, { weight: 50, pred: 60 }] }, 0), 65);
  assert.equal(G.moduleHeading({ components: [] }, 50), null);
});
