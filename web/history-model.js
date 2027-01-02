// Pure history analytics. Calendar gaps stay gaps; points use each day's recorded allowance.
import {
  addDays,
  listDays,
  listEpisodes,
  episodeWhen,
  isEpisodeId,
  selectHistoryFrom,
  used,
  capOf,
  activityDays,
  averageNet,
} from "./model.js";

export const HISTORY_RANGES = [
  ["7", "7 days"],
  ["30", "30 days"],
  ["90", "90 days"],
  ["180", "180 days"],
  ["365", "365 days"],
  ["all", "All time"],
];
const DAY = 86400000;
const ordinal = (key) => Date.parse(key + "T12:00:00Z") / DAY;
const validDates = new Map(); // a few thousand distinct dates are checked again and again; each is worked out once
const checkDate = (key) =>
  /^\d{4}-\d{2}-\d{2}$/.test(key || "") &&
  Number(key.slice(0, 4)) >= 1000 &&
  addDays(key, 0) === key;
export const validDate = (key) => {
  if (typeof key !== "string") return checkDate(key);
  let ok = validDates.get(key);
  if (ok === undefined) {
    ok = checkDate(key);
    if (validDates.size < 50000) validDates.set(key, ok);
  }
  return ok;
};
export function appointmentStart(episode) {
  const onset = episode.when?.slice(0, 10);
  return validDate(onset) ? onset : episodeWhen(episode).slice(0, 10);
}

export function appointmentEpisodes(episodes, filters, from, to) {
  const matching = selectHistoryFrom([], episodes, { ...filters, from: "", to: "" }).episodes;
  return matching.filter(([, episode]) => {
    const start = appointmentStart(episode);
    const capture = episode.capturedLocal?.slice(0, 10);
    const end = episode.endedAt?.slice(0, 10);
    const inPeriod = (date) => validDate(date) && date >= from && date <= to;
    if ([start, capture, end].some(inPeriod)) return true;
    if (!validDate(start) || start > to) return false;
    if (validDate(end)) return end >= from;
    return episode.duration === "Still going" && !episode.endedAt;
  });
}

function appointmentDates(episode) {
  return [episode.when, episode.capturedLocal, episode.endedAt]
    .map((time) => time?.slice(0, 10))
    .filter(validDate);
}

export function appointmentRangeStart(episodes, from) {
  for (const [, episode] of episodes)
    for (const date of appointmentDates(episode)) if (date < from) from = date;
  return from;
}

export function appointmentCounts({ from, to, days, episodes }) {
  const observed = new Set();
  for (const episode of episodes)
    for (const date of appointmentDates(episode))
      if (date >= from && date <= to) observed.add(date);
  const symptomFree = new Set(
    days.filter((day) => day.symptomFree === true).map((day) => day.date),
  );
  return {
    observed: observed.size,
    symptomFree: symptomFree.size,
    unknown: ordinal(to) - ordinal(from) + 1 - new Set([...observed, ...symptomFree]).size,
  };
}

const round = (n) => Math.round(n * 10) / 10;
const average = (values) =>
  values.length ? round(values.reduce((s, n) => s + n, 0) / values.length) : null;
const spent = (d) => d.entries.reduce((n, e) => n + Math.max(0, e.c), 0);
const recovery = (d) => d.entries.reduce((n, e) => n + Math.max(0, -e.c), 0);
const counts = (lists, limit = 5) => {
  const result = new Map();
  for (const list of lists)
    for (const name of new Set(list)) if (name) result.set(name, (result.get(name) || 0) + 1);
  return [...result].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
};

export function historyRange(docs, today, preset = "30", records) {
  if (preset !== "all")
    return {
      from: addDays(today, 1 - Number(HISTORY_RANGES.find(([key]) => key === preset)?.[0] || 30)),
      to: today,
    };
  const { days, episodes } = records || { days: listDays(docs), episodes: listEpisodes(docs) };
  const dates = [
    ...days.map((d) => d.date),
    ...episodes.map(([, e]) => episodeWhen(e).slice(0, 10)),
  ].filter((d) => validDate(d) && d <= today);
  return { from: dates.reduce((a, b) => (a < b ? a : b), today), to: today };
}

// A moved entry carries its history to the destination Plan. Attribute each adjustment
// to its original commitment date, including when its destination is outside the Period.
export function planAdjustments(docs) {
  const changes = [];
  for (const [id, plan] of Object.entries(docs).sort(([a], [b]) => a.localeCompare(b))) {
    if (!id.startsWith("p-") || !Array.isArray(plan?.entries)) continue;
    for (const entry of plan.entries) {
      if (!Array.isArray(entry?.adjustments)) continue;
      for (const change of entry.adjustments) {
        if (!change || !validDate(change.from) || typeof change.activity !== "string") continue;
        if (
          change.action === "keep" ||
          (change.action === "move" && validDate(change.to)) ||
          (change.action === "swap" && typeof change.alternative === "string")
        )
          changes.push(change);
      }
    }
  }
  return changes;
}

export function weeklyRecap({ from, to }, { days, episodes }, adjustments) {
  const start = [from, addDays(to, -6)].sort().at(-1);
  const episodeIds = new Set(episodes.map(([id]) => id));
  const dates = new Map();
  for (let date = start; date <= to; date = addDays(date, 1))
    dates.set(date, { date, day: null, episodes: [], adjustments: [] });
  for (const day of days) {
    const recap = dates.get(day.date);
    if (recap && (day.status || day.poorSleep || day.entries.length || day.symptomFree === true))
      recap.day = day;
  }
  for (const [id, episode] of episodes) {
    const recap = dates.get(episodeWhen(episode).slice(0, 10));
    if (recap) recap.episodes.push([id, episode]);
  }
  for (const change of adjustments) {
    const recap = dates.get(change.from);
    if (recap)
      recap.adjustments.push({
        ...change,
        linked: isEpisodeId(change.episode) && episodeIds.has(change.episode),
      });
  }
  return [...dates.values()];
}

function measure(days, episodes, S) {
  const checked = days.filter((d) => d.status),
    logged = activityDays(days);
  const statuses = Object.fromEntries(
    ["green", "amber", "red"].map((s) => [s, checked.filter((d) => d.status === s).length]),
  );
  return {
    days: days.length,
    checked: checked.length,
    logged: logged.length,
    ...statuses,
    avgUsed: averageNet(logged),
    avgAllowance: average(logged.map((d) => capOf(d, S))),
    overBudget: logged.filter((d) => used(d) > capOf(d, S)).length,
    poorSleep: days.filter((d) => d.poorSleep).length,
    episodes: episodes.length,
    spent: logged.reduce((s, d) => s + d.entries.reduce((n, e) => n + Math.max(0, e.c), 0), 0),
    recovery: logged.reduce((s, d) => s + d.entries.reduce((n, e) => n + Math.max(0, -e.c), 0), 0),
  };
}

export function historyInsights(docs, S, today, filters = {}, records) {
  const prepared = records || { days: listDays(docs), episodes: listEpisodes(docs) };
  const all = historyRange(docs, today, "all", prepared),
    from = filters.from || all.from,
    to = filters.to || today;
  if (!validDate(from) || !validDate(to) || from > to || to > today)
    return {
      error: "Choose valid dates with an end date on or after the start and no later than today.",
    };
  const span = Math.round(ordinal(to) - ordinal(from)) + 1;
  const selected = selectHistoryFrom(prepared.days, prepared.episodes, { ...filters, from, to });
  const validDay = (d) => validDate(d.date),
    validEpisode = ([, e]) => validDate(episodeWhen(e).slice(0, 10));
  selected.days = selected.days.filter(validDay);
  selected.episodes = selected.episodes.filter(validEpisode);
  const { days, episodes } = selected;
  const previousTo = addDays(from, -1),
    previousFrom = addDays(from, -span);
  const previous = selectHistoryFrom(prepared.days, prepared.episodes, {
    ...filters,
    from: previousFrom,
    to: previousTo,
  });
  const metrics = measure(days, episodes, S),
    prior = measure(previous.days.filter(validDay), previous.episodes.filter(validEpisode), S);
  // At most 60 buckets regardless of account size. Each record is visited once.
  const bucketDays = Math.ceil(span / 60),
    buckets = Array.from({ length: Math.ceil(span / bucketDays) }, (_, i) => {
      const start = addDays(from, i * bucketDays),
        end = addDays(from, Math.min(span - 1, (i + 1) * bucketDays - 1));
      return {
        from: start,
        to: end,
        days: [],
        episodes: 0,
        green: 0,
        amber: 0,
        red: 0,
        poorSleep: 0,
      };
    });
  const bucketFor = (date) => buckets[Math.floor((ordinal(date) - ordinal(from)) / bucketDays)];
  for (const d of days) {
    const b = bucketFor(d.date);
    b.days.push(d);
    if (d.status) b[d.status]++;
    if (d.poorSleep) b.poorSleep++;
  }
  for (const [, e] of episodes) bucketFor(episodeWhen(e).slice(0, 10)).episodes++;
  for (const b of buckets) {
    const logged = b.days.filter((d) => d.entries.length);
    b.avgSpent = average(logged.map(spent));
    b.avgRecovery = average(logged.map(recovery));
    b.recorded = b.days.length;
    b.avgUsed = average(logged.map(used));
    b.avgAllowance = average(logged.map((d) => capOf(d, S)));
    b.logged = logged.length;
    b.checked = b.green + b.amber + b.red;
    delete b.days;
  }
  const sleepGroup = (poor) => {
    const sample = days.filter((d) => d.status && !!d.poorSleep === poor),
      bad = sample.filter((d) => d.status !== "green").length;
    return {
      n: sample.length,
      bad,
      percent: sample.length ? Math.round((100 * bad) / sample.length) : null,
    };
  };
  const sleep = { poor: sleepGroup(true), other: sleepGroup(false) };
  const activities = new Map();
  for (const d of days)
    for (const e of d.entries) {
      if (!e.a) continue;
      const v = activities.get(e.a) || { name: e.a, count: 0, spent: 0, recovery: 0 };
      v.count++;
      v.spent += Math.max(0, e.c);
      v.recovery += Math.max(0, -e.c);
      activities.set(e.a, v);
    }
  const weekdays = Array.from({ length: 7 }, (_, i) => ({ index: i, checked: 0, bad: 0 }));
  for (const d of days.filter((d) => d.status)) {
    const w = weekdays[new Date(d.date + "T12:00:00Z").getUTCDay()];
    w.checked++;
    if (d.status !== "green") w.bad++;
  }
  return {
    from,
    to,
    span,
    bucketDays,
    buckets,
    days,
    episodes,
    metrics,
    prior,
    previousFrom,
    previousTo,
    sleep,
    weekdays,
    topSymptoms: counts(episodes.map(([, e]) => e.symptoms)),
    topTriggers: counts(episodes.map(([, e]) => e.before)),
    activities: [...activities.values()]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 6),
  };
}

// Saved reports: a named History period and filters, kept in the person's settings. A preset period stays relative
// ("the last 30 days" moves on); a custom one keeps its dates. Whatever is stored is checked here, at the read boundary.
export const REPORT_LIMIT = 20;
export const SUMMARY_CHOICES = ["notes", "medication", "activities", "focus", "findings"];
const text = (v, n) => (typeof v === "string" ? [...v.trim()].slice(0, n).join("") : "");
// Kept as { [id]: report } so two devices' saves merge report by report.
export function savedReports(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.entries(raw)
    .filter(([, r]) => r && typeof r === "object" && text(r.name, 60))
    .map(([id, r]) => ({
      id,
      name: text(r.name, 60),
      range: r.range === "custom" || HISTORY_RANGES.some(([k]) => k === r.range) ? r.range : "30",
      from: validDate(r.from) ? r.from : "",
      to: validDate(r.to) ? r.to : "",
      status: ["green", "amber", "red"].includes(r.status) ? r.status : "",
      symptom: text(r.symptom, 60),
      ongoing: r.ongoing === true,
      query: text(r.query, 200),
      // The printable Summary's choices, so a report prints as the same appointment pack each time.
      summary: {
        discuss: text(r.summary?.discuss, 2000),
        ...Object.fromEntries(
          SUMMARY_CHOICES.map((k) => [
            k,
            r.summary?.[k] === true || (k === "findings" && r.summary?.[k] !== false),
          ]),
        ),
      },
    }))
    .slice(0, REPORT_LIMIT);
}
