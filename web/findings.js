// Ready-made findings: a fixed set of checks over a period's Days, each a plain comparison with a next step.
// They describe the record and never explain it. No DOM, so it is tested with `node --test`.
import { addDays, capOf, used } from "./model.js";
import { planComparison } from "./planner-model.js";
import { energyAmount } from "./energy-theme.js";
import { patchSettings } from "./util.js";

export const MIN_DAYS = 5; // each side of a comparison needs this many days before it is shown

const bad = (d) => d.status === "amber" || d.status === "red";
const over = (S) => (d) => d.entries.length > 0 && used(d) > capOf(d, S);
const rate = (list, test) => list.filter(test).length / list.length;
const WEEKDAY = (locale, index) =>
  new Date(Date.UTC(2024, 0, 7 + index)).toLocaleDateString(locale || undefined, {
    weekday: "long",
    timeZone: "UTC",
  });

// Matching days against the rest, or null when either side is too small to say anything.
function compare(pool, match, test) {
  const yes = pool.filter(match),
    no = pool.filter((d) => !match(d));
  if (yes.length < MIN_DAYS || no.length < MIN_DAYS) return null;
  const a = yes.filter(test).length,
    b = no.filter(test).length;
  return { a, n: yes.length, b, m: no.length, strength: a / yes.length - b / no.length };
}

// `days` are the period's readable Days (as historyInsights returns them). Today is left out: it isn't over.
// Comparisons come first, the larger difference first; then the counts that are not comparisons.
export function findings(days, docs, S, today, theme = "points") {
  const past = days.filter((d) => d.date < today),
    checked = past.filter((d) => d.status),
    logged = past.filter((d) => d.entries.length),
    isOver = over(S),
    tomorrow = addDays(today, 1),
    out = [];

  const sleep = compare(checked, (d) => d.poorSleep, bad);
  if (sleep)
    out.push({
      id: "sleep",
      key: "sleep",
      lens: "sleep",
      ...sleep,
      title: `${sleep.a} of ${sleep.n} days with Poor sleep were Amber or Red`,
      say: `On other checked-in days, ${sleep.b} of ${sleep.m}.`,
      step: ["See these days on the Dashboard", "dashboard:sleep"],
    });

  // The activity whose days went over Allowance most often, against days without it.
  const names = [
    ...new Set(logged.flatMap((d) => d.entries.filter((e) => e.c > 0).map((e) => e.a))),
  ];
  const activity = names
    .filter(Boolean)
    .map((name) => ({
      name,
      r: compare(logged, (d) => d.entries.some((e) => e.a === name), isOver),
    }))
    .filter((x) => x.r && x.r.strength > 0)
    .sort((x, y) => y.r.strength - x.r.strength || x.name.localeCompare(y.name))[0];
  if (activity)
    out.push({
      id: "activity",
      key: "activity:" + activity.name,
      lens: activity.name,
      ...activity.r,
      title: `${activity.r.a} of ${activity.r.n} days with ${activity.name} went over their Allowance`,
      say: `On logged days without it, ${activity.r.b} of ${activity.r.m}.`,
      step: ["See these days on the Dashboard", "dashboard:" + activity.name],
    });

  // The day after two days in a row over Allowance, against other checked-in days.
  const byDate = new Map(past.map((d) => [d.date, d]));
  const afterRun = (d) => {
    const one = byDate.get(addDays(d.date, -1)),
      two = byDate.get(addDays(d.date, -2));
    return !!one && !!two && isOver(one) && isOver(two);
  };
  const runs = compare(checked, afterRun, bad);
  if (runs)
    out.push({
      id: "runs",
      key: "runs",
      ...runs,
      title: `${runs.a} of ${runs.n} days after two days over Allowance were Amber or Red`,
      say: `On other checked-in days, ${runs.b} of ${runs.m}.`,
      step: ["Open tomorrow's Plan", "plan:" + tomorrow],
    });

  // The weekday most often Amber or Red, once every weekday has 4 Check-ins.
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    checked.filter((d) => new Date(d.date + "T12:00:00Z").getUTCDay() === i),
  );
  if (weekdays.every((w) => w.length >= 4)) {
    const index = weekdays
      .map((w, i) => i)
      .sort((x, y) => rate(weekdays[y], bad) - rate(weekdays[x], bad) || x - y)[0];
    const r = compare(checked, (d) => new Date(d.date + "T12:00:00Z").getUTCDay() === index, bad);
    if (r && r.strength > 0) {
      const name = WEEKDAY(S.locale, index),
        ahead = (index - new Date(today + "T12:00:00Z").getUTCDay() + 7) % 7 || 7;
      out.push({
        id: "weekday",
        key: "weekday:" + index,
        ...r,
        title: `${r.a} of ${r.n} ${name}s were Amber or Red`,
        say: `On other days of the week, ${r.b} of ${r.m}.`,
        step: [`Plan next ${name}`, "plan:" + addDays(today, ahead)],
      });
    }
  }
  out.sort((x, y) => y.strength - x.strength);

  // Planned against logged cost for Done entries.
  const plans = past
    .map((d) => planComparison(docs, d.date))
    .filter((p) => p && p.completed)
    .reduce(
      (t, p) => ({
        completed: t.completed + p.completed,
        estimated: t.estimated + p.estimated,
        actual: t.actual + p.actual,
      }),
      { completed: 0, estimated: 0, actual: 0 },
    );
  if (plans.completed >= MIN_DAYS)
    out.push({
      id: "plans",
      key: "plans",
      strength: 0,
      title:
        plans.actual === plans.estimated
          ? `Done entries cost what you planned`
          : `Done entries cost ${energyAmount(Math.abs(plans.actual - plans.estimated), theme)} ${plans.actual > plans.estimated ? "more" : "less"} than planned`,
      say: `${plans.completed} Done entries were planned at ${plans.estimated} and logged at ${plans.actual}.`,
      step: ["Review your activity costs", "settings:set-acts"],
    });

  // The Recovery that gave the most back.
  const given = new Map();
  for (const d of past)
    for (const e of d.entries)
      if (e.c < 0 && e.a) {
        const g = given.get(e.a) || { count: 0, total: 0 };
        g.count++;
        g.total -= e.c;
        given.set(e.a, g);
      }
  const top = [...given].sort((x, y) => y[1].total - x[1].total || x[0].localeCompare(y[0]))[0];
  if (top && top[1].count >= MIN_DAYS)
    out.push({
      id: "recovery",
      key: "recovery:" + top[0],
      strength: 0,
      title: `${top[0]} gave back ${energyAmount(top[1].total, theme)} over ${top[1].count} entries`,
      say: `Your most-used Recovery in this period.`,
      step: ["Add a Recovery to tomorrow's Plan", "plan:" + tomorrow],
    });
  return out;
}

// Where a finding's next step goes: "plan:<date>", "dashboard:<filter>", "settings:<section>" or a tab name.
export function followStep(ctx, go) {
  const [where, ...rest] = go.split(":"),
    arg = rest.join(":"); // an activity name may itself hold a colon
  if (where === "plan") ctx.openPlan(arg);
  else if (where === "today")
    ctx.openDay(ctx.today()); // not the past day Today may still be showing
  else if (where === "dashboard") ctx.openLens(arg);
  else if (where === "settings") ctx.editSettings(arg);
  else ctx.go(where);
}

// The person's answers, kept in their settings as { [finding key]: "useful" | "hidden" }.
// Hidden findings are set aside (and can be brought back); useful ones come first, otherwise in their own order.
export function arrange(list, feedback) {
  const fb = feedback && typeof feedback === "object" && !Array.isArray(feedback) ? feedback : {};
  return {
    shown: list
      .filter((f) => fb[f.key] !== "hidden")
      .sort((a, b) => (fb[b.key] === "useful") - (fb[a.key] === "useful")),
    hidden: list.filter((f) => fb[f.key] === "hidden"),
  };
}
// The Dashboard filter a finding belongs to, and back.
export const lensKey = (lens) =>
  lens === "sleep"
    ? "sleep"
    : ["over", "episodes", "all"].includes(lens)
      ? null
      : "activity:" + lens;

// Record "useful" or "hidden" for a finding; "" takes the answer back.
export function setFeedback(ctx, key, value) {
  const { [key]: _old, ...rest } = ctx.store.view("settings")?.findingFeedback || {};
  return patchSettings(ctx, "findingFeedback", value ? { ...rest, [key]: value } : rest);
}
