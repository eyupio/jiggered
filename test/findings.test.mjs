import test from "node:test";
import assert from "node:assert/strict";
import { addDays, listDays, normaliseSettings } from "../web/model.js";
import { planId, plannedEntryId } from "../web/planner-model.js";
import { findings } from "../web/findings.js";

const S = normaliseSettings({}); // Budget 10
const today = "2026-11-19"; // a Thursday
const back = (i) => addDays(today, -1 - i);
const docsOf = (n, make) =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [`d-${back(i)}`, make(i, back(i))]));
const run = (docs) => findings(listDays(docs), docs, S, today);
const byId = (list, id) => list.find((f) => f.id === id);

test("nothing is said without enough days on each side", () => {
  assert.deepEqual(run(docsOf(8, () => ({ status: "green", poorSleep: true }))), []);
});

test("comparisons come strongest first, each with a next step", () => {
  // Poor sleep: 6 days, 5 amber; others: 8 days, 1 amber. Cook dinner (cost 12) is on 6 days, 5 over.
  const docs = docsOf(14, (i) => ({
    status: (i < 6 ? i < 5 : i === 6) ? "amber" : "green",
    poorSleep: i < 6,
    entries:
      i >= 6 && i < 12
        ? [{ id: "c" + i, a: "Cook dinner", c: i === 11 ? 2 : 12 }]
        : [{ id: "s" + i, a: "Shower", c: 2 }],
  }));
  const list = run(docs);
  const sleep = byId(list, "sleep"),
    cook = byId(list, "activity");
  assert.equal(sleep.title, "5 of 6 days with Poor sleep were Amber or Red");
  assert.equal(sleep.say, "On other checked-in days, 1 of 8.");
  assert.deepEqual(sleep.step, ["See these days on the Dashboard", "dashboard:sleep"]);
  assert.equal(cook.lens, "Cook dinner");
  assert.equal(cook.title, "5 of 6 days with Cook dinner went over their Allowance");
  assert.equal(cook.say, "On logged days without it, 0 of 8.");
  assert.ok(list.indexOf(cook) < list.indexOf(sleep), "the larger difference comes first");
  assert.ok(list.every((f) => !/because|caus/i.test(f.title + f.say)));
});

test("the day after two days over is compared with other checked-in days", () => {
  // Pairs of over days followed by a red day, repeated: every follower comes after a run.
  const docs = docsOf(30, (i) =>
    i % 3 === 0
      ? { status: "red" }
      : { status: "green", entries: [{ id: "x" + i, a: "Work", c: 15 }] },
  );
  const runs = byId(run(docs), "runs");
  assert.match(runs.title, /^\d+ of \d+ days after two days over Allowance were Amber or Red$/);
  assert.equal(runs.a, runs.n);
  assert.deepEqual(runs.step, ["Open tomorrow's Plan", "plan:2026-11-20"]);
});

test("a weekday needs 4 Check-ins on every weekday, and plans the next one", () => {
  // 5 weeks of Check-ins: Mondays red, everything else green.
  const docs = docsOf(35, (i, date) => ({
    status: new Date(date + "T12:00:00Z").getUTCDay() === 1 ? "red" : "green",
  }));
  const w = byId(run(docs), "weekday");
  assert.equal(w.title, "5 of 5 Mondays were Amber or Red");
  assert.deepEqual(w.step, ["Plan next Monday", "plan:2026-11-23"]);
  assert.equal(byId(run(docsOf(20, () => ({ status: "red" }))), "weekday"), undefined);
});

test("plan accuracy and the top Recovery are counts, after the comparisons", () => {
  const docs = docsOf(6, (i, date) => ({
    entries: [
      { id: plannedEntryId(date, "shop"), a: "Food shop", c: 4 },
      { id: "n" + i, a: "Nap", c: -2 },
    ],
  }));
  for (let i = 0; i < 6; i++)
    docs[planId(back(i))] = { entries: [{ id: "shop", a: "Food shop", c: 3 }] };
  const list = run(docs);
  assert.equal(byId(list, "plans").title, "Done entries cost 6 points more than planned");
  assert.equal(byId(list, "plans").say, "6 Done entries were planned at 18 and logged at 24.");
  assert.equal(byId(list, "recovery").title, "Nap gave back 12 points over 6 entries");
});

test("hidden findings are set aside and useful ones come first", async () => {
  const { arrange, lensKey } = await import("../web/findings.js");
  const list = [{ key: "a" }, { key: "b" }, { key: "c" }];
  const { shown, hidden } = arrange(list, { b: "hidden", c: "useful" });
  assert.deepEqual(
    shown.map((f) => f.key),
    ["c", "a"],
  );
  assert.deepEqual(
    hidden.map((f) => f.key),
    ["b"],
  );
  assert.deepEqual(
    arrange(list, "nonsense").shown.map((f) => f.key),
    ["a", "b", "c"],
  );
  assert.deepEqual(
    [lensKey("sleep"), lensKey("over"), lensKey("Cook dinner")],
    ["sleep", null, "activity:Cook dinner"],
  );
});

test("saved reports are checked when read", async () => {
  const { savedReports } = await import("../web/history-model.js");
  const [r, ...rest] = savedReports({
    r1: {
      name: "  Before my GP appointment ",
      range: "custom",
      from: "2026-10-01",
      to: "nope",
      status: "blue",
      query: "shop",
    },
    r2: { name: "" },
    r3: "junk",
  });
  assert.equal(rest.length, 0);
  assert.deepEqual(r, {
    id: "r1",
    name: "Before my GP appointment",
    range: "custom",
    from: "2026-10-01",
    to: "",
    status: "",
    symptom: "",
    ongoing: false,
    query: "shop",
    summary: {
      discuss: "",
      notes: false,
      medication: false,
      activities: false,
      focus: false,
      findings: true,
    },
  });
  const kept = savedReports({
    x: { name: "GP", summary: { discuss: " Ask about mornings ", notes: true, findings: false } },
  })[0].summary;
  assert.deepEqual(
    [kept.discuss, kept.notes, kept.findings, kept.medication],
    ["Ask about mornings", true, false, false],
  );
  assert.equal(savedReports({ x: { name: "A", range: "999" } })[0].range, "30");
  assert.deepEqual(savedReports(null), []);
  assert.deepEqual(savedReports([{ id: "a", name: "A" }]), []);
});
