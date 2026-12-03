import test from "node:test";
import assert from "node:assert/strict";
import { addDays, normaliseSettings } from "../web/model.js";
import { planId } from "../web/planner-model.js";
import {
  todayAnswer,
  aheadAnswer,
  recordGrid,
  finding,
  firstLens,
  MIN_DAYS,
} from "../web/dashboard-model.js";

const S = normaliseSettings({}); // Budget 10, amber −3, poor sleep −3
const today = "2026-11-19"; // a Thursday
const entry = (a, c) => ({ id: a + c, a, c });

test("today holds the Plan's pending entries aside, as Today does", () => {
  const docs = {
    [`d-${today}`]: { status: "amber", statusPenalty: 3, entries: [entry("Shower", 2)] },
    [planId(today)]: {
      entries: [
        { id: "shop", a: "Food shop", c: 4 },
        { id: "cook", a: "Cook dinner", c: 4 },
        { id: "nap", a: "Nap", c: -2 },
      ],
    },
  };
  const t = todayAnswer(docs, S, today);
  assert.equal(t.checkedIn, true);
  assert.equal(t.allowance, 7);
  assert.equal(t.spent, 2);
  assert.equal(t.committed, 8);
  assert.equal(t.remaining, -3);
  assert.equal(t.shortfall, 3);
  assert.equal(t.recovery, 2);
  assert.equal(t.pending, 3);
  assert.equal(todayAnswer({}, S, today).checkedIn, false);
});

test("the days ahead use their Plan's Allowance, or the Budget", () => {
  const docs = {
    [planId(addDays(today, 1))]: { allowance: 8, entries: [{ id: "a", a: "GP", c: 3 }] },
  };
  const [fri, sat, sun] = aheadAnswer(docs, S, today);
  assert.deepEqual([fri.date, fri.allowance, fri.committed, fri.free], ["2026-11-20", 8, 3, 5]);
  assert.deepEqual([sat.free, sat.planned, sun.date], [10, 0, "2026-11-22"]);
});

// n days back from yesterday, each with the given fields.
const history = (n, make) =>
  Object.fromEntries(
    Array.from({ length: n }, (_, i) => {
      const date = addDays(today, -1 - i);
      return [`d-${date}`, make(i, date)];
    }),
  );

test("the grid is 12 whole weeks, Monday first, and leaves days with no Check-in blank", () => {
  const g = recordGrid({}, S, today);
  assert.equal(g.cells.length, 7 * 12 - 3); // Friday to Sunday of this week are still to come
  assert.equal(g.from, "2026-08-31");
  assert.equal(g.to, "2026-11-22");
  assert.equal(g.cells.at(-1).today, true);
  assert.ok(g.cells.every((c) => !c.status && !c.logged));
  // Nothing recorded is not enough to say anything.
  assert.equal(finding(g, "all").thin, true);
  assert.equal(firstLens(g), "all");
});

test("poor sleep is compared with other checked-in days, and needs enough of each", () => {
  // 6 poor-sleep days (5 amber), 6 other days (1 amber); 2 more days have no check-in and are left out.
  const docs = history(14, (i) =>
    i >= 12
      ? { poorSleep: i === 12 }
      : { status: (i < 6 ? i < 5 : i === 6) ? "amber" : "green", poorSleep: i < 6 },
  );
  const g = recordGrid(docs, S, today),
    f = finding(g, "sleep");
  assert.equal(f.thin, false);
  assert.equal(f.figure, "5 of 6");
  assert.match(f.say, /other checked-in days, 1 of 6\. A pattern in your record, not a cause\./);
  assert.equal(g.cells.filter(f.match).length, 7); // the day with no check-in still lights on the grid
  assert.equal(firstLens(g), "sleep");
  // One fewer poor-sleep day than the minimum is too few.
  const few = history(MIN_DAYS - 1 + 6, (i) => ({ status: "green", poorSleep: i < MIN_DAYS - 1 }));
  assert.equal(finding(recordGrid(few, S, today), "sleep").thin, true);
});

test("an activity is compared on days with activities logged, by days over Allowance", () => {
  const docs = history(12, (i) => ({
    status: "green",
    entries: i < 6 ? [entry("Cook dinner", i < 4 ? 12 : 1)] : [entry("Shower", i === 6 ? 11 : 2)],
  }));
  const g = recordGrid(docs, S, today);
  assert.deepEqual(g.activities, ["Cook dinner", "Shower"]);
  const f = finding(g, "Cook dinner");
  assert.equal(f.figure, "4 of 6");
  assert.match(f.say, /days without it, 1 of 6\./);
  const over = finding(g, "over");
  assert.equal(over.figure, "5 of 12");
  assert.match(over.say, /^5 in the last 6 weeks, 0 in the 6 before\.$/);
});

test("episodes count on the day they were recorded, and today is never in a comparison", () => {
  const docs = {
    "e-1": { when: `${addDays(today, -2)}T09:00`, symptoms: ["Headache"] },
    "e-2": { when: `${addDays(today, -2)}T15:00`, symptoms: ["Nausea"] },
    [`d-${addDays(today, -2)}`]: { status: "red" },
    [`d-${today}`]: { status: "red" },
  };
  const g = recordGrid(docs, S, today),
    f = finding(g, "episodes");
  assert.equal(f.figure, "2");
  assert.equal(f.say, "2 of 2 were recorded on an Amber or Red day.");
  assert.equal(finding(g, "all").count, 1);
});
