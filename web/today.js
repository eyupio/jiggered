// The Today tab: morning check-in, the points gauge, tapping activities. It can also show and edit a past day.

import { renderEnergyFlow } from "./energy-flow.js";
import {
  renderTodayPlan,
  completePlanned,
  removePlanned,
  reschedulePlanned,
  followLength,
  lengthToast,
  setStable,
  showEntryMenu,
  copyOf,
  TONES,
} from "./planner.js";
import { createTimeGrid } from "./calendar.js";
import { forecast, planId } from "./planner-model.js";
import { energyWords, energyAmount, energyCopy, themeOf, SPOON_PATH } from "./energy-theme.js";
import {
  $,
  html,
  setHTML,
  uid,
  fmtLongDay,
  fmtWhen,
  signed,
  minus,
  confirmDialog,
  saveFeedback,
  sheetMode,
} from "./util.js";
import {
  DAY,
  NEW_DUR,
  fromMinutes,
  scaleCost,
  slotText,
  spanOf,
  suggestDuration,
  toMinutes,
  validDur,
} from "./calendar-model.js";
import { normaliseProfile } from "./profile.js";
import { historyInsights } from "./history-model.js";
import { createEpisode, renderOngoing } from "./episodes.js";
import { findings, arrange } from "./findings.js";
import { PICKER, usage, favourites, groupItems, matches, selection } from "./picker.js";
import { savedText, savedCount } from "./view-state.js";
import { validDate } from "./history-model.js";
import {
  LIMITS,
  readableDay,
  identifyEntries,
  balanceLabel,
  ADVICE,
  dayId,
  used,
  capOf,
  hhmm,
  addDays,
  listDays,
  nowLocal,
  operationConflicts,
} from "./model.js";

const named = (s) => s[0].toUpperCase() + s.slice(1);

export function init(ctx) {
  const saved = ctx.ui?.get("today") || {};
  const points = (n) => energyAmount(n, themeOf(ctx));
  const copy = (text) => energyCopy(text, themeOf(ctx));
  let viewDate = validDate(saved.day) && saved.day < ctx.today() ? saved.day : null; // null follows midnight
  let actsKey = "",
    editing = null,
    editingDate = "",
    query = savedText(saved.query),
    groupFilter = savedText(saved.groupFilter); // "" shows every group
  const more = new Map(
      (Array.isArray(saved.more) ? saved.more : [])
        .filter((row) => Array.isArray(row) && typeof row[0] === "string")
        .map(([key, count]) => [key, savedCount(count, PICKER.page)]),
    ),
    closed = new Set(
      (Array.isArray(saved.closed) ? saved.closed : []).filter((s) => typeof s === "string"),
    );
  $("act-search").value = query;
  if (/^\d{2}:\d{2}$/.test(saved.time || "")) $("act-time").value = saved.time;
  let changing = false,
    onboardingSeen = false; // re-choosing a check-in that is set; whether the first-run checklist showed this session
  const entryForm = $("entry-form");
  let pillsKey = "";
  let capture = null;
  $("capture-now").addEventListener("click", () => {
    const now = new Date();
    capture = createEpisode(ctx, { capturedLocal: nowLocal(now) }, now);
    renderCapture(false);
  });
  $("capture-detail").addEventListener("click", () => {
    if (capture) ctx.editEpisode(capture.id);
  });
  $("capture-adjust").addEventListener("click", () => {
    const id = capture && !capture.undo && !$("capture-detail").hidden ? capture.id : null;
    if (id) ctx.adjustPlan(id);
    else ctx.openPlan(ctx.today());
  });
  $("capture-undo").addEventListener("click", () => {
    if (!capture) return;
    const failure = ctx.store
      .failures()
      .find((f) =>
        f.ops.some((op) => op.n === capture.ticket.n || op.retryOf === capture.ticket.n),
      );
    if (failure) ctx.store.discardFailed(failure.key);
    else
      capture.undo = ctx.store.dispatch({
        id: capture.id,
        type: "undoEpisodeCapture",
        arg: capture.record,
      });
    $("capture-now").focus();
    renderCapture(false);
  });

  function renderCapture(past) {
    const view = $("today-panel").dataset.view;
    $("today-capture").hidden = past || view === "energy";
    const state = ctx.store.status();
    $("capture-now").disabled = !!(
      state.readOnly ||
      state.restoring ||
      (!state.loaded && !state.durable)
    );
    const outcome = capture && ctx.store.outcome((capture.undo || capture.ticket).n);
    const el = $("capture-status");
    let message = "";
    if (capture) {
      const verb = capture.undo ? "Undo" : "Capture";
      if (outcome === "saved")
        message = capture.undo
          ? "Capture undone."
          : `Capture saved · ${fmtWhen(capture.record.capturedLocal, ctx.settings().locale)}. Find it in History.`;
      if (outcome === "failed") message = `${verb} refused. See Held changes.`;
      if (outcome === "discarded") message = `${verb} discarded.`;
      if (outcome === "pending")
        message = state.durable
          ? `${verb} queued on this device${state.serverStatus ? ". Server unavailable. Retrying…" : "."}`
          : state.localError
            ? `${verb} could not be stored on this device. Keep this page open.`
            : `Storing ${verb.toLowerCase()} on this device…`;
    }
    if (el.textContent !== message) el.textContent = message;
    $("capture-hint").hidden = !!message || view === "both";
    el.classList.toggle(
      "err",
      outcome === "failed" || (outcome === "pending" && !!state.localError),
    );
    const visible = capture && !capture.undo && outcome !== "discarded";
    const record = visible && ctx.store.view(capture.id);
    $("capture-detail").hidden = !record || outcome === "failed";
    $("capture-adjust").hidden =
      view === "symptoms" || (view !== "both" && (!record || outcome === "failed"));
    $("capture-undo").hidden =
      !visible ||
      (outcome !== "failed" &&
        (!record ||
          operationConflicts({ type: "undoEpisodeCapture", arg: capture.record }, record).length >
            0));
    $("capture-undo").disabled = !!(state.readOnly || state.restoring);
  }

  const key = () => viewDate ?? ctx.today();
  const id = () => dayId(key());
  const day = (date = key()) => {
    const d = readableDay(ctx.store.view(dayId(date)), date);
    return { ...d, entries: identifyEntries(d.entries) };
  };
  // Each change is an operation on the day, stamped with the budget in force so history keeps its own numbers.
  const op = (type, arg, before, target = id()) => {
    const S = ctx.settings();
    return ctx.store.dispatch({
      id: target,
      type,
      arg,
      before,
      original: ctx.store.view(target),
      stamp: {
        budget: S.budget,
        sleepPenalty: S.sleepPenalty,
        amberPenalty: S.amberPenalty,
        redPenalty: S.redPenalty,
      },
    });
  };

  let observationTicket = null,
    observationDate = null;
  $("today-symptom-free").addEventListener("click", () => {
    if (observationTicket || !writable()) return;
    const date = key(),
      original = ctx.store.view(id());
    if (date !== ctx.today() && original?.symptomFree !== true) return;
    observationDate = date;
    observationTicket = ctx.store.dispatch({
      id: id(),
      type: "observeSymptoms",
      arg: { symptomFree: original?.symptomFree !== true },
      before: { symptomFree: original?.symptomFree },
      original,
    });
    renderObservation();
    observationTicket?.then(renderObservation);
  });

  function renderObservation() {
    const date = key(),
      past = date !== ctx.today(),
      view = $("today-panel").dataset.view,
      button = $("today-symptom-free"),
      status = $("today-observation-status"),
      marked = ctx.store.view(id())?.symptomFree === true;
    status.hidden = observationDate !== date;
    $("today-observation").hidden = past
      ? !marked && status.hidden
      : view !== "symptoms" && view !== "both";
    if (past && !marked && document.activeElement === button) $("day-back").focus();
    button.hidden = past && !marked;
    button.textContent = marked ? "Remove symptom-free record" : "Mark today symptom-free";
    if (observationTicket) {
      const state = saveFeedback(ctx.store, observationTicket, status);
      if (state !== "pending") observationTicket = null;
    }
    button.disabled = !writable() || !!observationTicket;
  }

  function open(date) {
    viewDate = date === ctx.today() ? null : date;
    editing = null;
    changing = false;
    entryForm.hidden = true;
    restoreDraft();
    render();
  }

  $("checkin").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const was = day().status,
      next = was === b.dataset.s ? null : b.dataset.s,
      target = id();
    changing = false;
    op("setStatus", next);
    // The colour buttons have just been swapped for the summary; keep the keyboard on the one control that is left.
    if (next && !$("checkin-done").hidden) $("checkin-change").focus({ preventScroll: true });
    // A cleared or changed check-in changes the day's points, so it can always be taken back.
    if (was)
      ctx.toast(next ? `Changed to ${named(next)}.` : "Check-in cleared.", {
        label: "Undo",
        fn: () => op("setStatus", was, undefined, target),
      });
  });
  $("checkin-change").addEventListener("click", () => {
    changing = true;
    render();
    $("checkin").querySelector('[aria-pressed="true"]')?.focus();
  });
  // First-run checklist: the first two steps tick themselves from what is logged; the budget is set right here.
  function patchSettings(arg) {
    const raw = ctx.store.view("settings");
    if (!raw) return;
    return ctx.store.dispatch({
      id: "settings",
      type: "settingsPatch",
      arg,
      before: Object.fromEntries(Object.keys(arg).map((k) => [k, raw[k]])),
      original: raw,
    });
  }
  // Someone who came from the Spoon Theory guide starts in spoons, once, if they have not chosen yet.
  function applyWelcomeWording() {
    try {
      if (localStorage.getItem("jiggered:w") !== "spoons" || !writable()) return;
      const raw = ctx.store.view("settings");
      if (!raw) return;
      localStorage.removeItem("jiggered:w");
      if (!raw.profile?.energyTheme)
        patchSettings({ profile: { ...normaliseProfile(raw.profile), energyTheme: "spoons" } });
    } catch {
      /* storage can be blocked; Account still offers the choice */
    }
  }
  $("onboarding-dismiss").addEventListener("click", () => {
    patchSettings({
      onboarding: { ...(ctx.store.view("settings")?.onboarding || {}), dismissed: true },
    });
    onboardingSeen = false;
    render();
  });
  $("act-filter").addEventListener("click", (e) => {
    const b = e.target.closest("[data-filter]");
    if (!b) return;
    groupFilter = b.dataset.filter === groupFilter ? "" : b.dataset.filter;
    more.clear();
    render();
  });
  $("act-search").addEventListener("input", (e) => {
    query = e.target.value;
    more.clear();
    render();
  });
  $("acts").addEventListener("click", (e) => {
    const m = e.target.closest("[data-more]");
    if (m) {
      const s = m.dataset.more;
      more.set(
        s,
        (more.get(s) ?? PICKER.page) + (s === "search" ? PICKER.searchPage : PICKER.page),
      );
      render();
    }
  });
  $("acts").addEventListener(
    "toggle",
    (e) => {
      const g = e.target.dataset?.group;
      if (!g) return;
      if (e.target.open) closed.delete(g);
      else closed.add(g);
    },
    true,
  );
  $("sleep").addEventListener("change", (e) => op("setPoorSleep", e.target.checked));
  const logOne = (x) => {
    const date = key(); // Undo may run after Today has moved to another day
    const entry = {
      id: uid(),
      a: x.a,
      c: x.c,
      t: date !== ctx.today() ? $("act-time").value : hhmm(new Date()),
    };
    op("addEntry", entry);
    // The balance can be screens away on a phone, so say what happened where the finger is.
    ctx.toast(`Logged ${x.a}.`, { label: "Undo", fn: () => removeEntry(entry, date) });
  };
  // Takes the latest entry of that name off the day (what "−" does), with the same Undo as the entries list.
  function removeEntry(entry, date = key()) {
    const index = day(date).entries.findIndex((x) => x.id === entry.id),
      target = dayId(date);
    op("removeEntry", entry, undefined, target);
    ctx.toast("Activity removed.", {
      label: "Undo removal",
      fn: () => ctx.store.dispatch({ id: target, type: "restoreEntry", arg: { entry, index } }),
    });
  }
  $("acts").addEventListener("click", (e) => {
    if (board.justDropped()) return;
    const step = e.target.closest("[data-step]");
    const b = step || e.target.closest("button.act");
    if (!b) return;
    const x = ctx.settings().activities[b.dataset.i];
    if (!x) return;
    if (!step || step.dataset.step === "1") {
      logOne(x);
      return;
    }
    const latest = day().entries.findLast((en) => en.a === x.a);
    if (latest) removeEntry(latest);
  });
  // ---- the day on a timeline: what each gesture on it means for the day ----
  const writable = () => !ctx.store.status().readOnly && !ctx.store.status().restoring;
  let burst = null; // the last change to a logged block, so a run of arrow-key moves undoes as one
  function moveLogged(entry, t, dur, keyboard, scaled) {
    const target = id(),
      again = keyboard && burst?.id === entry.id && Date.now() - burst.at < 1500,
      origin = again ? burst.origin : { t: entry.t, dur: entry.dur, c: entry.c },
      // A run of arrow-key presses is scaled from where it began, so the rounding of each step does not add up.
      fresh = again ? scaleCost(origin.c, spanOf(origin)?.dur, dur) : scaled,
      cost = fresh !== undefined && fresh !== entry.c ? fresh : undefined;
    op(
      "editEntry",
      { id: entry.id, changes: { t, dur, ...(cost === undefined ? {} : { c: cost }) } },
      entry,
    );
    burst = { id: entry.id, origin, at: Date.now() };
    ctx.toast(lengthToast(ctx, entry, { t, dur }, cost), {
      label: "Undo",
      fn: () => {
        burst = null;
        op(
          "editEntry",
          {
            id: entry.id,
            changes: { t: origin.t ?? "", dur: origin.dur ?? null, c: origin.c },
          },
          { ...entry, t, dur, ...(cost === undefined ? {} : { c: cost }) },
          target,
        );
      },
    });
  }
  async function removeBlock(blockId) {
    if (blockId.startsWith("plan:")) return removePlanned(ctx, key(), blockId.slice(5));
    const entry = day().entries.find((e) => e.id === blockId.slice(4));
    if (!entry) return;
    const when = slotText(entry);
    const yes = await confirmDialog({
      title: "Remove this activity?",
      body: `${entry.a} (${signed(entry.c)}${when ? `, ${when}` : ""}) will be taken off ${key() === ctx.today() ? "today" : "this day"} and its points returned. You can undo this straight afterwards.`,
    });
    // It may have been changed or removed elsewhere while the question was open.
    const current = yes && day().entries.find((e) => e.id === entry.id);
    if (current && writable()) removeEntry(current);
  }
  const board = createTimeGrid($("today-board"), {
    editable: writable,
    onSelectDay() {},
    onOpen({ id: blockId }) {
      if (blockId.startsWith("plan:"))
        return completePlanned(ctx, key(), blockId.slice(5), { focus: false });
      const entry = day().entries.find((e) => e.id === blockId.slice(4));
      if (entry) fromTimeline(() => edit(entry));
    },
    // Clicking an empty space logs something at that time (the way to record what already happened): the activity
    // picked from the list above the timeline if there is one, otherwise a form.
    onCreate({ start }) {
      if (placing !== null) return place(placing, start);
      fromTimeline(() => {
        edit();
        $("entry-time").value = fromMinutes(start);
        $("entry-dur").value = String(Math.min(NEW_DUR, DAY - start));
      });
    },
    onChange(c) {
      if (c.id.startsWith("plan:"))
        return reschedulePlanned(ctx, key(), c.id.slice(5), c.start, c.dur, c.cost);
      const entry = day().entries.find((e) => e.id === c.id.slice(4));
      if (entry) moveLogged(entry, fromMinutes(c.start), c.dur, c.source === "keyboard", c.cost);
    },
    onRemove: ({ id: blockId }) => removeBlock(blockId),
    // Right-click: the same menu as on the plan, for a logged block or a planned one.
    onMenu({ id: blockId, x, y, el }) {
      if (!writable()) return;
      const planned = blockId.startsWith("plan:"),
        rid = blockId.slice(planned ? 5 : 4),
        find = () =>
          planned
            ? forecast(ctx.store.all(), key(), ctx.settings()).pending.find((r) => r.id === rid)
            : day().entries.find((e) => e.id === rid),
        row = find();
      if (!row) return;
      const target = id(),
        plan = planId(key()),
        // A planned row lives in the day's plan document, a logged one in the day itself.
        change = (type, arg, before) =>
          planned
            ? ctx.store.dispatch({
                id: plan,
                type,
                arg,
                before,
                original: ctx.store.view(plan),
              })
            : op(type, arg, before, target);
      showEntryMenu({
        x,
        y,
        el,
        row,
        editLabel: planned ? "Mark as done" : "Edit",
        edit: () => (planned ? completePlanned(ctx, key(), rid) : fromTimeline(() => edit(row))),
        duplicate() {
          const copy = copyOf(row);
          change("addEntry", copy);
          ctx.toast(`Duplicated ${row.a}.`, {
            label: "Undo",
            fn: () => change("removeEntry", copy),
          });
        },
        patch(changes, message) {
          const undo = Object.fromEntries(Object.keys(changes).map((k) => [k, row[k] ?? null]));
          change("editEntry", { id: row.id, changes }, row);
          ctx.toast(message, {
            label: "Undo",
            fn: () => change("editEntry", { id: row.id, changes: undo }, { ...row, ...changes }),
          });
        },
        remove: () => removeBlock(blockId),
      });
    },
    // An activity dragged here from the list is logged at the time it is dropped on.
    onDrop: (payload, at) => logAt(payload.preset, at.start, at.dur),
  });
  function logAt(preset, start, dur) {
    const target = id(),
      entry = { id: uid(), a: preset.a, c: preset.c, t: fromMinutes(start), dur };
    const nowAt = new Date();
    if (key() === ctx.today() && start > nowAt.getHours() * 60 + nowAt.getMinutes()) {
      // A time that has not happened yet is a plan, not a record: it spends nothing until it is finished.
      const plan = planId(key()); // Undo may run after Today has moved to another day
      ctx.store.dispatch({
        id: plan,
        type: "addEntry",
        arg: entry,
        original: ctx.store.view(plan),
      });
      ctx.toast(`Planned ${entry.a} for ${entry.t}. Tap it when it's done.`, {
        label: "Undo",
        fn: () =>
          ctx.store.dispatch({
            id: plan,
            type: "removeEntry",
            arg: entry,
            original: ctx.store.view(plan),
          }),
      });
      return;
    }
    op("addEntry", entry);
    ctx.toast(`Logged ${entry.a} at ${entry.t}.`, {
      label: "Undo",
      fn: () => op("removeEntry", entry, undefined, target),
    });
  }
  // Open the form for something done from the timeline and, when it is finished, come back to the timeline.
  let returnTo = null,
    returnKey = null,
    returnDay = null;
  function fromTimeline(open) {
    const y = window.scrollY,
      active = document.activeElement;
    returnKey = timeline.contains(active)
      ? (active.closest("[data-key]")?.dataset.key ?? null)
      : null;
    returnDay = timeline.contains(active)
      ? (active.closest("[data-cal-day]")?.dataset.calDay ?? null)
      : null;
    sheet.on(); // before the form opens, so focusing its first field cannot scroll the page away
    open();
    returnTo = y;
  }
  function backToTimeline() {
    if (returnTo === null) return;
    window.scrollTo({ top: returnTo });
    returnTo = null;
    if (maximised) {
      // The board may have been repainted while the form was open, so find the block again rather than hold the node.
      const again =
        (returnKey && timeline.querySelector(`[data-key="${CSS.escape(returnKey)}"]`)) ||
        (returnDay && timeline.querySelector(`[data-cal-day="${CSS.escape(returnDay)}"]`));
      (again || maximiseButton).focus({ preventScroll: true });
    }
    returnKey = returnDay = null;
  }

  // ---- placing an activity: pick it from the list above the timeline, then pick a time ----
  let placing = null; // the index of the picked activity in the person's list
  const palette = $("today-palette");
  const indexAt = (target) => {
    const i = target.closest("[data-preset]")?.dataset.preset;
    return i === undefined ? null : Number(i);
  };
  const activity = (i) => ctx.settings().activities[i];
  const lengthOf = (preset, start) => Math.min(suggestDuration(preset.a) ?? NEW_DUR, DAY - start);
  function setPlacing(i) {
    placing = i;
    $("today-placing").hidden = i === null;
    $("today-board").toggleAttribute("data-placing", i !== null);
    $("today-placing-text").textContent =
      i === null ? "" : `Choose a time on the timeline for ${activity(i)?.a}.`;
    renderTimeline(...timelineArgs);
  }
  function place(i, start) {
    const preset = activity(i);
    setPlacing(null);
    if (preset) logAt(preset, start, lengthOf(preset, start));
  }
  palette.addEventListener("pointerdown", (e) => {
    const preset = e.pointerType === "touch" || e.button > 0 ? null : activity(indexAt(e.target));
    if (preset) board.beginExternalDrag(e, { preset, dur: suggestDuration(preset.a) ?? NEW_DUR });
  });
  palette.addEventListener("click", (e) => {
    const i = indexAt(e.target);
    if (i === null || board.justDropped() || !writable()) return;
    setPlacing(placing === i ? null : i);
    if (placing !== null) $("today-board").scrollIntoView({ block: "nearest" });
  });
  $("today-placing-cancel").addEventListener("click", () => setPlacing(null));
  $("today-placing-now").addEventListener("click", () => {
    const preset = activity(placing);
    setPlacing(null);
    if (!preset) return;
    // "Log it now" means "I just did this": the same record a tap on the activity makes, not a block that runs on
    // into the future.
    logOne(preset);
  });
  // A mouse or pen can pick an activity up from the list; a tap still records it now.
  $("acts").addEventListener("pointerdown", (e) => {
    const tile = e.target.closest("button.act");
    const preset =
      tile && e.pointerType !== "touch" && e.button === 0
        ? ctx.settings().activities[tile.dataset.i]
        : null;
    if (preset) board.beginExternalDrag(e, { preset, dur: suggestDuration(preset.a) ?? NEW_DUR });
  });
  // A grid inside a closed disclosure cannot be measured, so it is drawn again when the disclosure is opened.
  const timeline = $("today-timeline-panel"),
    maximiseButton = $("today-timeline-maximise");
  let timelineArgs = null,
    maximised = false,
    closing = false,
    release = null,
    savedScrollY = 0;
  // Overdrive: the view settles in and releases out, and the now line breathes (CSS). Both are motion-only, so
  // reduced motion leaves the same view it had before.
  const mayAnimate = () =>
    typeof timeline.animate === "function" &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches;
  // It starts closed on a phone so the activity tiles follow the check-in; a wide screen may open it once there is
  // something to draw.
  let timelineTouched = false;
  timeline.addEventListener("toggle", () => {
    if (timeline.open && timelineArgs) renderTimeline(...timelineArgs);
  });
  timeline.querySelector("summary")?.addEventListener("click", () => (timelineTouched = true));
  // Maximising is the same panel and board filling the viewport, not a second timeline.
  function maximise() {
    if (maximised) return;
    if (!timeline.open) timeline.open = true;
    if (!timelineArgs) render();
    savedScrollY = window.scrollY;
    maximised = true;
    timeline.classList.add("is-maximised");
    timeline.setAttribute("role", "dialog");
    timeline.setAttribute("aria-modal", "true");
    timeline.setAttribute("aria-label", "Your day on a timeline");
    const summary = timeline.querySelector("summary");
    summary.setAttribute("aria-hidden", "true");
    summary.setAttribute("tabindex", "-1");
    document.documentElement.style.overflow = "hidden";
    document.documentElement.style.overscrollBehavior = "none";
    maximiseButton.textContent = "Exit";
    maximiseButton.setAttribute("aria-label", "Exit the maximised timeline view");
    maximiseButton.focus({ preventScroll: true });
    if (mayAnimate())
      timeline.animate(
        [
          { opacity: 0, transform: "translateY(6px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 220, easing: "cubic-bezier(0.2, 0.6, 0.2, 1)" },
      );
  }
  function exitMaximised({ focus = true, restoreScroll = true, immediate = false } = {}) {
    if (!maximised) return;
    if (immediate || !mayAnimate()) return finishExit(focus, restoreScroll);
    if (closing) return;
    closing = true;
    release = timeline.animate(
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "translateY(6px)" },
      ],
      { duration: 160, easing: "ease-in" },
    );
    release.onfinish = release.oncancel = () => finishExit(focus, restoreScroll);
  }
  function finishExit(focus, restoreScroll) {
    // A tab change can cut the release short, so drop any animation still running.
    if (release) {
      release.onfinish = release.oncancel = null;
      release.cancel();
      release = null;
    }
    closing = false;
    maximised = false;
    timeline.classList.remove("is-maximised");
    timeline.removeAttribute("role");
    timeline.removeAttribute("aria-modal");
    timeline.removeAttribute("aria-label");
    const summary = timeline.querySelector("summary");
    summary.removeAttribute("aria-hidden");
    summary.removeAttribute("tabindex");
    document.documentElement.style.overflow = "";
    document.documentElement.style.overscrollBehavior = "";
    maximiseButton.textContent = "Maximise";
    maximiseButton.setAttribute("aria-label", "Maximise the timeline view");
    if (restoreScroll !== false) window.scrollTo({ top: savedScrollY });
    if (focus) maximiseButton.focus({ preventScroll: true });
  }
  maximiseButton.addEventListener("click", () => (maximised ? exitMaximised() : maximise()));
  const focusable =
    'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  document.addEventListener("keydown", (e) => {
    // A native modal (the remove confirmation) owns Tab and Escape while it is open.
    if (document.querySelector("dialog[open]")) return;
    if (e.key === "Escape") {
      // The form sheet has its own Escape handler; an open form is never closed by the maximised view.
      if (!entryForm.hidden) return;
      if (placing !== null && !$("today-panel").hidden) return setPlacing(null);
      if (maximised) exitMaximised();
      return;
    }
    if (e.key !== "Tab" || !maximised || !entryForm.hidden) return;
    const items = [...timeline.querySelectorAll(focusable)].filter(
      (el) => el.offsetParent !== null && el.tabIndex >= 0,
    );
    if (!items.length) return;
    const first = items[0],
      last = items[items.length - 1],
      inside = timeline.contains(document.activeElement);
    if (e.shiftKey && (document.activeElement === first || !inside)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
      e.preventDefault();
      first.focus();
    }
  });
  function renderTimeline(d, S, left) {
    timelineArgs = [d, S, left];
    const k = key(),
      past = k !== ctx.today(),
      pending = forecast(ctx.store.all(), k, S).pending;
    const narrow = matchMedia("(max-width: 760px)").matches;
    if (!timeline.open && !timelineTouched && !narrow && (d.entries.length || pending.length)) {
      timeline.open = true;
      return; // the toggle event draws it
    }
    const coarse = matchMedia("(pointer: coarse)").matches;
    $("today-timeline-help").textContent = coarse
      ? "What you have logged is solid; what is still planned is dashed. Tap an activity, then a time. Use the handle on a block to move it; to change how long it took, press and hold its bottom edge, then drag: the points follow."
      : "What you have logged is solid; what is still planned is dashed. Drag an activity onto the timeline, or click one and then a time. Drag a block to move it, or its edge to change how long it took: the points follow.";
    setStable(
      palette,
      S.activities.length
        ? html`<h3 class="label">Your activities</h3>${S.activities.map((a, i) => html`<button type="button" class="cal-chip cal-preset${a.c < 0 ? " is-recovery" : ""}" data-preset="${i}" aria-pressed="${placing === i ? "true" : "false"}">${a.a}<span>${signed(a.c)}</span></button>`)}`
        : html``,
    );
    $("today-timeline-summary").textContent = pending.length
      ? `${d.entries.length} logged · ${pending.length} to do`
      : `${d.entries.length} logged`;
    board.render({
      editable: writable(),
      help: "Enter opens a logged activity to edit it, or marks a planned one as done. Up and down arrows move a block by 15 minutes, and Shift with Up or Down changes how long it lasts. Delete removes the focused activity, after asking you to confirm.",
      days: [
        {
          date: k,
          label: past ? fmtLongDay(k, S.locale) : "Today",
          value: `${minus(left)} left`,
          aria: `${past ? fmtLongDay(k, S.locale) : "Today"}: ${points(left)} left${left < 0 ? " (over your allowance)" : ""}`,
          today: !past,
          selected: true,
          warn: left < 0,
          blocks: [
            ...d.entries.map((e) => ({
              id: "log:" + e.id,
              title: e.a,
              cost: e.c,
              t: e.t,
              dur: e.dur,
              kind: "logged",
              tone: TONES.some((t) => t.id === e.col) ? e.col : undefined,
              editable: true,
              removable: true,
            })),
            ...pending.map((r) => ({
              id: "plan:" + r.id,
              title: r.a,
              cost: r.c,
              t: r.t,
              dur: r.dur,
              kind: "plan",
              tone: TONES.some((t) => t.id === r.col) ? r.col : undefined,
              editable: true,
              removable: true,
              hint: "tap to finish",
            })),
          ],
        },
      ],
    });
  }
  function nameCount() {
    const count = [...$("entry-name").value.trim()].length;
    $("entry-name-count").textContent = `${count} / 60 characters`;
    $("entry-name-count").classList.toggle("err", count > 60);
    $("entry-name").setAttribute("aria-invalid", String(count > 60));
    $("entry-name").setCustomValidity(count > 60 ? "Use at most 60 characters." : "");
  }
  $("entry-name").addEventListener("input", nameCount);
  $("entry-save-choice").addEventListener(
    "change",
    () => ($("entry-group-row").hidden = !$("entry-save-choice").checked),
  );
  const lengthPoints = followLength(
    ctx,
    $("entry-dur"),
    $("entry-cost"),
    $("entry-length-hint"),
    $("entry-effect"),
  );
  const sheet = sheetMode(entryForm, {
    onCancel: () => $("entry-cancel").click(),
    labelledBy: "entry-heading",
  });
  function edit(entry = null) {
    editing = entry;
    editingDate = key();
    entryForm.hidden = false;
    $("entry-heading").textContent = entry ? "Edit activity" : "Other activity";
    $("entry-name").value = entry?.a || "";
    $("entry-cost").value = entry?.c ?? 1;
    $("entry-time").value = entry?.t ?? (key() === ctx.today() ? hhmm(new Date()) : "");
    $("entry-dur").value = entry?.dur ?? "";
    lengthPoints.set(entry?.c, entry?.dur);
    $("entry-msg").textContent = "";
    $("entry-save-choice-row").hidden = !!entry;
    $("entry-save-choice").checked = false;
    $("entry-group-row").hidden = true;
    $("entry-group").value = "";
    nameCount();
    $("entry-name").focus();
  }
  function restoreDraft() {
    const draft = ctx.drafts?.get(`activity:${id()}`);
    if (!draft) return;
    edit(draft.original);
    $("entry-name").value = draft.a;
    $("entry-cost").value = draft.c;
    $("entry-time").value = draft.t;
    $("entry-dur").value = draft.dur ?? "";
    lengthPoints.refresh();
    $("entry-save-choice").checked = draft.saveChoice === true;
    $("entry-group").value = draft.group || "";
    $("entry-group-row").hidden = !$("entry-save-choice").checked;
    nameCount();
    $("entry-msg").textContent = "Unfinished activity draft restored.";
  }
  $("other-activity").addEventListener("click", () => edit());
  $("entry-cancel").addEventListener("click", () => {
    ctx.drafts?.remove(`activity:${id()}`);
    editing = null;
    entryForm.hidden = true;
    backToTimeline();
  });
  entryForm.addEventListener("input", () =>
    ctx.drafts?.put(`activity:${id()}`, {
      original: editing,
      a: $("entry-name").value,
      c: $("entry-cost").value,
      t: $("entry-time").value,
      dur: $("entry-dur").value,
      saveChoice: $("entry-save-choice").checked,
      group: $("entry-group").value,
    }),
  );
  entryForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (editingDate !== key()) {
      render();
      ctx.toast("The day changed. Your unfinished activity is kept on the previous day.");
      return;
    }
    const original = ctx.store.view(id());
    const changes = {
      a: $("entry-name").value.trim(),
      c: Number($("entry-cost").value),
      t: $("entry-time").value,
    };
    if (
      !changes.a ||
      [...changes.a].length > 60 ||
      !Number.isInteger(changes.c) ||
      changes.c < -10 ||
      changes.c > 10
    ) {
      $("entry-msg").textContent = copy(
        "Use a name of 1–60 characters and whole-number points from −10 to 10.",
      );
      return;
    }
    const durText = $("entry-dur").value.trim(),
      dur = durText === "" ? null : Number(durText);
    if (dur !== null && !validDur(dur)) {
      $("entry-msg").textContent =
        "Use a whole number of minutes from 5 to 1440, or leave the duration empty.";
      return;
    }
    if (dur !== null && toMinutes(changes.t) !== null && toMinutes(changes.t) + dur > DAY) {
      $("entry-msg").textContent =
        "That would run past midnight. Start earlier or shorten the duration.";
      return;
    }
    if (dur !== null || editing?.dur != null) changes.dur = dur;
    const saveChoice = !editing && $("entry-save-choice").checked;
    const group = $("entry-group").value.trim();
    const settings = ctx.store.view("settings"),
      activities = ctx.settings().activities;
    if (
      saveChoice &&
      (activities.some((x) => x.a.toLowerCase() === changes.a.toLowerCase()) ||
        activities.length >= LIMITS.items)
    ) {
      $("entry-msg").textContent =
        "This name already exists, or your activity list is full. Untick Also add to record it once, or edit your list in Account.";
      return;
    }
    const previous = editing,
      target = id(),
      stamp = { budget: ctx.settings().budget, sleepPenalty: ctx.settings().sleepPenalty };
    if (previous && !day().entries.some((x) => x.id === previous.id)) {
      $("entry-msg").textContent =
        "This activity was removed. Cancel or log it as an Other activity.";
      return;
    }
    const changed = previous
      ? Object.fromEntries(Object.entries(changes).filter(([k, v]) => v !== previous[k]))
      : changes;
    const arg = previous ? { id: previous.id, changes: changed } : { id: uid(), ...changes };
    const ticket = op(previous ? "editEntry" : "addEntry", arg, previous);
    ctx.drafts?.remove(`activity:${target}`);
    editing = null;
    entryForm.hidden = true;
    backToTimeline();
    ctx.toast(
      previous ? `Updated ${changes.a}.` : `Logged ${changes.a}.`,
      previous
        ? {
            label: "Undo correction",
            fn: () =>
              ctx.store.dispatch({
                id: target,
                type: "editEntry",
                arg: {
                  id: previous.id,
                  changes: Object.fromEntries(
                    Object.keys(changed).map((k) => [
                      k,
                      previous[k] === undefined && k === "dur" ? null : previous[k],
                    ]),
                  ),
                },
                before: changes,
                original,
                stamp,
              }),
          }
        : undefined,
    );
    if (saveChoice) {
      const added = { id: uid(), a: changes.a, c: changes.c, ...(group ? { g: group } : {}) };
      const choice = ctx.store.dispatch({
        id: "settings",
        type: "settingsPatch",
        arg: { activities: [...activities, added] },
        before: { activities: settings?.activities },
        original: settings,
      });
      choice.then(() => {
        const failed = ctx.store.failures().some((f) => f.id === "settings");
        ctx.toast(
          failed
            ? "Activity captured separately. Your reusable choice needs attention in Held changes."
            : "Reusable activity choice queued separately; check saving status.",
        );
      });
    }
    await ticket;
  });
  function entryAction(e) {
    const b = e.target.closest("[data-entry]");
    if (!b) return;
    const entries = day().entries,
      index = entries.findIndex((x) => x.id === b.dataset.entry),
      entry = entries[index];
    if (!entry) return;
    if (b.dataset.action === "edit") {
      edit(entry);
      return;
    }
    removeEntry(entry);
    if (e.currentTarget.id === "energy-activity-pills") {
      const buttons = $("energy-activity-pills").querySelectorAll('[data-action="edit"]');
      (buttons[Math.min(index, buttons.length - 1)] || $("other-activity")).focus();
    }
  }
  $("entries").addEventListener("click", entryAction);
  $("energy-activity-pills").addEventListener("click", entryAction);

  $("day-prev").addEventListener("click", () => open(addDays(key(), -1)));
  $("day-next").addEventListener("click", () => {
    if (key() < ctx.today()) open(addDays(key(), 1));
  });
  $("day-back").addEventListener("click", () => open(ctx.today()));
  // The date reads in the person's own format; tapping it opens the native picker underneath.
  $("day-date")
    .closest("label")
    .addEventListener("click", (e) => {
      if (e.target === $("day-pick")) return;
      e.preventDefault();
      try {
        $("day-pick").showPicker();
      } catch {
        $("day-pick").focus();
      }
    });
  $("day-pick").addEventListener("change", (e) => {
    const v = e.target.value;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v <= ctx.today()) open(v);
    else render();
  });

  const actButton = ({ item: x, i }) =>
    html`<button class="act${x.c < 0 ? " rec" : ""}" data-i="${i}"><span>${x.a}</span><span class="c">${signed(x.c)}<span class="sr-only"> ${energyWords(themeOf(ctx)).plural}</span></span><span class="activity-add" aria-hidden="true"><span>Record</span><b>+</b></span></button>`;
  // An activity already logged on this day: green, how many times, and − / + to take one off or add another.
  const selectedCard = (count, { item: x, i }) =>
    html`<div class="act on${x.c < 0 ? " rec" : ""}"><span class="name">${x.a}</span><span class="c">${signed(x.c)}<span class="sr-only"> ${energyWords(themeOf(ctx)).plural}</span></span><span class="stepper"><button type="button" class="step" data-step="-1" data-i="${i}" aria-label="Remove one ${x.a}">−</button><b class="count"><span aria-hidden="true">×${count}</span><span class="sr-only">${count} ${count === 1 ? "time" : "times"} logged</span></b><button type="button" class="step" data-step="1" data-i="${i}" aria-label="Add one more ${x.a}">+</button></span></div>`;
  // Long lists get a search box, a favourites row (most and latest used), sections by group and "Show more" paging.
  // Short lists look exactly as before. Buttons keep their index into the settings list, so tapping is unchanged.
  function renderActivities(S) {
    const all = groupItems(S.activities),
      names =
        all.length > 1 || all[0].name ? all.map((g) => ({ name: g.name, n: g.rows.length })) : [];
    if (groupFilter && !names.some((g) => g.name === groupFilter)) groupFilter = ""; // that group no longer exists
    const rows = groupFilter
        ? all.find((g) => g.name === groupFilter).rows
        : S.activities.map((item, i) => ({ item, i })),
      long = S.activities.length > PICKER.searchFrom;
    $("act-search-row").hidden = !long;
    const q = long ? query.trim() : "";
    // Favourites come from other days, so the row stays put while you log today.
    // A logged activity changes in place (green, ×count, − and +) rather than moving, so nothing shifts under a finger.
    const { count, selected } = selection(
      S.activities.map((item, i) => ({ item, i })),
      day().entries,
    );
    const favs =
      !q && !groupFilter && long
        ? favourites(
            rows.map((r) => r.item.a),
            usage(
              Object.fromEntries(Object.entries(ctx.store.all()).filter(([k]) => k !== id())),
              ctx.today(),
            ).acts,
          ).map((n) => rows.find((r) => r.item.a === n))
        : [];
    const found = q ? rows.filter((r) => matches(q, r.item.a + " " + (r.item.g || ""))) : rows;
    const sections = (
      q
        ? [{ key: "search", name: "", rows: found, size: PICKER.searchPage }]
        : groupFilter
          ? [{ key: "g:" + groupFilter, name: "", rows, size: PICKER.searchPage }]
          : all.map((g) => ({ key: "g:" + g.name, name: g.name, rows: g.rows, size: PICKER.page }))
    ).filter((s) => s.rows.length || (!q && !groupFilter && !s.name));
    const listKey = JSON.stringify([
      S.activities,
      themeOf(ctx),
      q,
      groupFilter,
      favs.map((f) => f.i),
      [...more],
      [...closed],
      long,
      selected.map((r) => [r.i, count.get(r.item.a)]),
    ]);
    if (listKey === actsKey) return; // only rebuild the buttons when something shown has changed
    actsKey = listKey;
    // Rebuilding the buttons would drop the keyboard's place: note which one it was on and return to it afterwards.
    const held = document.activeElement,
      heldFilter = $("act-filter").contains(held) ? held.dataset.filter : null,
      heldTile =
        $("acts").contains(held) && held.dataset.i !== undefined
          ? { i: held.dataset.i, step: held.dataset.step }
          : null;
    // One tap on a group narrows the list to it; tapping it again, or "All", brings everything back.
    $("act-filter").hidden = names.length < 2;
    setHTML(
      $("act-filter"),
      html`<button type="button" class="pill" data-filter="" aria-pressed="${!groupFilter}">All <span class="meta">${S.activities.length}</span></button>${names.map((g) => html`<button type="button" class="pill" data-filter="${g.name}" aria-pressed="${groupFilter === g.name}">${g.name} <span class="meta">${g.n}</span></button>`)}`,
    );
    const tile = (r) => (count.get(r.item.a) ? selectedCard(count.get(r.item.a), r) : actButton(r));
    const grid = (list) => html`<div class="acts">${list.map(tile)}</div>`;
    const part = (s) => {
      const shown = more.get(s.key) ?? s.size,
        hide = s.rows.length - shown;
      const body = html`${grid(s.rows.slice(0, shown))}${hide > 0 ? html`<button class="secondary small" data-more="${s.key}">Show ${Math.min(hide, s.size)} more of ${s.rows.length}</button>` : ""}`;
      return s.name
        ? html`<details class="act-group" data-group="${s.key}"${closed.has(s.key) ? "" : " open"}><summary>${s.name} <span class="meta">${s.rows.length}</span></summary>${body}</details>`
        : body;
    };
    setHTML(
      $("acts"),
      html`${favs.length ? html`<div class="act-fav"><h3 class="label">Frequent and recent</h3>${grid(favs)}</div>` : ""}${sections.map(part)}${q && !found.length ? html`<p class="empty">No activity matches${groupFilter ? ` in ${groupFilter}. Choose All to search every group` : ""}. Use Other activity to log it once.</p>` : ""}`,
    );
    $("noacts").hidden = S.activities.length > 0;
    if (heldFilter != null)
      [...$("act-filter").children]
        .find((b) => b.dataset.filter === heldFilter)
        ?.focus({ preventScroll: true });
    if (heldTile) {
      // A tile that was just logged is now a card: land on its "+", so another tap logs it again.
      const at = (step) => $("acts").querySelector(`[data-step="${step}"][data-i="${heldTile.i}"]`);
      (heldTile.step && at(heldTile.step)
        ? at(heldTile.step)
        : at("1") || $("acts").querySelector(`button.act[data-i="${heldTile.i}"]`)
      )?.focus({ preventScroll: true });
    }
  }

  function render() {
    applyWelcomeWording();
    if (!entryForm.hidden && editingDate !== key()) {
      editing = null;
      entryForm.hidden = true;
    }
    const S = ctx.settings(),
      d = day(),
      k = key(),
      past = k !== ctx.today();
    const view = past ? "" : normaliseProfile(ctx.store.view("settings")?.profile).todayView;
    const panel = $("today-panel"),
      plan = $("today-plan"),
      capturePanel = $("today-capture");
    const focusedView = view === "both" || view === "symptoms";
    $("view-heading").textContent = focusedView ? "Today" : $("t-today").dataset.heading;
    $("view-description").textContent = focusedView ? "" : $("t-today").dataset.description;
    if (panel.dataset.view !== view) {
      panel.dataset.view = view;
      if (view === "both") capturePanel.after(plan);
      else $("energy-flow").after(plan);
    }
    renderCapture(past);
    renderObservation();
    const budget = d.budget ?? S.budget,
      spent = used(d),
      cap = capOf(d, S),
      committed = forecast(ctx.store.all(), k, S).committed,
      left = cap - spent - committed,
      beforeWork = left + committed;

    $("day-label").textContent = past ? fmtLongDay(k, S.locale) : "Today";
    $("day-pick").value = k;
    $("day-date").textContent = past ? "Change day" : fmtLongDay(k, S.locale); // the person's date format, not the browser's
    $("day-pick").max = ctx.today();
    $("day-next").disabled = !past;
    $("day-notice").hidden = !past;
    $("act-time-row").hidden = !past;

    const collapsed = !!d.status && !changing;
    $("checkin").hidden = collapsed;
    $("checkin-done").hidden = !collapsed;
    if (collapsed) {
      const c = d.statusPenalty || 0;
      setHTML(
        $("checkin-done-text"),
        html`<span class="dot ${d.status}"></span><b>${named(d.status)}</b> · ${c ? `−${points(c)}` : copy("full points")}`,
      );
    }
    document.querySelectorAll("#checkin button").forEach((b) => {
      b.setAttribute("aria-pressed", b.dataset.s === d.status);
      const cost = S[b.dataset.s + "Penalty"] || 0; // green never costs anything
      b.querySelector(".cost").textContent = cost ? `−${points(cost)}` : copy("Full points");
    });
    const took = d.statusPenalty || 0;
    $("advice").textContent = d.status
      ? ADVICE[d.status] +
        (took
          ? ` ${d.status[0].toUpperCase() + d.status.slice(1)} takes ${points(took)} off ${past ? "this day" : "today"}.`
          : "")
      : past
        ? "No check-in for this day."
        : "How are you starting today? Pick one.";
    $("sleep").checked = !!d.poorSleep;
    const sleepCost = d.sleepPenalty ?? S.sleepPenalty,
      when = past ? "this day" : "today";
    $("sleep-title").textContent = past ? "Slept badly that night" : "Slept badly last night";
    $("sleep-label").textContent = !sleepCost
      ? copy("Recorded only: costs no points")
      : d.poorSleep
        ? `Taking ${points(sleepCost)} off ${when}`
        : `Takes ${points(sleepCost)} off ${when}`;
    setHTML($("left"), html`${left} <small>of ${cap}</small>`);
    $("balance-label").textContent = copy(balanceLabel(left, cap));
    document.querySelector(".energy-spoon").toggleAttribute("hidden", themeOf(ctx) !== "spoons");
    renderOngoing(ctx, $("today-ongoing"));
    if (view === "energy") $("today-ongoing").hidden = true;
    $("spentline").textContent = `Net ${signed(spent)}`;

    // The ring is a view of the saved allowance, not a target. Keep the actual
    // number unbounded when recovery takes it above the allowance or spending below zero.
    const fraction = cap > 0 ? Math.max(0, Math.min(1, left / cap)) : 0;
    $("energy-progress").setAttribute("stroke-dasharray", `${fraction * 100} 100`);
    $("energy-visual").dataset.level =
      left < 0 ? "over" : left === 0 ? "empty" : left <= 3 ? "low" : "ready";
    $("energy-caption").textContent =
      left < 0
        ? "Beyond your planned allowance"
        : left > cap
          ? copy("Recovery added points back")
          : left === 0
            ? "Your balance, without judgement"
            : "Your own planning aid";
    $("energy-entry-count").textContent =
      `${d.entries.length} ${d.entries.length === 1 ? "activity" : "activities"} logged`;

    renderEnergyFlow(ctx, d, S, committed);
    renderTodayPlan(ctx, k, view === "both");
    const cells = $("cells");
    // Updated in place so the bar eases between states instead of being rebuilt (which looked like a flash).
    cells.style.gridTemplateColumns = `repeat(${Math.min(budget, 15)},1fr)`;
    while (cells.children.length < budget)
      cells.append(Object.assign(document.createElement("div"), { className: "cell" }));
    while (cells.children.length > budget) cells.lastChild.remove();
    [...cells.children].forEach((c, i) => {
      if (themeOf(ctx) === "spoons" && !c.firstChild)
        setHTML(c, html`<svg viewBox="0 0 24 24"><path d="${SPOON_PATH}"/></svg>`);
      else if (themeOf(ctx) !== "spoons") c.replaceChildren();
      c.className =
        i >= cap
          ? "cell lost"
          : i >= Math.max(0, beforeWork)
            ? "cell spent"
            : i >= Math.max(0, left)
              ? "cell reserved"
              : "cell";
    });
    cells.className = "cells" + (left <= 0 ? " out" : left <= 3 ? " low" : "");

    renderActivities(S);
    renderOnboarding(past);
    renderWeekly(past);
    renderTimeline(d, S, left);

    $("activity-log").hidden = !d.entries.length;
    $("energy-activities").hidden = !d.entries.length;
    // Keep keyboard focus on unchanged pills when background sync re-renders Today.
    const nextPillsKey = JSON.stringify([key(), d.entries, themeOf(ctx)]);
    if (pillsKey !== nextPillsKey) {
      pillsKey = nextPillsKey;
      setHTML(
        $("energy-activity-pills"),
        html`${d.entries.map((e) => html`<li class="energy-activity-pill${e.c < 0 ? " recovery" : ""}"><button type="button" class="energy-activity-edit" data-entry="${e.id}" data-action="edit" aria-label="Edit ${e.a}${e.t ? ` at ${e.t}` : ""}" title="Edit ${e.a}"><span class="energy-activity-name">${e.a}</span><span class="energy-activity-detail">${slotText(e) ? html`<time>${slotText(e)}</time>` : ""}<b>${signed(e.c)}<span class="sr-only"> ${energyWords(themeOf(ctx)).plural}</span></b></span></button><button type="button" class="energy-activity-remove" data-entry="${e.id}" data-action="remove" aria-label="Remove ${e.a}${e.t ? ` at ${e.t}` : ""}" title="Remove ${e.a}"><span aria-hidden="true">×</span></button></li>`)}`,
      );
    }
    setHTML(
      $("entries"),
      html`${d.entries.map((e, i) => html`<li><div class="logged-activity"><span class="meta logged-time">${slotText(e) || "Time not set"}</span><span class="logged-name">${e.a}</span><b class="logged-cost">${signed(e.c)}<span class="sr-only"> ${energyWords(themeOf(ctx)).plural}</span></b></div><div class="logged-actions"><button type="button" class="secondary logged-edit" data-entry="${e.id}" data-action="edit" aria-label="Edit ${e.a}">Edit</button><button type="button" class="secondary logged-remove" data-entry="${e.id}" data-action="remove" aria-label="Remove ${e.a}">Remove</button></div></li>`)}`,
    );
  }

  function renderWeekly(past) {
    const raw = ctx.store.view("settings"),
      profile = normaliseProfile(raw?.profile),
      today = ctx.today();
    const weekday = (new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7,
      week = addDays(today, -weekday);
    const to = addDays(today, -1),
      from = addDays(to, -6),
      data = historyInsights(ctx.store.all(), ctx.settings(), today, { from, to });
    const visible =
      !past &&
      profile.weeklyReview &&
      profile.reviewDismissedWeek !== week &&
      data.metrics.checked >= 3;
    $("weekly-review").hidden = !visible;
    if (!visible) return;
    // The roundup's finding looks back four weeks: one week is too few days for a comparison.
    const top = arrange(
      findings(
        historyInsights(ctx.store.all(), ctx.settings(), today, { from: addDays(to, -27), to })
          .days,
        ctx.store.all(),
        ctx.settings(),
        today,
        themeOf(ctx),
      ),
      raw?.findingFeedback,
    ).shown[0];
    setHTML(
      $("weekly-review"),
      html`<h2>Look back at your week</h2><p>${data.metrics.checked} of 7 days with check-ins · ${data.metrics.episodes} episodes · ${data.days.reduce((n, d) => n + d.entries.length, 0)} activities recorded. ${data.metrics.checked < 5 ? "Limited records for this period. " : ""}These counts describe your log.</p>${top ? html`<p class="weekly-finding"><b>Over the last four weeks:</b> ${top.title}. ${top.say}</p>` : ""}<div class="row"><button class="primary" data-review-open>Review these seven days</button><button class="secondary" data-review-dismiss>Not this week</button><button class="secondary" data-review-disable>Turn off weekly reviews</button></div>`,
    );
  }
  $("weekly-review").addEventListener("click", (e) => {
    const raw = ctx.store.view("settings"),
      profile = normaliseProfile(raw?.profile),
      today = ctx.today();
    const weekday = (new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7;
    if (e.target.closest("[data-review-open]")) {
      ctx.store.dispatch({
        id: "settings",
        type: "settingsPatch",
        arg: { profile: { ...profile, reviewDismissedWeek: addDays(today, -weekday) } },
        before: { profile: raw?.profile },
        original: raw,
      });
      const to = addDays(today, -1);
      ctx.openHistoryPeriod(addDays(to, -6), to);
    } else if (e.target.closest("[data-review-dismiss],[data-review-disable]")) {
      const next = {
        ...profile,
        ...(e.target.closest("[data-review-disable]")
          ? { weeklyReview: false }
          : { reviewDismissedWeek: addDays(today, -weekday) }),
      };
      ctx.store.dispatch({
        id: "settings",
        type: "settingsPatch",
        arg: { profile: next },
        before: { profile: raw?.profile },
        original: raw,
      });
    }
  });
  function renderOnboarding(past) {
    const raw = ctx.store.view("settings"),
      ob = raw?.onboarding || {},
      days = listDays(ctx.store.all());
    const checked = days.some((x) => x.status),
      logged = days.some((x) => x.entries.length),
      done = checked && logged;
    // Shown to an account that hasn't made its first check-in and log yet; once both are done it stays up, all ticked,
    // until the app is next opened, so it doesn't vanish under the person's finger.
    const show = !!raw && !ob.dismissed && !past && (!done || onboardingSeen);
    $("onboarding").hidden = !show;
    if (!show) return;
    onboardingSeen = true;
    $("onboarding-title").textContent = done ? "You're set for today." : "Get started";
    $("step-checkin").classList.toggle("done", checked);
    $("step-activity").classList.toggle("done", logged);
  }

  return {
    render,
    reopenSetup() {
      try {
        patchSettings({
          onboarding: { ...(ctx.store.view("settings")?.onboarding || {}), dismissed: false },
        });
      } catch (error) {
        ctx.toast(error.message); // Help is exempt from the read-only guard, so the store's refusal arrives here
        return;
      }
      onboardingSeen = true;
      open(ctx.today());
    },
    open,
    day: () => viewDate,
    snapshot: () => ({
      day: viewDate,
      query,
      groupFilter,
      more: [...more],
      closed: [...closed],
      time: $("act-time").value,
    }),
    show() {
      if (entryForm.hidden) restoreDraft();
      render();
    },
    hide() {
      // Leaving the tab must release the view at once: no leftover overlay and no scroll jump on the next tab.
      exitMaximised({ focus: false, restoreScroll: false, immediate: true });
    },
  };
}
