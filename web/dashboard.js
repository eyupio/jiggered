// The Dashboard tab: three plain questions, each with one figure, one sentence and one next step.
// It only reads; every action opens the tab that does the work (Today, Plan, History, Episode).
import { $, html, setHTML, fmtDay } from "./util.js";
import { setStable } from "./planner.js";
import { energyWords, energyAmount, themeOf } from "./energy-theme.js";
import { describeCalendarDay, summariseCalendarDay } from "./history-matrix.js";
import { renderOngoing } from "./episodes.js";
import { findings, followStep, arrange, lensKey, setFeedback } from "./findings.js";
import {
  todayAnswer,
  aheadAnswer,
  recordGrid,
  finding,
  firstLens,
  LENSES,
} from "./dashboard-model.js";

const LENS_NAMES = {
  sleep: "Poor sleep",
  over: "Over Allowance",
  episodes: "Episodes",
  all: "All days",
};
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
// Shared-element morphs between a card and its detail, where the browser has them.
const morph = (change) =>
  !reduce.matches && document.startViewTransition ? document.startViewTransition(change) : change();

export function init(ctx) {
  const panel = $("dashboard-panel");
  const saved = ctx.ui?.get("dashboard") || {};
  let detail = null, // "today" or "ahead" while a card is open
    lens = typeof saved.lens === "string" ? saved.lens : null,
    chosen = !!lens, // only a filter the person picked is remembered; the automatic one is worked out afresh
    picked = null, // the date of the day open under the grid
    shownFigure = 0;

  setHTML(
    panel,
    html`<div class="dash-answers" id="dash-answers"></div>
      <section class="panel dash-card dash-record" aria-labelledby="dash-record-ask">
        <h2 class="dash-ask" id="dash-record-ask">What has my record shown?</h2>
        <div class="dash-filters">
          <div class="dash-lenses" role="radiogroup" aria-label="Show days">${LENSES.map(
            (l) =>
              html`<button type="button" class="dash-lens" role="radio" data-lens="${l}" aria-checked="false" tabindex="-1">${LENS_NAMES[l]}</button>`,
          )}</div>
          <label class="dash-activity"><span class="sr-only">Days with an activity</span><select id="dash-activity"></select></label>
        </div>
        <div id="dash-finding" aria-live="polite"></div>
        <div class="dash-grid">
          <div class="dash-months" id="dash-months" aria-hidden="true"></div>
          <div class="dash-weekdays" id="dash-weekdays" aria-hidden="true"></div>
          <div class="dash-weeks" id="dash-weeks" role="group" aria-label="The last 12 weeks, a column per week. Arrow keys move between days; Enter shows a day."></div>
        </div>
        <div class="dash-key meta"><span><i class="dash-swatch green"></i>Green</span><span><i class="dash-swatch amber"></i>Amber</span><span><i class="dash-swatch red"></i>Red</span><span><i class="dash-swatch none"></i>No check-in</span></div>
        <div class="dash-daynote" id="dash-daynote" hidden></div>
        <p class="hint">From your own records on this device. Not medical advice.</p>
        <button type="button" class="dash-step" id="dash-record-step">See these weeks in History</button>
      </section>
      <div class="panel" id="dash-ongoing" hidden></div>`,
  );

  const words = () => energyWords(themeOf(ctx)),
    amount = (n) => energyAmount(n, themeOf(ctx)),
    S = () => ctx.settings(),
    dayName = (date, long = true) =>
      new Intl.DateTimeFormat(S().locale || undefined, {
        timeZone: "UTC",
        weekday: long ? "long" : "short",
      }).format(new Date(date + "T12:00:00Z"));

  // ---- the first two answers ----
  function answers() {
    const docs = ctx.store.all(),
      today = ctx.today(),
      t = todayAnswer(docs, S(), today),
      ahead = aheadAnswer(docs, S(), today),
      w = words();
    const short = t.shortfall > 0,
      overToday = short && !t.committed; // already past the Allowance, with nothing in the Plan to blame
    const todayCard = {
      id: "today",
      ask: "What do I have today?",
      warn: short,
      figure: short ? t.shortfall : t.remaining,
      unit: overToday
        ? `${w.plural} over today's Allowance of ${t.allowance}`
        : short
          ? `${w.plural} Shortfall in today's Plan`
          : `${w.plural} Remaining, of ${t.allowance}`,
      say: !t.checkedIn
        ? `No Check-in yet today. Your Allowance can change when you check in.`
        : overToday
          ? `Today has used ${amount(t.spent)} so far.${t.recovery ? ` Planned Recovery would give ${t.recovery} back.` : ""}`
          : short
            ? `Today's Plan still needs ${amount(t.committed)}, and today has ${amount(t.allowance - t.spent)} left.${t.recovery ? ` Planned Recovery would give ${t.recovery} back.` : ""}`
            : t.pending
              ? `That is after the ${amount(t.committed)} today's Plan still needs.`
              : `Nothing is left in today's Plan.`,
      step: !t.checkedIn
        ? ["Check in on Today", "today"]
        : short
          ? ["Rebalance today in Plan", "plan:" + today]
          : t.pending
            ? ["Open today's Plan", "plan:" + today]
            : ["Log an activity in Today", "today"],
    };
    const [next, ...later] = ahead,
      over = ahead.find((d) => d.free < 0),
      open = ahead.find((d) => !d.planned);
    const aheadCard = {
      id: "ahead",
      ask: "What's coming up?",
      warn: !!over,
      figure: Math.max(0, next.free),
      unit: `${w.plural} free tomorrow, of ${next.allowance}`,
      say: over
        ? `${dayName(over.date)}'s Plan needs ${amount(-over.free)} more than its Allowance.`
        : [
            ...later
              .filter((d) => d.planned)
              .map((d) => `${dayName(d.date)}'s Plan holds ${d.committed} of ${d.allowance}.`),
            ...(later.some((d) => !d.planned)
              ? [
                  `${later
                    .filter((d) => !d.planned)
                    .map((d) => dayName(d.date))
                    .join(
                      " and ",
                    )} ${later.filter((d) => !d.planned).length > 1 ? "have" : "has"} nothing planned yet.`,
                ]
              : []),
          ].join(" "),
      step: over
        ? [`Rebalance ${dayName(over.date)}`, "plan:" + over.date]
        : open
          ? [`Plan ${dayName(open.date)}`, "plan:" + open.date]
          : [`Open ${dayName(next.date)} in Plan`, "plan:" + next.date],
      days: ahead,
    };
    return { today: t, cards: [todayCard, aheadCard] };
  }

  const stepButton = ([label, to]) =>
    html`<button type="button" class="dash-step" data-dash-go="${to}">${label}</button>`;

  function renderAnswers() {
    const root = $("dash-answers"),
      { today, cards } = answers();
    panel.querySelector(".dash-record").hidden = !!detail;
    $("dash-ongoing").hidden = !!detail || $("dash-ongoing").hidden;
    if (!detail) {
      setHTML(
        root,
        html`${cards.map(
          (c) =>
            html`<article class="panel dash-card${c.warn ? " is-warn" : ""}" data-card="${c.id}" aria-labelledby="dash-${c.id}-ask">
              <h2 class="dash-ask" id="dash-${c.id}-ask">${c.ask}</h2>
              <p class="dash-answer"><b class="dash-figure" data-figure>${c.figure}</b> <span>${c.unit}</span></p>
              <p class="dash-say">${c.say}</p>
              <div class="dash-actions">${stepButton(c.step)}<button type="button" class="x dash-more" data-dash-open="${c.id}" aria-label="${c.id === "today" ? "How today adds up" : "The next three days"}">${c.id === "today" ? "How this adds up" : "Next three days"}</button></div>
            </article>`,
        )}`,
      );
      for (const card of root.querySelectorAll("[data-card]")) {
        card.style.viewTransitionName = `dash-${card.dataset.card}`;
        card.querySelector("[data-figure]").style.viewTransitionName =
          `dash-${card.dataset.card}-figure`;
      }
      return;
    }
    const c = cards.find((x) => x.id === detail),
      w = words();
    let body;
    if (detail === "today") {
      const rows = [
        ["Allowance", today.allowance],
        ["Used so far", today.spent],
        ["Held for today's Plan", today.committed],
        [today.remaining < 0 ? "Shortfall" : "Remaining", Math.abs(today.remaining)],
      ];
      if (today.recovery) rows.push(["Planned Recovery, once Done", today.recovery]);
      body = html`<dl class="dash-rows">${rows.map(([k, v]) => html`<div data-value="${v}"><dt>${k}</dt><dd><span class="dash-bar" aria-hidden="true"><i></i></span><b>${v}</b></dd></div>`)}</dl>
        <p class="hint">Allowance is your Budget less what today's Check-in and Poor sleep took off. ${w.title} held for the Plan come back if an entry is moved or removed.</p>`;
    } else {
      body = html`<ul class="dash-days">${c.days.map(
        (d) =>
          html`<li><button type="button" class="dash-day-row" data-dash-go="plan:${d.date}" data-free="${d.free}" data-allowance="${d.allowance}"><span><b>${dayName(d.date)}</b> <span class="meta">${new Intl.DateTimeFormat(S().locale || undefined, { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(d.date + "T12:00:00Z"))}</span></span><span class="dash-bar" aria-hidden="true"><i></i></span><span>${d.free < 0 ? `${-d.free} over` : `${d.free} free`}<span class="sr-only"> of ${d.allowance} ${w.plural}${d.planned ? `, ${d.committed} held by its Plan` : ", nothing planned yet"}</span></span></button></li>`,
      )}</ul>
        <p class="hint">Free is each day's Allowance less what its Plan holds. A Check-in or Poor sleep on the day can lower it.</p>`;
    }
    setHTML(
      root,
      html`<article class="panel dash-card dash-detail" data-card="${c.id}" aria-labelledby="dash-detail-ask">
        <button type="button" class="x dash-back" data-dash-back>Back to Dashboard</button>
        <h2 class="dash-ask" id="dash-detail-ask">${c.ask}</h2>
        <p class="dash-answer"><b class="dash-figure" data-figure>${c.figure}</b> <span>${c.unit}</span></p>
        ${body}
        <div class="dash-actions">${stepButton(c.step)}</div>
      </article>`,
    );
    const card = root.querySelector("[data-card]");
    card.style.viewTransitionName = `dash-${c.id}`;
    card.querySelector("[data-figure]").style.viewTransitionName = `dash-${c.id}-figure`;
    // Bars: a share of the largest value on the card. Set through the CSSOM: the CSP allows no inline styles.
    const max = Math.max(1, today.allowance, ...(c.days?.map((d) => d.allowance) || [1]));
    for (const row of root.querySelectorAll("[data-value]"))
      row.style.setProperty("--share", Math.min(1, Number(row.dataset.value) / max));
    for (const row of root.querySelectorAll("[data-free]"))
      row.style.setProperty(
        "--share",
        Math.min(1, Math.max(0, row.dataset.allowance - row.dataset.free) / max),
      );
  }

  function openCard(id) {
    morph(() => {
      detail = id;
      renderAnswers();
      panel.querySelector("[data-dash-back]").focus({ preventScroll: true });
    });
  }
  function closeCard() {
    const id = detail;
    morph(() => {
      detail = null;
      renderAnswers();
      renderOngoing(ctx, $("dash-ongoing"));
      panel.querySelector(`[data-dash-open="${id}"]`)?.focus({ preventScroll: true });
    });
  }

  // ---- the record: a 12-week grid with filters ----
  let grid;
  const feedback = () => ctx.store.view("settings")?.findingFeedback || {};
  function renderGrid() {
    grid = recordGrid(ctx.store.all(), S(), ctx.today());
    const theme = themeOf(ctx),
      locale = S().locale || undefined,
      month = new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "short" }),
      noon = (date) => new Date(date + "T12:00:00Z");
    // A month's name sits over the first week that starts in it.
    const mondays = Array.from({ length: 12 }, (_, w) => grid.cells[w * 7]?.date ?? null);
    setHTML(
      $("dash-months"),
      html`${mondays.map((d, w) => html`<span>${d && (w > 0 ? d.slice(5, 7) !== mondays[w - 1].slice(5, 7) : mondays.slice(1, 3).every((m) => m?.slice(5, 7) === d.slice(5, 7))) ? month.format(noon(d)) : ""}</span>`)}`,
    );
    setHTML(
      $("dash-weekdays"),
      html`${grid.cells.slice(0, 7).map((c, i) => html`<span>${i % 2 ? "" : dayName(c.date, false)}</span>`)}`,
    );
    const cursor =
      picked && grid.cells.some((c) => c.date === picked) ? picked : grid.cells.at(-1).date;
    setHTML(
      $("dash-weeks"),
      html`${grid.cells.map(
        (c) =>
          html`<button type="button" class="dash-day ${c.status || "none"}${c.today ? " is-today" : ""}" data-date="${c.date}" aria-pressed="${c.date === picked}" tabindex="${c.date === cursor ? 0 : -1}" aria-label="${describeCalendarDay(c, locale, theme)}"></button>`,
      )}`,
    );
    // The filter wave runs across the weeks, a column at a time.
    $("dash-weeks")
      .querySelectorAll(".dash-day")
      .forEach((b, i) => b.style.setProperty("--wave", `${Math.floor(i / 7) * 28}ms`));
    const select = $("dash-activity");
    setHTML(
      select,
      html`<option value="">An activity…</option>${grid.activities.map((a) => html`<option>${a}</option>`)}`,
    );
    // Open on the strongest finding the grid can show, or the first filter with enough days.
    // Findings marked Not for me are skipped; those marked Useful come first.
    if (!chosen || (!LENSES.includes(lens) && !grid.activities.includes(lens))) {
      const fb = feedback(),
        fallback = firstLens(grid);
      lens =
        arrange(
          findings(
            grid.cells.filter((c) => c.day).map((c) => c.day),
            ctx.store.all(),
            S(),
            ctx.today(),
          ),
          fb,
        ).shown.find((f) => f.lens === "sleep" || grid.activities.includes(f.lens))?.lens ||
        (fb[lensKey(fallback)] === "hidden" ? "all" : fallback);
    }
    applyLens(false);
    renderDay();
  }

  function applyLens(animate = true) {
    const f = finding(grid, lens),
      activity = !LENSES.includes(lens);
    for (const b of panel.querySelectorAll("[data-lens]")) {
      b.setAttribute("aria-checked", b.dataset.lens === lens);
      b.tabIndex = b.dataset.lens === lens || (activity && b.dataset.lens === "sleep") ? 0 : -1;
    }
    $("dash-activity").value = activity ? lens : "";
    $("dash-activity").classList.toggle("is-on", activity);
    const weeks = $("dash-weeks");
    weeks.classList.toggle("is-lensed", lens !== "all");
    weeks.classList.toggle("is-quiet", !animate || reduce.matches);
    for (const b of weeks.querySelectorAll(".dash-day")) {
      const c = grid.cells.find((x) => x.date === b.dataset.date);
      b.classList.toggle("is-hit", f.match(c));
    }
    const lead = parseInt(f.figure, 10),
      key = !f.thin && lensKey(lens);
    setStable(
      $("dash-finding"),
      f.thin
        ? html`<p class="dash-answer"><b>Not enough days yet.</b></p><p class="dash-say">${lens === "all" || lens === "over" ? "Check in and log activities on a few more days, and this fills in." : `This needs at least 5 matching days and 5 others to compare. There ${f.count === 1 ? "is 1" : `are ${f.count}`} so far; the grid still shows them.`}</p>`
        : html`<p class="dash-answer"><b class="dash-figure"><span data-count>${animate ? shownFigure : lead}</span>${f.figure.slice(String(lead).length)}</b> <span>${f.unit}</span></p><p class="dash-say">${f.say}</p>${key ? html`<div class="finding-feedback" role="group" aria-label="Is this finding useful?"><button type="button" class="x" data-feedback="useful" aria-pressed="${feedback()[key] === "useful"}">Useful</button><button type="button" class="x" data-feedback="hidden" aria-pressed="false">Not for me</button></div>` : ""}`,
    );
    if (!f.thin) {
      countUp($("dash-finding").querySelector("[data-count]"), shownFigure, lead, animate);
      shownFigure = lead;
    }
  }

  function countUp(el, from, to, animate) {
    if (!animate || reduce.matches || from === to) return void (el.textContent = to);
    const start = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - start) / 450);
      el.textContent = Math.round(from + (to - from) * (1 - (1 - k) ** 3));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function renderDay() {
    const note = $("dash-daynote"),
      c = picked && grid.cells.find((x) => x.date === picked);
    note.hidden = !c;
    if (!c) return;
    const names = [...c.names];
    setHTML(
      note,
      html`<p><b>${fmtDay(c.date, S().locale)}</b></p><p>${summariseCalendarDay(c, themeOf(ctx))}</p>${names.length ? html`<p class="meta">${names.slice(0, 6).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}</p>` : ""}<button type="button" class="x" data-dash-day="${c.date}">Open this day</button>`,
    );
  }

  function pick(date) {
    picked = picked === date ? null : date;
    for (const b of $("dash-weeks").querySelectorAll(".dash-day")) {
      b.setAttribute("aria-pressed", b.dataset.date === picked);
      b.tabIndex = b.dataset.date === date ? 0 : -1;
    }
    renderDay();
  }

  // ---- events ----
  panel.addEventListener("click", (e) => {
    const go = e.target.closest("[data-dash-go]"),
      open = e.target.closest("[data-dash-open]"),
      day = e.target.closest(".dash-day"),
      lensButton = e.target.closest("[data-lens]");
    if (go) followStep(ctx, go.dataset.dashGo);
    const answer = e.target.closest("[data-feedback]");
    if (answer) {
      const value = answer.getAttribute("aria-pressed") === "true" ? "" : answer.dataset.feedback;
      if (!setFeedback(ctx, lensKey(lens), value))
        return ctx.toast("This tab can't save changes right now.");
      if (value === "hidden") {
        chosen = false;
        ctx.toast("Hidden from your Dashboard. You can bring it back in History.");
        renderGrid();
      } else applyLens(false);
      // The redraw replaced the button: keep the keyboard on the answer, or on the filter now showing.
      (
        (value !== "hidden" && $("dash-finding").querySelector('[data-feedback="useful"]')) ||
        (LENSES.includes(lens) ? panel.querySelector(`[data-lens="${lens}"]`) : $("dash-activity"))
      ).focus({ preventScroll: true });
    }
    if (open) openCard(open.dataset.dashOpen);
    if (e.target.closest("[data-dash-back]")) closeCard();
    if (day) pick(day.dataset.date);
    if (lensButton) {
      lens = lensButton.dataset.lens;
      chosen = true;
      applyLens();
    }
    const dayLink = e.target.closest("[data-dash-day]");
    if (dayLink) ctx.openDay(dayLink.dataset.dashDay);
    if (e.target.closest("#dash-record-step")) ctx.openHistoryPeriod(grid.from, ctx.today());
  });
  $("dash-activity").addEventListener("change", (e) => {
    lens = e.target.value || "all";
    chosen = true;
    applyLens();
  });
  panel.querySelector(".dash-lenses").addEventListener("keydown", (e) => {
    const all = [...panel.querySelectorAll("[data-lens]")],
      i = all.indexOf(e.target),
      step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (i < 0 || !step) return;
    e.preventDefault();
    const next = all[(i + step + all.length) % all.length];
    lens = next.dataset.lens;
    chosen = true;
    applyLens();
    next.focus();
  });
  // One tab stop for the grid: up and down move a day, left and right a week.
  $("dash-weeks").addEventListener("keydown", (e) => {
    const all = [...$("dash-weeks").querySelectorAll(".dash-day")],
      i = all.indexOf(e.target),
      step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[e.key];
    if (i < 0 || !step) return;
    e.preventDefault();
    const next = all[Math.min(all.length - 1, Math.max(0, i + step))];
    all[i].tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  });
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && detail) closeCard();
  });

  function render() {
    renderAnswers();
    renderGrid();
    renderOngoing(ctx, $("dash-ongoing"));
    if (detail) $("dash-ongoing").hidden = true;
  }
  return {
    show: render,
    render,
    hide() {
      detail = null;
    },
    // From a finding elsewhere: show its days on the grid.
    showLens(name) {
      lens = name;
      chosen = true;
      applyLens();
      panel.querySelector(".dash-record").scrollIntoView({ block: "start" });
    },
    snapshot: () => ({ lens: chosen ? lens : null }),
  };
}
