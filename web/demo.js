import {
  applyOp,
  applyPlanMove,
  dayId,
  listDays,
  listEpisodes,
  planMoveState,
  resolveSettings,
  used,
} from "./model.js";
import { forecast, planId } from "./planner-model.js";
import {
  appointmentCounts,
  appointmentEpisodes,
  planAdjustments,
  weeklyRecap,
} from "./history-model.js";
import { $, episodeSymptoms, fmtDay, formatEpisodeTime, html, setHTML } from "./util.js";

// The demo has no account, device store or outbox. Only the public fixture is fetched.
async function startDemo() {
  const response = await fetch(new URL("./fictional-week.json", import.meta.url), {
    credentials: "omit",
  });
  if (!response.ok) throw new Error("Fictional week unavailable");
  const fixture = await response.json();
  const { baseline, starts: from, ends: to, expected } = fixture;
  const { from: originalDate, to: destinationDate, entry } = expected.shopMove;
  const settings = resolveSettings(baseline.settings);
  const dateLabel = (date) => fmtDay(date, settings.locale);
  const spoons = (n) => `${n} ${n === 1 ? "spoon" : "spoons"}`;
  const source = planId(originalDate);
  const target = planId(destinationDate);
  const shop = baseline[source].entries.find((row) => row.id === entry);
  const move = {
    id: source,
    arg: {
      to: target,
      entry: shop,
      moved: {
        ...shop,
        adjustments: [
          { action: "move", from: originalDate, to: destinationDate, activity: shop.a },
        ],
      },
    },
  };
  const links = [...document.querySelectorAll("[data-demo-view]")];
  const status = $("demo-status");
  const symptomFreeDay = "d-" + expected.explicitlySymptomFree;
  let docs, view;
  let previewMove = false;
  let previewSummary = false;
  const moveState = () =>
    planMoveState(
      move,
      docs[source],
      docs[target],
      docs[dayId(originalDate)],
      docs[dayId(destinationDate)],
    );
  const applyMove = () => ({
    ...docs,
    [source]: applyPlanMove(move, docs[source], source),
    [target]: applyPlanMove(move, docs[target], target),
  });

  function renderPlan() {
    const days = [originalDate, destinationDate];
    setHTML(
      $("demo-plans"),
      html`${days.map((date) => {
        const plan = forecast(docs, date, settings);
        return html`<section data-demo-day="${date}">
        <h3>${dateLabel(date)}</h3>
        <p>${spoons(plan.committed)} committed · ${spoons(plan.projected)} projected left</p>
        <ul>${plan.pending.map((row) => html`<li>${row.t ? row.t + " · " : ""}${row.a} · ${spoons(row.c)}</li>`)}</ul>
      </section>`;
      })}`,
    );
    const moved = moveState() === "saved";
    const showPreview = previewMove && !moved;
    $("demo-preview-move").hidden = moved || showPreview;
    $("demo-move").hidden = !showPreview;
    $("demo-destination").hidden = !showPreview;
    if (showPreview) {
      const next = forecast(applyMove(), destinationDate, settings);
      $("demo-destination").textContent =
        `${dateLabel(destinationDate)} would have ${next.pending.length} commitments and ${spoons(next.projected)} projected left.`;
    }
  }

  function renderDiary() {
    const days = listDays(docs);
    const episodes = listEpisodes(docs);
    const range = { from, to };
    const adjustments = planAdjustments(docs);
    const recap = weeklyRecap(range, { days, episodes }, adjustments);
    setHTML(
      $("demo-week"),
      html`${recap.map(
        (row) => html`<li>
      <strong>${dateLabel(row.date)}</strong>
      ${row.day?.symptomFree ? html`<p>Marked symptom-free.</p>` : ""}
      ${row.day?.entries.length ? html`<p>${spoons(used(row.day))} net used on recorded activities.</p>` : ""}
      ${row.episodes.map(([, episode]) => html`<p>${episodeSymptoms(episode)} · ${episode.duration || "Duration unknown"}</p>`)}
      ${row.adjustments.map((change) => html`<p>Moved ${change.activity.toLowerCase()} to ${dateLabel(change.to)}.</p>`)}
      ${row.day || row.episodes.length || row.adjustments.length ? "" : html`<p>No observations recorded.</p>`}
    </li>`,
      )}`,
    );

    const summary = $("demo-summary");
    summary.hidden = !previewSummary;
    $("demo-preview-summary").setAttribute("aria-expanded", String(previewSummary));
    $("demo-preview-summary").textContent = previewSummary
      ? "Hide appointment summary"
      : "Preview appointment summary";
    if (!previewSummary) return;
    const selected = appointmentEpisodes(episodes, {}, from, to).map(([, episode]) => episode);
    const counts = appointmentCounts({ ...range, days, episodes: selected });
    setHTML(
      summary,
      html`<h3>Appointment summary preview</h3>
      <p>${dateLabel(from)} to ${dateLabel(to)}</p>
      <p>${selected.length} ${selected.length === 1 ? "Episode" : "Episodes"} · ${counts.observed} observed symptom ${counts.observed === 1 ? "day" : "days"} · ${counts.symptomFree} marked symptom-free · ${counts.unknown} without a symptom observation</p>
      <ul>${selected.map((episode) => html`<li>${formatEpisodeTime(episode, settings.locale)} · ${episodeSymptoms(episode)}</li>`)}</ul>
      <p>Private Episode notes are omitted.</p>`,
    );
  }

  function showView(next) {
    view = next;
    $("demo-plan").hidden = view !== "plan";
    $("demo-diary").hidden = view !== "diary";
    for (const link of links)
      link.setAttribute("aria-current", String(link.dataset.demoView === view));
    if (view === "plan") renderPlan();
    else renderDiary();
  }

  function reset() {
    docs = structuredClone(baseline);
    docs[symptomFreeDay] = applyOp({
      id: symptomFreeDay,
      type: "observeSymptoms",
      arg: { symptomFree: true },
    });
    previewMove = previewSummary = false;
    showView(view);
  }

  for (const link of links) {
    link.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      history.replaceState(null, "", link.href);
      showView(link.dataset.demoView);
      $(`demo-${view}-title`).focus();
    });
  }
  $("demo-preview-move").addEventListener("click", () => {
    previewMove = true;
    renderPlan();
    $("demo-move").focus();
  });
  $("demo-move").addEventListener("click", () => {
    if (moveState() !== "ready") return;
    docs = applyMove();
    previewMove = false;
    renderPlan();
    status.textContent = "Food shop moved to Friday.";
    $("demo-plan-title").focus();
  });
  $("demo-preview-summary").addEventListener("click", () => {
    previewSummary = !previewSummary;
    renderDiary();
  });
  $("demo-reset").addEventListener("click", () => {
    reset();
    status.textContent = "Fictional week reset.";
  });

  view = new URLSearchParams(location.search).get("view") === "diary" ? "diary" : "plan";
  reset();
  $("demo-reset").hidden = false;
}

startDemo().catch(() => {
  $("demo-status").textContent = "The fictional week could not load. Reload the page to try again.";
});
