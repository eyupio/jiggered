import test from "node:test";
import assert from "node:assert/strict";
import {
  appointmentCounts,
  appointmentEpisodes,
  appointmentRangeStart,
  historyRange,
  historyInsights,
  validDate,
  planAdjustments,
  weeklyRecap,
} from "../web/history-model.js";
import { chartMarkup, bucketDescription } from "../web/history-charts.js";
import { DEFAULTS, addDays, applyOp, operationConflicts } from "../web/model.js";
import * as model from "../web/model.js";
import { normaliseProfile, profileInitials } from "../web/profile.js";
import {
  calendarWindow,
  calendarPaint,
  describeCalendarDay,
  matrixLayout,
  summariseCalendarDay,
} from "../web/history-matrix.js";
const day = (status, entries = [], extra = {}) => ({ status, entries, budget: 10, ...extra });
const activity = (a, c) => ({ a, c });
const episode = (when, symptoms = [], before = []) => ({
  when,
  symptoms,
  before,
  duration: "Under 15 min",
});

test("appointment summaries include overlapping episodes without inventing dates", () => {
  const episodes = [
    ["e-1", { when: "2026-11-16T09:00", duration: "Still going", symptoms: ["Light"] }],
    ["e-2", { when: "2026-11-15T09:00", endedAt: "2026-11-18T10:00", symptoms: ["Light"] }],
    ["e-3", { when: "2026-11-15T09:00", duration: "Over a day", symptoms: ["Light"] }],
    ["e-4", { when: "2026-11-19T09:00", duration: "Still going", symptoms: ["Light"] }],
    ["e-5", { when: "2026-11-15T09:00", endedAt: "2026-11-17T23:59", symptoms: ["Light"] }],
    ["e-6", { when: "2026-11-15T09:00", endedAt: "2026-11-19T10:00", symptoms: ["Speech"] }],
  ];
  const from = "2026-11-18";
  const to = from;
  const selected = appointmentEpisodes(episodes, { symptom: "Light" }, from, to);
  assert.deepEqual(
    selected.map(([id]) => id),
    ["e-1", "e-2"],
  );
  assert.deepEqual(
    appointmentEpisodes(episodes, { ongoing: true, symptom: "Light" }, from, to).map(([id]) => id),
    ["e-1"],
  );
  assert.deepEqual(appointmentCounts({ from, to, days: [], episodes: [selected[0][1]] }), {
    observed: 0,
    symptomFree: 0,
    unknown: 1,
  });
});

test("the all-time appointment period includes onset before capture without moving the History range", () => {
  const record = {
    ...episode("2026-11-15T09:00", ["Light"]),
    capturedLocal: "2026-11-17T11:00",
    endedAt: "2026-11-18T14:00",
  };
  const docs = { "e-1": record };
  const to = "2026-11-18";
  const history = historyInsights(docs, DEFAULTS, to);
  assert.equal(history.from, "2026-11-17");
  assert.deepEqual(
    history.episodes.map(([id]) => id),
    ["e-1"],
  );
  const from = appointmentRangeStart(history.episodes, history.from);
  assert.equal(from, "2026-11-15");
  assert.deepEqual(appointmentCounts({ from, to, days: [], episodes: [record] }), {
    observed: 3,
    symptomFree: 0,
    unknown: 1,
  });
});

test("appointment summary counts observed dates without filling gaps between observations", () => {
  assert.deepEqual(
    appointmentCounts({
      from: "2026-11-15",
      to: "2026-11-21",
      days: [{ date: "2026-11-19", symptomFree: true }, { date: "2026-11-20" }],
      episodes: [
        {
          when: "2026-11-16T09:00",
          capturedLocal: "2026-11-17T11:00",
          endedAt: "2026-11-18T14:00",
          recoveredAt: "2026-11-20T12:00",
        },
      ],
    }),
    { observed: 3, symptomFree: 1, unknown: 3 },
  );
});

test("history keeps unlogged gaps, recovery below zero and stamped historical allowances", () => {
  const docs = {
    "d-2026-09-28": day("amber", [activity("Work", 8), activity("Rest", -2)], {
      budget: 12,
      poorSleep: true,
      sleepPenalty: 2,
      statusPenalty: 3,
    }),
    "d-2026-09-29": day("green"),
    "d-2026-10-01": day("red", [activity("Rest", -4)]),
    "e-1": episode("2026-09-30T23:50", ["Fatigue"]),
  };
  const d = historyInsights(docs, { ...DEFAULTS, budget: 30 }, "2026-10-01", {
    from: "2026-09-28",
  });
  assert.equal(d.metrics.avgUsed, 1);
  assert.equal(d.metrics.avgAllowance, 8.5);
  assert.equal(d.metrics.spent, 8);
  assert.equal(d.metrics.recovery, 6);
  assert.equal(d.metrics.checked, 3);
  assert.deepEqual(
    d.buckets.map((b) => b.avgUsed),
    [6, null, null, -4],
  );
  assert.equal(d.buckets[0].avgAllowance, 7);
  assert.equal(d.buckets[2].episodes, 1);
  assert.equal(d.metrics.overBudget, 0);
  assert.match(bucketDescription(d.buckets[1], "en-GB"), /No activity points recorded/);
});

test("one filtered interval drives metrics, rankings, episode counts and comparison", () => {
  const docs = {
    "d-2026-10-01": day("red", [activity("Work", 3)]),
    "d-2026-09-30": day("green", [activity("Walk", -1)]),
    "d-2026-09-29": day("red", [activity("Work", 6)]),
    "e-1": episode("2026-10-01T09:00", ["Fatigue", "Fatigue"], ["Poor sleep", "Poor sleep"]),
    "e-2": episode("2026-09-30T10:00", ["Headache"]),
    "e-3": episode("2026-10-02T10:00", ["Fatigue"]),
  };
  const untouched = structuredClone(docs);
  const d = historyInsights(docs, DEFAULTS, "2026-10-01", {
    from: "2026-09-30",
    to: "2026-10-01",
    status: "red",
    symptom: "Fatigue",
  });
  assert.equal(d.metrics.checked, 1);
  assert.equal(d.metrics.episodes, 1);
  assert.equal(d.prior.checked, 1);
  assert.equal(d.prior.avgUsed, 6);
  assert.deepEqual(d.topSymptoms, [["Fatigue", 1]]);
  assert.deepEqual(d.topTriggers, [["Poor sleep", 1]]);
  assert.deepEqual(
    d.activities.map((a) => a.name),
    ["Work"],
  );
  assert.deepEqual(docs, untouched);
});

test("large histories have at most 60 buckets and preserve counts and averages", () => {
  const docs = {};
  for (let i = 0; i < 10000; i++) {
    const date = addDays("1999-01-01", i);
    docs["d-" + date] = day(i % 2 ? "red" : "green", [activity("Work", i % 3)]);
    docs["e-" + i] = episode(date + "T08:00", ["Fatigue"]);
  }
  const d = historyInsights(docs, DEFAULTS, "2026-10-01");
  assert.ok(d.buckets.length <= 60);
  assert.equal(d.metrics.checked, 10000);
  assert.equal(d.metrics.episodes, 10000);
  assert.equal(
    d.buckets.reduce((n, b) => n + b.checked, 0),
    10000,
  );
  assert.equal(
    d.buckets.reduce((n, b) => n + b.episodes, 0),
    10000,
  );
  assert.ok(d.buckets.every((b) => b.avgUsed === null || Number.isFinite(b.avgUsed)));
});

test("history derives each record list once and reuses prepared records", () => {
  const docs = {
    "d-2026-09-29": day("green", [activity("Walk", -1)]),
    "d-2026-09-30": day("amber", [activity("Work", 3)]),
    "d-2026-10-01": day("red"),
    "e-1": episode("2026-09-30T10:00", ["Headache"]),
    "e-2": episode("2026-10-01T11:00", ["Fatigue"], ["Poor sleep"]),
  };
  const filters = { from: "2026-09-29" };
  let enumerations = 0;
  const counted = new Proxy(docs, {
    ownKeys(target) {
      enumerations++;
      return Reflect.ownKeys(target);
    },
  });
  const expected = historyInsights(docs, DEFAULTS, "2026-10-01", filters);
  const derived = historyInsights(counted, DEFAULTS, "2026-10-01", filters);
  assert.equal(enumerations, 2, "one pass for Days and one for Episodes");
  assert.deepEqual(derived, expected);

  const prepared = {
    days: model.listDays(docs),
    episodes: model.listEpisodes(docs),
  };
  const daysBefore = prepared.days.slice(),
    episodesBefore = prepared.episodes.slice();
  enumerations = 0;
  const reused = historyInsights(counted, DEFAULTS, "2026-10-01", filters, prepared);
  assert.equal(enumerations, 0, "prepared records are used instead of reading docs");
  assert.deepEqual(reused, expected);
  assert.deepEqual(prepared.days, daysBefore, "prepared Days were not reordered or changed");
  assert.deepEqual(
    prepared.episodes,
    episodesBefore,
    "prepared Episodes were not reordered or changed",
  );
});

test("empty and episode-only accounts give useful ranges without fabricated activity days", () => {
  assert.deepEqual(historyRange({}, "2026-10-01", "all"), { from: "2026-10-01", to: "2026-10-01" });
  const docs = { "e-1": episode("2026-01-01T09:00"), "e-2": episode("2027-01-01T09:00") };
  const d = historyInsights(docs, DEFAULTS, "2026-10-01");
  assert.equal(d.from, "2026-01-01");
  assert.equal(d.metrics.logged, 0);
  assert.equal(d.metrics.avgUsed, null);
  assert.equal(d.metrics.episodes, 1);
  assert.deepEqual(historyRange({}, "2026-03-30", "7"), { from: "2026-03-24", to: "2026-03-30" });
});

test("invalid or reversed dates are rejected and valid calendars span DST correctly", () => {
  assert.equal(validDate("2026-02-30"), false);
  assert.equal(validDate("2024-02-29"), true);
  assert.equal(validDate("0000-01-01"), false);
  for (const filters of [
    { from: "2026-10-02" },
    { from: "2026-09-31" },
    { to: "2026-10-02" },
    { from: "invalid" },
  ])
    assert.ok(historyInsights({}, DEFAULTS, "2026-10-01", filters).error);
  assert.equal(historyInsights({}, DEFAULTS, "2026-03-31", { from: "2026-03-27" }).span, 5);
});

test("previous-period comparisons exclude invalid calendar dates and keep valid controls", () => {
  const docs = {
    "d-2026-02-26": day("green", [activity("Walk", 1)]),
    "d-2026-02-30": day("red", [activity("Work", 50)]),
    "d-2026-03-01": day("amber", [activity("Work", 3)]),
    "d-2026-03-02": day("green", [activity("Walk", 2)]),
    "d-2026-03-05": day("red", [activity("Work", 4)]),
    "e-1": episode("2026-02-28T09:00", ["Fatigue"]),
    "e-2": episode("2026-02-30T09:00", ["Invalid"]),
  };
  const untouched = structuredClone(docs);
  const d = historyInsights(docs, DEFAULTS, "2026-03-05", {
    from: "2026-03-02",
    to: "2026-03-05",
  });
  assert.equal(d.previousFrom, "2026-02-26");
  assert.equal(d.previousTo, "2026-03-01");
  assert.equal(d.prior.checked, 2);
  assert.equal(d.prior.logged, 2);
  assert.equal(d.prior.episodes, 1);
  assert.equal(d.prior.spent, 4);
  assert.equal(d.prior.avgUsed, 2);
  assert.equal(d.metrics.checked, 2);
  assert.equal(d.metrics.logged, 2);
  assert.equal(d.metrics.episodes, 0);
  assert.deepEqual(docs, untouched);
});

test("sleep samples only use checked-in days and describe the unmarked group separately", () => {
  const docs = {
    "d-2026-09-28": day("red", [], { poorSleep: true }),
    "d-2026-09-29": day(null, [], { poorSleep: true }),
    "d-2026-09-30": day("green"),
    "d-2026-10-01": day("amber"),
  };
  const d = historyInsights(docs, DEFAULTS, "2026-10-01");
  assert.deepEqual(d.sleep, {
    poor: { n: 1, bad: 1, percent: 100 },
    other: { n: 2, bad: 1, percent: 50 },
  });
});

test("SVG charts provide exact accessible alternatives and sensible empty states", () => {
  const d = historyInsights(
    { "d-2026-10-01": day("green", [activity('<img onerror="x">', 2)]) },
    DEFAULTS,
    "2026-10-01",
  );
  const energy = chartMarkup(d, "energy", "en-GB").s,
    episodes = chartMarkup(d, "episodes", "en-GB").s;
  assert.match(energy, /<title/);
  assert.match(energy, /<caption/);
  assert.match(energy, /data-inspect/);
  assert.match(energy, /View graph data/);
  assert.match(episodes, /No episodes recorded/);
  assert.ok(!energy.includes("NaN"));
  assert.ok(!energy.includes("undefined"));
});

test("calendar windows stay bounded, align Monday rows and retain gaps and episode-only days", () => {
  const d = historyInsights(
    {
      "d-2026-09-28": day("green", [activity("Rest", -2)]),
      "d-2026-09-29": day("amber"),
      "e-1": episode("2026-09-30T08:00"),
    },
    DEFAULTS,
    "2026-10-01",
    { from: "2020-01-01" },
  );
  const win = calendarWindow(d, DEFAULTS);
  assert.equal(win.cells.length, 366);
  assert.ok(win.weeks <= 54);
  assert.equal(win.from, "2025-10-01");
  const short = calendarWindow({ ...d, from: "2026-09-28" }, DEFAULTS);
  assert.equal(short.offset, 0);
  assert.equal(short.weeks, 1);
  assert.equal(short.cells[0].net, -2);
  assert.equal(short.cells[1].net, null);
  assert.equal(short.cells[2].logged, false);
  assert.equal(short.cells[2].episodes, 1);
  // "Matching" is only said when a filter is doing the matching.
  assert.match(
    describeCalendarDay(short.cells[2], "en-GB"),
    /No check-in\..*No activities logged.*1 episode recorded/,
  );
  assert.match(
    describeCalendarDay(short.cells[2], "en-GB", "points", true),
    /No matching check-in.*No activities logged.*1 matching episode/,
  );
  const older = calendarWindow(d, DEFAULTS, addDays(win.from, -1));
  assert.equal(older.to, "2025-09-30");
  assert.equal(older.cells.length, 366);
  const first = calendarWindow(d, DEFAULTS, d.from);
  assert.equal(first.cells.length, 1);
  assert.equal(first.from, d.from);
  const phone = calendarWindow(d, DEFAULTS, d.to, 91);
  assert.equal(phone.cells.length, 91);
  assert.ok(phone.weeks <= 14);
  assert.equal(phone.to, d.to);
});

test("calendar colour modes distinguish unlogged, zero-point, recovery and episode records", () => {
  const c = { status: "red", net: null, poorSleep: false, episodes: 0 };
  assert.deepEqual(calendarPaint(c, "checkin"), ["red", "R"]);
  assert.deepEqual(calendarPaint(c, "points"), ["empty", "–"]);
  assert.deepEqual(calendarPaint({ ...c, net: 0 }, "points"), ["level-1", 0]);
  assert.deepEqual(calendarPaint({ ...c, net: -3 }, "points"), ["recovery", "−"]);
  assert.deepEqual(calendarPaint({ ...c, net: 200 }, "points"), ["level-4", 200]);
  assert.deepEqual(calendarPaint(c, "sleep"), ["empty", "–"]);
  assert.deepEqual(calendarPaint({ ...c, allowance: 7 }, "remaining"), ["empty", "–"]);
  assert.deepEqual(calendarPaint({ ...c, net: 5, allowance: 7 }, "remaining"), ["amber", 2]);
  assert.deepEqual(calendarPaint({ ...c, net: 8, allowance: 7 }, "remaining"), ["red", -1]);
  assert.deepEqual(calendarPaint({ ...c, net: -2, allowance: 7 }, "remaining"), ["green", 9]);
  assert.deepEqual(calendarPaint({ ...c, poorSleep: true }, "sleep"), ["amber", "!"]);
  assert.deepEqual(calendarPaint({ ...c, episodes: 12 }, "episodes"), ["level-4", 12]);
});

test("the calendar fills its panel: a list for a week, a calendar for weeks, a heatmap beyond", () => {
  // A week or less is a row per day, wherever it falls in the calendar weeks, and on a phone too.
  for (const compact of [false, true]) {
    assert.equal(matrixLayout(1, 1, compact), "list");
    assert.equal(matrixLayout(7, 2, compact), "list");
  }
  // Up to ten weeks is a Monday-to-Sunday calendar: the 30-day period is five or six rows.
  assert.equal(matrixLayout(8, 2), "calendar");
  assert.equal(matrixLayout(30, 6), "calendar");
  assert.equal(matrixLayout(70, 10), "calendar");
  // Longer is a column per week: 90 days, 180 days and a year.
  assert.equal(matrixLayout(71, 11), "heatmap");
  assert.equal(matrixLayout(90, 14), "heatmap");
  assert.equal(matrixLayout(366, 53), "heatmap");
  // Seven columns would be narrower than a thumb on a phone, so it keeps the heatmap (six columns for a month).
  assert.equal(matrixLayout(30, 6, true), "heatmap");
  assert.equal(matrixLayout(8, 2, true), "heatmap");
});

test("a day's row in the list says what was recorded in one line", () => {
  const c = { logged: true, status: "red", net: 13, allowance: 10, poorSleep: false, episodes: 0 };
  assert.equal(summariseCalendarDay(c), "Red check-in · 13 of 10 points used");
  assert.equal(
    summariseCalendarDay({ ...c, status: "amber", poorSleep: true, episodes: 1 }),
    "Amber check-in · 13 of 10 points used · Poor sleep · 1 episode",
  );
  assert.equal(
    summariseCalendarDay({ ...c, episodes: 3 }, "spoons"),
    "Red check-in · 13 of 10 spoons used · 3 episodes",
  );
  assert.equal(
    summariseCalendarDay({ ...c, status: null, net: null }),
    "No check-in · No activities",
  );
  // A day with nothing on it, and one with only an episode.
  assert.equal(summariseCalendarDay({ logged: false, episodes: 0, net: null }), "Nothing recorded");
  assert.equal(
    summariseCalendarDay({ logged: false, status: null, episodes: 1, net: null, poorSleep: false }),
    "No check-in · No activities · 1 episode",
  );
});

test("profile preferences normalise defensively and retain Unicode names", () => {
  assert.deepEqual(normaliseProfile(), {
    todayView: "",
    weeklyReview: false,
    reviewDismissedWeek: "",
    avatar: "",
    region: "",
    displayName: "",
    focus: "",
    theme: "system",
    historyRange: "30",
    energyTheme: "points",
  });
  const p = normaliseProfile({
    displayName: "  Paul Jennings  ",
    focus: "🙂".repeat(170),
    theme: "injected",
    historyRange: "7",
  });
  assert.equal(p.displayName, "Paul Jennings");
  assert.equal([...p.focus].length, 160);
  assert.equal(p.theme, "system");
  assert.equal(p.historyRange, "7");
  assert.equal(profileInitials("Paul Jennings"), "PJ");
  assert.equal(profileInitials("🙂 Person"), "🙂P");
});

test("profile saves preserve unrelated settings; competing profile changes surface conflicts", () => {
  const original = { ...DEFAULTS, profile: normaliseProfile() },
    profile = normaliseProfile({ displayName: "Paul", theme: "dark" });
  const op = { type: "settingsPatch", arg: { profile }, before: { profile: original.profile } };
  const other = { ...original, budget: 15, activities: [activity("Custom", 0)] };
  assert.deepEqual(operationConflicts(op, other), []);
  assert.deepEqual(applyOp(op, other), { ...other, profile });
  assert.deepEqual(operationConflicts(op, { ...other, profile: { ...profile, theme: "light" } }), [
    "profile",
  ]);
  assert.deepEqual(operationConflicts(op, DEFAULTS), []);
});

// The caches must never change an answer. These compare the cached search with a plain reference implementation and
// check that an edit is seen (a changed document is a new object, so its old cached text is never reused).
test("search over cached text gives the same answers as a plain filter", () => {
  const docs = {
    "d-2026-09-30": day("green", [activity("Walk to the Café", -2), activity("Work", 3)]),
    "d-2026-09-29": day("red", [activity("Resting", -1)]),
    "d-2026-09-28": day("amber", []),
    "e-1": episode("2026-09-30T08:00", ["Headache", "Dizzy"], ["Poor sleep"]),
    "e-2": { ...episode("2026-09-29T08:00", ["Fatigue"]), notes: "Long WALK before lunch" },
    "e-3": episode("2026-09-28T08:00", [], []),
  };
  const reference = (query) => {
    const needle = query.trim().toLocaleLowerCase(),
      has = (text) => text.toLocaleLowerCase().includes(needle);
    return {
      days: Object.entries(docs)
        .filter(([k]) => k.startsWith("d-"))
        .map(([k, d]) => [k, [k.slice(2), ...d.entries.map((e) => e.a)].join(" ")])
        .filter(([, t]) => has(t))
        .map(([k]) => k.slice(2))
        .sort()
        .reverse(),
      episodes: Object.entries(docs)
        .filter(([k]) => k.startsWith("e-"))
        .filter(([, e]) => has([e.when, ...e.symptoms, ...e.before, e.notes || ""].join(" ")))
        .map(([k]) => k)
        .sort(),
    };
  };
  for (const query of [
    "",
    "  ",
    "walk",
    "WALK",
    " Walk ",
    "café",
    "cafe",
    "dizzy",
    "poor sleep",
    "2026-09-29",
    "nothing matches this",
    "ü",
  ]) {
    for (let pass = 0; pass < 2; pass++) {
      // the second pass is answered from the cache
      const got = model.selectHistory(docs, { query });
      assert.deepEqual(
        got.days.map((d) => d.date),
        reference(query).days,
        `days for "${query}" (pass ${pass})`,
      );
      assert.deepEqual(
        got.episodes.map(([id]) => id).sort(),
        reference(query).episodes,
        `episodes for "${query}" (pass ${pass})`,
      );
    }
  }
});

test("an edited document is searched by its new text, not a cached old copy", () => {
  const docs = {
    "d-2026-09-30": day("green", [activity("Gardening", 2)]),
    "e-1": episode("2026-09-30T08:00", ["Headache"]),
  };
  assert.equal(model.selectHistory(docs, { query: "gardening" }).days.length, 1);
  assert.equal(model.selectHistory(docs, { query: "tennis" }).days.length, 0);
  const edited = {
    ...docs,
    "d-2026-09-30": day("green", [activity("Tennis", 2)]),
    "e-1": { ...docs["e-1"], notes: "tennis elbow" },
  };
  assert.equal(
    model.selectHistory(edited, { query: "gardening" }).days.length,
    0,
    "the old text is gone",
  );
  assert.equal(
    model.selectHistory(edited, { query: "tennis" }).days.length,
    1,
    "the new text is found",
  );
  assert.equal(
    model.selectHistory(edited, { query: "tennis" }).episodes.length,
    1,
    "and in the episode notes",
  );
  assert.equal(
    model.selectHistory(docs, { query: "gardening" }).days.length,
    1,
    "the earlier object is unaffected",
  );
});

test("unchanged documents keep one readable copy; lists are still fresh arrays", () => {
  const stored = day("amber", [activity("Walk", -1)]);
  const docs = { "d-2026-09-30": stored, "d-2026-09-29": day("green", []) };
  const a = model.listDays(docs),
    b = model.listDays({ ...docs });
  assert.equal(a[0], b[0], "the same stored document gives the same readable copy");
  assert.notEqual(a, b, "but each call returns its own array");
  a.reverse(); // callers reorder what they are given
  assert.deepEqual(
    model.listDays(docs).map((d) => d.date),
    ["2026-09-30", "2026-09-29"],
    "reordering one result does not disturb another",
  );
  assert.deepEqual(
    model.listDays({ "d-2026-09-30": "not an object", "d-2026-09-29": null }).map((d) => d.date),
    ["2026-09-30"],
    "junk values are still read safely",
  );
});

test("date checks are the same with and without the cache", () => {
  for (const v of [
    "2026-10-01",
    "2026-02-29",
    "2024-02-29",
    "2026-13-01",
    "0999-01-01",
    "2026-1-1",
    "",
    null,
    undefined,
    5,
    "2026-10-01x",
  ]) {
    const direct =
      typeof v === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(v) &&
      Number(v.slice(0, 4)) >= 1000 &&
      model.addDays(v, 0) === v;
    assert.equal(validDate(v), !!direct, `validDate(${JSON.stringify(v)})`);
    assert.equal(validDate(v), !!direct, "and again from the cache");
  }
});

test("180-day preset includes exactly 180 calendar days", () => {
  assert.deepEqual(historyRange({}, "2026-10-02", "180"), { from: "2026-04-06", to: "2026-10-02" });
});

test("activity usage preserves recovery, zero, gaps and sleep-only records", () => {
  const d = historyInsights(
    {
      "d-2026-09-28": day("amber", [activity("Work", 8), activity("Rest", -2)], {
        poorSleep: true,
      }),
      "d-2026-09-29": day("green"),
      "d-2026-10-01": day("red", [activity("Rest", -4)]),
    },
    DEFAULTS,
    "2026-10-01",
    { from: "2026-09-28" },
  );
  assert.deepEqual(
    d.buckets.map((b) => b.avgSpent),
    [8, null, null, 0],
  );
  assert.deepEqual(
    d.buckets.map((b) => b.avgRecovery),
    [2, null, null, 4],
  );
  assert.deepEqual(
    d.buckets.map((b) => b.recorded),
    [1, 1, 0, 1],
  );
  for (const theme of ["points", "spoons"]) {
    const markup = chartMarkup(d, "combined", "en-GB", theme).s;
    assert.match(markup, /Sleep, energy &amp; morning check-ins/);
    assert.match(markup, new RegExp(`Used ${theme}`));
    assert.match(markup, /Green \/ amber \/ red/);
    assert.match(markup, /Blank sleep = no day recorded/);
    assert.match(
      bucketDescription(d.buckets[0], "en-GB", theme),
      /Used .* 8; recovered 2; Net .* 6/,
    );
    assert.doesNotMatch(markup, /NaN|undefined/);
  }
  const onlySleep = historyInsights(
    { "d-2026-10-01": day(null, [], { poorSleep: true }) },
    DEFAULTS,
    "2026-10-01",
  );
  assert.match(chartMarkup(onlySleep, "combined", "en-GB").s, /<svg/);
  assert.equal(onlySleep.buckets[0].avgSpent, null);
});

test("combined grouped dates preserve minority check-ins and sleep-only records", () => {
  const d = historyInsights(
    {
      "d-2026-01-01": day("green", [activity("Work", 10)]),
      "d-2026-01-02": day("red", [activity("Rest", -4)], { poorSleep: true }),
      "d-2026-01-03": day(null, [], { poorSleep: true }),
    },
    DEFAULTS,
    "2026-05-01",
    { from: "2026-01-01" },
  );
  assert.equal(d.bucketDays, 3);
  assert.equal(d.buckets[0].avgSpent, 5);
  assert.equal(d.buckets[0].avgRecovery, 2);
  assert.equal(d.buckets[0].avgUsed, 3);
  assert.equal(d.buckets[0].green, 1);
  assert.equal(d.buckets[0].red, 1);
  assert.equal(d.buckets[0].poorSleep, 2);
  assert.equal(d.buckets[0].recorded, 3);
});

test("calendar usage view distinguishes spending from net recovery and missing logs", () => {
  const d = historyInsights(
    { "d-2026-10-01": day("green", [activity("Work", 8), activity("Rest", -10)]) },
    DEFAULTS,
    "2026-10-02",
  );
  const cells = calendarWindow(d, DEFAULTS).cells;
  assert.equal(cells[0].spent, 8);
  assert.equal(cells[0].net, -2);
  assert.deepEqual(calendarPaint(cells[0], "used"), ["level-3", 8]);
  assert.deepEqual(calendarPaint(cells[1], "used"), ["empty", "–"]);
  assert.deepEqual(calendarPaint({ ...cells[0], spent: 0 }, "used"), ["level-1", 0]);
  assert.match(
    describeCalendarDay(cells[0], "en-GB", "spoons"),
    /8 spoons used before recovery; -2 net spoons used/,
  );
});

test("weekly recap keeps observations and recorded adjustments on their original dates", () => {
  const docs = {
    "d-2026-11-17": day(null, [], { symptomFree: true }),
    "p-2026-11-20": {
      entries: [
        {
          adjustments: [
            {
              action: "move",
              from: "2026-11-19",
              to: "2026-11-20",
              activity: "Shop",
              episode: "e-1",
            },
            { action: "keep", from: "2026-11-19", activity: "Call" },
          ],
        },
      ],
    },
    "e-1": { capturedLocal: "2026-11-19T11:00", when: "2026-11-18T22:00" },
  };
  const records = { days: model.listDays(docs), episodes: model.listEpisodes(docs) };
  const week = weeklyRecap(
    { from: "2026-11-01", to: "2026-11-19" },
    records,
    planAdjustments(docs),
  );
  assert.equal(week.length, 7);
  assert.equal(week.find(({ date }) => date === "2026-11-16").day, null);
  assert.equal(week.find(({ date }) => date === "2026-11-17").day.symptomFree, true);
  assert.deepEqual(week.at(-2).episodes, []);
  assert.equal(week.at(-1).episodes[0][0], "e-1");
  assert.deepEqual(
    week.at(-1).adjustments.map(({ activity, linked }) => [activity, linked]),
    [
      ["Shop", true],
      ["Call", false],
    ],
  );
});

test("recording a symptom-free observation replays alongside a concurrent check-in", () => {
  const op = {
    id: "d-2026-11-17",
    type: "observeSymptoms",
    arg: { symptomFree: true },
    before: {},
  };
  const checkin = day("amber");
  assert.deepEqual(operationConflicts(op, undefined), []);
  assert.deepEqual(operationConflicts(op, checkin), []);
  assert.deepEqual(applyOp(op, checkin), { ...checkin, symptomFree: true });
  assert.deepEqual(operationConflicts({ ...op, original: checkin }, undefined), ["deleted record"]);
});
