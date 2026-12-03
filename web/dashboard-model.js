// What the Dashboard says: today's figures, the next few Plans, and one comparison from the last 12 weeks.
// No DOM, so it is tested with `node --test`. Everything is computed from the records already on this device.
import { addDays, listDays, listEpisodes } from "./model.js";
import { forecast } from "./planner-model.js";
import { calendarWindow } from "./history-matrix.js";

export const WEEKS = 12;
export const MIN_DAYS = 5; // a comparison needs this many days on each side before it is shown
export const LENSES = ["sleep", "over", "episodes", "all"];

// Today: what is left once the Plan's pending entries are held aside (Remaining, as Today shows it).
export function todayAnswer(docs, S, today) {
  const f = forecast(docs, today, S);
  return {
    checkedIn: !!f.day.status,
    allowance: f.allowance,
    spent: f.allowance - f.remaining,
    remaining: f.afterWork,
    committed: f.committed,
    recovery: f.recovery,
    projected: f.projected,
    shortfall: f.shortfall,
    pending: f.pending.length,
  };
}

// The next `n` days after today. A future date has no Day yet, so its Allowance is its Plan's, or the Budget.
export function aheadAnswer(docs, S, today, n = 3) {
  return Array.from({ length: n }, (_, i) => {
    const date = addDays(today, i + 1),
      f = forecast(docs, date, S);
    return {
      date,
      allowance: f.allowance,
      committed: f.committed,
      recovery: f.recovery,
      free: f.afterWork,
      planned: f.pending.length,
    };
  });
}

// 12 whole weeks, Monday to Sunday, ending with this week. Days after today are left blank.
export function recordGrid(docs, S, today) {
  const dow = (new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7,
    from = addDays(today, -dow - 7 * (WEEKS - 1)),
    days = listDays(docs).filter((d) => d.date >= from && d.date <= today),
    episodes = listEpisodes(docs),
    win = calendarWindow({ from, to: today, days, episodes }, S, today, 7 * WEEKS);
  const cells = win.cells.map((c) => ({
    ...c,
    over: c.net !== null && c.net > c.allowance,
    names: new Set((c.day?.entries || []).map((e) => e.a).filter(Boolean)),
    today: c.date === today,
  }));
  // The person's own activities, most logged first, for the activity filter.
  const counts = new Map();
  for (const c of cells) for (const a of c.names) counts.set(a, (counts.get(a) || 0) + 1);
  const activities = [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([a]) => a);
  return { from, to: addDays(from, 7 * WEEKS - 1), cells, activities };
}

const bad = (c) => c.status === "amber" || c.status === "red";
const of = (a, b) => `${a} of ${b}`;
const NOT_A_CAUSE = "A pattern in your record, not a cause.";

// One filter's comparison. `match` says which grid days it lights; `thin` means too few days to say anything yet.
// Today is left out of every count: it isn't over.
export function finding(grid, lens) {
  const past = grid.cells.filter((c) => !c.today),
    checked = past.filter((c) => c.status),
    logged = past.filter((c) => c.activity);
  const compare = (match, pool, test, figureUnit, otherwise) => {
    const yes = pool.filter(match),
      no = pool.filter((c) => !match(c));
    const thin = yes.length < MIN_DAYS || no.length < MIN_DAYS;
    return {
      match,
      thin,
      count: yes.length,
      figure: of(yes.filter(test).length, yes.length),
      unit: figureUnit,
      say: `${otherwise} ${of(no.filter(test).length, no.length)}. ${NOT_A_CAUSE}`,
    };
  };
  if (lens === "sleep")
    return compare(
      (c) => c.poorSleep,
      checked,
      bad,
      "days with Poor sleep were Amber or Red",
      "On other checked-in days,",
    );
  if (lens === "over") {
    const over = logged.filter((c) => c.over),
      half = addDays(grid.from, 7 * (WEEKS / 2));
    return {
      match: (c) => c.over,
      thin: logged.length < MIN_DAYS,
      count: logged.length,
      figure: of(over.length, logged.length),
      unit: "days with activities logged went over their Allowance",
      say: `${over.filter((c) => c.date >= half).length} in the last 6 weeks, ${over.filter((c) => c.date < half).length} in the 6 before.`,
    };
  }
  if (lens === "episodes") {
    const days = grid.cells.filter((c) => c.episodes),
      started = days.reduce((n, c) => n + c.episodes, 0),
      onBad = days.filter(bad).reduce((n, c) => n + c.episodes, 0);
    return {
      match: (c) => c.episodes > 0,
      thin: false,
      count: started,
      figure: String(started),
      // A Capture with no known onset counts on the day it was recorded, so this says recorded, not started.
      unit: started === 1 ? "Episode recorded in 12 weeks" : "Episodes recorded in 12 weeks",
      say: started
        ? `${of(onBad, started)} were recorded on an Amber or Red day.`
        : "None recorded in these 12 weeks.",
    };
  }
  if (lens === "all")
    return {
      match: () => true,
      thin: checked.length < MIN_DAYS,
      count: checked.length,
      figure: of(checked.filter(bad).length, checked.length),
      unit: "checked-in days were Amber or Red",
      say: `${checked.length - checked.filter(bad).length} were Green. ${past.length - checked.length} days have no Check-in and are left out.`,
    };
  // Any other lens is the name of an activity.
  return compare(
    (c) => c.names.has(lens),
    logged,
    (c) => c.over,
    `days with ${lens} went over their Allowance`,
    "On days without it,",
  );
}

// The filter a Dashboard opens on: the first with enough days, or All days.
export function firstLens(grid) {
  return LENSES.find((l) => l !== "episodes" && !finding(grid, l).thin) || "all";
}
