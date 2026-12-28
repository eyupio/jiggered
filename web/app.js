// The page: who is signed in, the tabs, and the wiring between the views and the sync store.

import {
  api,
  $,
  fmtLongDay,
  fmtWhen,
  setPageUser,
  html,
  setHTML,
  downloadFile,
  withBusy,
} from "./util.js";
import {
  openDeviceStorage,
  createDrafts,
  claimEditingTab,
  purgeDeviceStorage,
  PURGE_KEY,
} from "./device.js";
import { createStore } from "./sync.js";
import { normaliseSettings, resolveSettings, DEFAULTS, dkey, isDayId } from "./model.js";
import * as dashboardView from "./dashboard.js";
import * as todayView from "./today.js";
import * as planView from "./planner.js";
import * as episodesView from "./episodes.js";
import * as historyView from "./history.js";
import * as accountView from "./account.js";
import * as helpView from "./help.js";
import * as toolsView from "./tools.js";
import { initTooltips } from "./tooltips.js";
import { initDefaultsNotice } from "./defaults-notice.js";
import { profileInitials, normaliseProfile } from "./profile.js";
import { createViewState, clearViewState } from "./view-state.js";
// admin.js is only loaded, and its tab only created, for admins: see syncAdmin

const ME_KEY = "jiggered:me";
const legacyStorage = (() => {
  try {
    const s = window.localStorage;
    s.setItem("jiggered:probe", "1");
    s.removeItem("jiggered:probe");
    return s;
  } catch {
    return null;
  }
})();
const remember = (me) => {
  try {
    legacyStorage && legacyStorage.setItem(ME_KEY, JSON.stringify(me));
  } catch {
    /* ignore */
  }
};
const recall = () => {
  try {
    return JSON.parse(legacyStorage.getItem(ME_KEY) || "null");
  } catch {
    return null;
  }
};
const forget = () => {
  try {
    legacyStorage && legacyStorage.removeItem(ME_KEY);
  } catch {
    /* ignore */
  }
};

const SIGN_IN = "sign-in"; // getMe's answer when the browser is being sent to the sign-in page

// Who is signed in. Offline, fall back to who this device last saw so the app still opens;
// null means nobody is known here and the server can't be reached.
let meProblem = ""; // why the server could not say who is signed in, when it answered at all
async function getMe() {
  let r = null;
  try {
    r = await fetch("/api/me", { credentials: "same-origin", signal: AbortSignal.timeout(6000) });
  } catch {
    /* offline, or too slow to wait for */
  }
  if (r && !r.ok && r.status !== 401) meProblem = `HTTP ${r.status}`;
  if (r && r.status === 401) {
    forget();
    try {
      clearViewState(window.sessionStorage);
    } catch {}
    try {
      await purgeDeviceStorage(legacyStorage);
      location.href = "/login?e=expired";
    } catch {
      fatal(
        "Signed out, but this browser could not remove its device copy. Clear site data before sharing this device.",
      );
    }
    return SIGN_IN;
  }
  if (r && r.ok) {
    const me = await r.json();
    remember(me);
    return me;
  }
  return recall();
}

function fatal(text, { retry = false } = {}) {
  document.body.classList.remove("app-loading");
  const p = Object.assign(document.createElement("p"), { className: "fatal", textContent: text });
  const parts = [p];
  if (retry) {
    // A page that says "try again later" with nothing to press is a dead end.
    const again = Object.assign(document.createElement("button"), {
      className: "primary",
      type: "button",
      textContent: "Try again",
    });
    again.addEventListener("click", () => location.reload());
    parts.push(again);
  }
  document.querySelector(".wrap").replaceChildren(...parts);
}

(async function boot() {
  const me = await getMe();
  if (me === SIGN_IN) return;
  if (!me) {
    fatal(
      meProblem
        ? `The server isn't answering properly (${meProblem}). Nothing you saved has been lost. Try again in a moment.`
        : "Can't reach the server, and nobody has signed in on this device yet. Connect once to get started.",
      { retry: true },
    );
    return;
  }
  setPageUser(me.id);
  let tabStorage;
  try {
    tabStorage = window.sessionStorage;
  } catch {}
  const ui = createViewState(me, tabStorage);
  let ready = false;
  $("who").textContent = me.username;
  $("who-initials").textContent = profileInitials(me.username);
  $("today").textContent = fmtLongDay(dkey(new Date()), "en-GB");

  // A temporary password was just handed out: nothing else works until it is changed.
  if (me.must_change_password) {
    document.body.classList.remove("app-loading");
    $("view-heading").textContent = "A space of your own.";
    $("view-description").textContent = "Choose a new password, then make yourself at home.";
    $("tabs").hidden = true;
    document.querySelectorAll("section[id$=-panel]").forEach((p) => {
      p.hidden = p.id !== "account-panel";
    });
    document.querySelectorAll("#account-panel > .panel:not(#pw-panel)").forEach((p) => {
      p.hidden = true;
    });
    $("sync").hidden = true;
    document
      .querySelectorAll("header [data-help], [data-menu-go], [data-menu-tool]")
      .forEach((b) => {
        b.hidden = true;
      }); // nothing to open until the password is changed; the menu keeps only "Sign out"
    $("banner").hidden = false;
    $("banner").classList.add("welcome");
    $("banner").textContent =
      "Welcome to Jiggered. Choose a new password to continue (the one you were given was temporary). Then one tap checks you in.";
    $("account-panel").hidden = false;
    accountView.init({
      me,
      settings: () => normaliseSettings(),
      store: null,
      today: () => dkey(new Date()),
    });
    // The account view adds its own panels (such as Sign-in security) while starting; none of them can work yet.
    document.querySelectorAll("#account-panel > .panel:not(#pw-panel)").forEach((p) => {
      p.hidden = true;
    });
    $("pw-cur-label").textContent = "Temporary password (the one you were given)";
    $("pw-hint").textContent = "At least 8 characters.";
    $("pw-cur").focus();
    return;
  }

  // Several things can notice at once that the session has ended; the browser should be sent to sign in only once.
  let leaving = false;
  const toSignIn = async (reason) => {
    if (leaving) return;
    leaving = true;
    forget();
    // Remove sensitive rendered content immediately, even if device storage fails.
    document.querySelector(".wrap").hidden = true;
    try {
      await store.clear();
      drafts.clear();
      ui.clear();
      await purgeDeviceStorage(legacyStorage);
      try {
        sessionStorage.removeItem(`jiggered:nav:${me.id}`);
      } catch {}
      // Say why, if we know: a bare sign-in page after a click looks like a crash.
      location.href = typeof reason === "string" ? `/login?e=${reason}` : "/login";
    } catch {
      fatal(
        "Signed out, but this browser could not remove its device copy. Clear site data before sharing this device.",
      );
      document.querySelector(".wrap").hidden = false;
    }
  };

  const coordination = await claimEditingTab(navigator.locks, "jiggered-editor");
  const storage = await openDeviceStorage({
    coordination,
    legacy: legacyStorage,
    userId: me.id,
    username: me.username,
  });
  let draftError = storage?.legacyCopies?.(me.id, me.username).length
    ? "An older build has a different device copy. Download the device copy, then close the older tab; neither copy has been discarded."
    : "";
  const drafts = createDrafts({
    storage,
    userId: me.id,
    username: me.username,
    onError: (message) => {
      draftError = message?.message || String(message);
      updateSync();
    },
  });
  const store = createStore({
    storage,
    onChange: () => {
      if (!ready) return;
      renderHeader();
      renderActive();
      updateSync();
    },
    onAuthLost: () => toSignIn("expired"),
    onTask: (event) => {
      if (!ready) return;
      ctx.measure(event);
      if (active === "account") views.account.refreshUsage();
    },
  });

  storage?.onChange?.(() => {
    if (storage.writable === false && legacyStorage?.getItem(ME_KEY) == null) toSignIn();
    else store.refreshDevice();
  });
  addEventListener("storage", (e) => {
    if (e.key === PURGE_KEY) toSignIn();
  });
  // Read-only tabs can browse and download. They never edit drafts or send writes.
  const readOnlyMessage =
    "This tab is read-only because another Jiggered tab is editing. Close it, then reload this one to edit here.";
  for (const type of ["click", "submit", "input", "change", "pointerdown", "keydown"])
    document.addEventListener(
      type,
      (e) => {
        if (!store.status().readOnly && !store.status().restoring) return;
        const target = e.target;
        const safe = target.closest?.(
          "#tabs,[data-plan-day],#plan-span,[data-open-plan],#signout,#account-menu,#help-panel,[data-help],.help-tip,.daynav,#history-panel,#tool-launcher,#tool-back,#account-shortcuts,#export-device,#export-all,#day-back,[data-settings],#entry-cancel,#tab-reload",
        );
        if (safe) return;
        if (target.closest?.("button,input,textarea,select,form,.drag-handle")) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (type === "click" || type === "submit" || type === "change") toast(readOnlyMessage);
        }
      },
      true,
    );
  if (!coordination.writable) {
    const notice = document.createElement("div");
    notice.className = "notice";
    notice.setAttribute("role", "status");
    notice.textContent = coordination.reason + " ";
    const reload = document.createElement("button");
    reload.id = "tab-reload";
    reload.className = "secondary";
    reload.textContent = "Reload to edit here";
    reload.onclick = () => location.reload();
    notice.append(reload);
    $("tabs").before(notice);
    document
      .querySelectorAll(
        "#today-panel input,#epform input,#epform textarea,#epform select,#setform input,#setform textarea,#setform select",
      )
      .forEach((el) => (el.readOnly = true));
  }

  let sharedDefaults = DEFAULTS;
  try {
    const cached = JSON.parse(
      storage?.getItem(`jiggered:defaults:${me.id}:${me.username}`) || "null",
    );
    if (cached) sharedDefaults = normaliseSettings(cached);
  } catch {
    /* use factory fallback */
  }
  let defaultsTag = "";
  async function loadDefaults() {
    let fresh = false,
      fallback = false;
    try {
      const r = await fetch("/api/defaults", {
        credentials: "same-origin",
        headers: { "X-Jiggered-User": String(me.id) },
        signal: AbortSignal.timeout(6000),
      });
      if (r.ok) {
        fresh = true;
        fallback = r.headers.get("X-Jiggered-Defaults-Fallback") === "true";
        sharedDefaults = normaliseSettings(await r.json());
        defaultsTag = r.headers.get("ETag") || "";
        await storage?.setItem(
          `jiggered:defaults:${me.id}:${me.username}`,
          JSON.stringify(sharedDefaults),
        );
      }
    } catch {
      /* offline fallback */
    }
    return { body: sharedDefaults, tag: defaultsTag, fresh, fallback };
  }
  let settingsKey, settingsVal;
  let usageConsent = false;
  void api("GET", "/api/me/usage-consent").then((r) => {
    usageConsent = r.ok && r.data.available === true && r.data.enabled === true;
  });
  const ctx = {
    setUsageConsent(value) {
      usageConsent = value === true;
    },
    measure(event) {
      if (usageConsent) void api("POST", "/api/me/usage", { event });
    },
    me,
    ui,
    store,
    drafts,
    defaults: () => sharedDefaults,
    legacyCopies: () => storage?.legacyCopies?.(me.id, me.username) || [],
    loadDefaults,
    setDefaults(value, tag) {
      sharedDefaults = value;
      defaultsTag = tag;
      renderActive();
    },
    today: () => dkey(new Date()),
    settings() {
      // the same object until the stored settings change
      const raw = store.view("settings"),
        k = JSON.stringify([raw ?? null, sharedDefaults]);
      if (k !== settingsKey) {
        settingsKey = k;
        settingsVal = resolveSettings(raw, sharedDefaults);
      }
      return settingsVal;
    },
    toast,
    go,
    tab: () => active, // the tab on screen, for a form that wants to say where "back" goes
    back() {
      go(views[beforeHelp] && beforeHelp !== "help" ? beforeHelp : "dashboard");
    },
    leave: toSignIn,
    openHistoryPeriod(from, to) {
      go("history");
      views.history.openPeriod(from, to);
    },
    reopenSetup() {
      go("today");
      views.today.reopenSetup();
    },
    openDay(date) {
      go("today");
      views.today.open(date);
    },
    openPlan(date) {
      views.plan.openDay(date);
    },
    adjustPlan(id) {
      if (store.view(id)) views.plan.openDay(ctx.today(), id);
    },
    editEpisode(id) {
      views.episode.edit(id);
    },
    editSettings(section) {
      go("account");
      views.account.focus(section);
    },
    openLens(lens) {
      go("dashboard");
      views.dashboard.showLens(lens);
    },
    openTool(id) {
      go("tools");
      views.tools.open(id);
    },
  };
  // Constructors also restore drafts and selected records, so give them the final
  // initial snapshot instead of letting a late network response replace defaults.
  store.hydrate(me.id, me.username);
  // Do not hold the first paint hostage to a hung connection: after 3s show this device's copy;
  // the load keeps going in the background and updates the screen when it arrives.
  await Promise.race([
    Promise.all([loadDefaults(), store.load()]),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
  if (leaving) return;
  const notice = initDefaultsNotice(ctx, {
    canWrite: () => coordination.writable && !store.status().restoring,
  });
  const tooltips = initTooltips(ctx);
  const views = {
    dashboard: dashboardView.init(ctx),
    today: todayView.init(ctx),
    plan: planView.init(ctx),
    episode: episodesView.init(ctx),
    history: historyView.init(ctx),
    account: accountView.init(ctx),
    tools: toolsView.init(ctx),
    help: helpView.init(ctx),
  };

  const scrolls = { ...ui.get("nav").scrolls };
  let active = "dashboard",
    beforeHelp = "dashboard";
  function positionDefaultsOffer() {
    const offer = $("defaults-notice"),
      today = $("today-panel"),
      anchor =
        active === "today" && ["symptoms", "both"].includes(today.dataset.view)
          ? today
          : $("recovery");
    if (anchor.nextElementSibling !== offer) anchor.after(offer);
  }
  function go(tab) {
    if (tab === "help" && active !== "help") beforeHelp = active;
    if (ready && tab !== active) saveNav();
    if (!Object.hasOwn(views, tab)) tab = "dashboard"; // e.g. someone who has stopped being an admin
    if (tab !== active && views[active] && views[active].hide) views[active].hide();
    tooltips.hide();
    active = tab;
    document.body.dataset.view = tab;
    const intro = $("t-" + tab)?.dataset;
    $("view-heading").textContent =
      intro?.heading ||
      (tab === "admin" ? "Care for this shared space." : "A little guidance, when you need it.");
    $("view-description").textContent =
      intro?.description ||
      (tab === "admin"
        ? "Manage accounts, shared defaults and the services that keep Jiggered running."
        : "Find your way around, one small step at a time.");
    try {
      history.replaceState(null, "", "#" + tab);
    } catch {
      /* the address bar is only a convenience */
    }
    for (const b of document.querySelectorAll("#tabs button")) {
      b.setAttribute("aria-selected", b.dataset.tab === tab);
      b.tabIndex = b.dataset.tab === tab ? 0 : -1;
    }
    for (const t of Object.keys(views)) $(t + "-panel").hidden = t !== tab;
    const shown = views[tab].show();
    positionDefaultsOffer();
    ui.details($(tab + "-panel"), true);
    // On a narrow phone the tab bar scrolls sideways. Scroll only the bar: scrollIntoView would also shift the page.
    const button = $("t-" + tab),
      bar = $("tabs"); // Help has no tab of its own
    if (button) {
      const b = button.getBoundingClientRect(),
        n = bar.getBoundingClientRect();
      if (b.left < n.left) bar.scrollLeft -= n.left - b.left;
      else if (b.right > n.right) bar.scrollLeft += b.right - n.right;
    }
    scrollTo(0, Math.max(0, Number(scrolls[tab]) || 0));
    return shown;
  }
  $("brand-home").addEventListener("click", (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    go("dashboard");
  });
  const renderActive = () => {
    accountView.identity(ctx);
    notice.update();
    views[active] && views[active].render();
    positionDefaultsOffer();
  };
  $("tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) go(b.dataset.tab);
  });

  $("tabs").addEventListener("keydown", (e) => {
    const buttons = [...$("tabs").querySelectorAll("button:not([hidden])")],
      i = buttons.indexOf(e.target);
    if (i < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? buttons.length - 1
          : (i + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    go(buttons[next].dataset.tab);
    buttons[next].focus();
  });
  // The account menu closes when something in it is chosen, or on a tap anywhere else.
  document.addEventListener(
    "click",
    (e) => {
      const menu = $("account-menu");
      if (menu.open && !e.target.closest("#account-menu summary")) menu.open = false;
      const goto = e.target.closest("[data-menu-go]"),
        tool = e.target.closest("[data-menu-tool]");
      if (goto) {
        go(goto.dataset.menuGo);
        return;
      }
      if (tool) {
        ctx.openTool(tool.dataset.menuTool); // a shortcut: straight to the tool, not to the launcher
        return;
      }
    },
    true,
  );
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $("account-menu").open) {
      $("account-menu").open = false;
      $("account-menu").querySelector("summary").focus();
    }
  });
  document.addEventListener("click", (e) => {
    const help = e.target.closest("[data-help]");
    if (help) {
      views.help.open(help.dataset.help);
      return;
    }
    const settings = e.target.closest("[data-settings]"),
      finish = e.target.closest("[data-finish-episode]"),
      endNow = e.target.closest("[data-end-episode-now]");
    if (endNow) episodesView.endEpisodeNow(ctx, endNow.dataset.endEpisodeNow); // read-only tabs never get here
    if (settings) ctx.editSettings(settings.dataset.settings);
    if (finish) views.episode.edit(finish.dataset.finishEpisode, null, true);
  });
  $("recovery").addEventListener("click", (e) => {
    const b = e.target.closest("button"),
      f = b && store.failures().find((f) => f.key === b.dataset.key);
    if (!b) return;
    if (b.dataset.action === "download")
      downloadFile(
        "jiggered-device-recovery.json",
        JSON.stringify(
          {
            ...store.recoveryExport(),
            drafts: drafts.export(),
            legacyCopies: storage?.legacyCopies?.(me.id, me.username) || [],
          },
          null,
          2,
        ),
      );
    if (!f) return;
    if (b.dataset.action === "retry") store.retryFailed(f.key);
    if (b.dataset.action === "edit") {
      if (f.id === "settings") {
        go("account");
        views.account.recover(f.body);
      } else views.episode.recover(f.id, f.body);
    }
    if (
      b.dataset.action === "discard" &&
      (f.conflict ||
        confirm(
          "Discard this refused change? Download the device copy first if you want to keep it.",
        ))
    )
      store.discardFailed(f.key);
  });

  // The Admin tab isn't hidden for everyone else, it doesn't exist: the button, the panel and the code behind
  // them are only added while the server says this person is an admin, and taken away again if that changes.
  let adminSync = Promise.resolve();
  const syncAdmin = () =>
    (adminSync = adminSync.then(async () => {
      if (me.role === "admin" && !views.admin) {
        try {
          const { mount } = await import("./admin.js");
          if (me.role === "admin" && !views.admin) views.admin = mount(ctx);
        } catch (e) {
          console.error("couldn't load the admin tab", e);
        }
      } else if (me.role !== "admin" && views.admin) {
        const open = active === "admin";
        views.admin.destroy();
        delete views.admin;
        if (open) go("dashboard");
      }
      $("menu-admin").hidden = !views.admin;
    }));

  // Roles can change while the app is open (an admin promotes or demotes you, resets your password, removes you).
  async function refreshMe() {
    let r;
    try {
      r = await fetch("/api/me", { credentials: "same-origin" });
    } catch {
      return;
    } // offline: keep what we know
    if (r.ok) {
      const peek = await r
        .clone()
        .json()
        .catch(() => null);
      if (peek && peek.id !== me.id) {
        location.reload();
        return;
      }
    } // another tab signed in as someone else
    if (r.status === 401) {
      forget();
      toSignIn("expired");
      return;
    }
    if (!r.ok) return;
    const fresh = await r.json();
    if (fresh.must_change_password) {
      location.reload();
      return;
    } // a reset password: show the change-it screen
    remember(fresh);
    Object.assign(me, fresh);
    $("who").textContent = me.username;
    accountView.identity(ctx);
    await syncAdmin();
  }

  // ---- the line at the bottom: are my changes safe? ----
  // The line keeps its height whether or not it has anything to say: showing and hiding it used to push the whole
  // page down and back up on every tap. A routine "Sending…" is held back briefly, so a normal quick save shows nothing.
  let quietTimer = null,
    quietSince = 0;
  let lastUsageFailure = false,
    failuresSeen = -1; // how many refused changes were on screen at the last look; -1 until the first paint
  function updateSync() {
    const st = store.status(),
      n = st.pending;
    if (st.failed && !lastUsageFailure) ctx.measure("save_failed");
    lastUsageFailure = !!st.failed;
    // The panel that holds a refused change can be thousands of pixels from where it was made: say so where the person is.
    if (failuresSeen >= 0 && st.failed > failuresSeen)
      toast("Couldn't save that. It is kept in Held changes at the top of the page.", {
        label: "Show",
        plain: true,
        fn: () => $("recovery-title")?.focus(),
      });
    failuresSeen = ready ? st.failed : -1;
    const routine =
      !!n &&
      !st.offline &&
      !st.failed &&
      !st.localError &&
      !draftError &&
      !st.readOnly &&
      !st.restoring;
    if (!routine) {
      quietSince = 0;
      clearTimeout(quietTimer);
      quietTimer = null;
    } else if (!quietSince) quietSince = Date.now();
    if (routine && Date.now() - quietSince < 700) {
      if (!quietTimer)
        quietTimer = setTimeout(
          () => {
            quietTimer = null;
            updateSync();
          },
          700 - (Date.now() - quietSince),
        );
      paintSync("");
      return;
    }
    paintSync(null);
  }
  // A refused change is named for what it was, not by its record id ("d-2026-10-03").
  function recordName(f) {
    const { locale } = ctx.settings(),
      day = /^([dp])-(\d{4}-\d{2}-\d{2})$/.exec(f.id);
    if (f.id === "settings") return "Your settings";
    if (day) return `${day[1] === "p" ? "Plan" : "Log"} for ${fmtLongDay(day[2], locale)}`;
    if (/^e-\d+$/.test(f.id))
      return f.body?.when ? `Episode, ${fmtWhen(f.body.when, locale)}` : "An episode";
    if (/^t-/.test(f.id)) return "A tool's board";
    return f.id;
  }
  function paintSync(quiet) {
    const st = store.status(),
      n = st.pending;
    $("sync").classList.toggle("err", !!st.failed || !!st.localError || !!draftError);
    $("sync").textContent =
      quiet === ""
        ? ""
        : st.readOnly
          ? coordination.reason
          : st.restoring
            ? "Restore in progress. Editing is paused."
            : st.localError ||
              draftError ||
              (st.failed
                ? `${st.failed} refused ${st.failed === 1 ? "change is" : "changes are"} held below.`
                : n
                  ? !st.durable
                    ? `${n} ${n === 1 ? "change is" : "changes are"} only in memory while device storage finishes. Keep this page open.`
                    : st.offline
                      ? st.serverStatus
                        ? `Server problem (${st.serverStatus}). ${n} ${n === 1 ? "change is" : "changes are"} kept on this device. Retrying…`
                        : `${n} ${n === 1 ? "change" : "changes"} queued on this device. Will retry when connected.`
                      : `${n} ${n === 1 ? "change" : "changes"} queued on this device. Sending…`
                  : st.offline
                    ? st.serverStatus
                      ? `Server problem (${st.serverStatus}). Showing this device's copy.`
                      : "Offline. Showing this device's copy."
                    : st.loaded
                      ? ""
                      : "Connecting…");
    $("sync").dataset.state = $("sync").textContent ? "attention" : "saved";
    const failures = store.failures();
    $("recovery").hidden = !failures.length && !st.localError && !draftError;
    if (!$("recovery").hidden)
      setHTML(
        $("recovery"),
        html`<h2 id="recovery-title" tabindex="-1">Held changes</h2><p>Download a private copy before leaving this device. This device copy is for support or manual recovery, not the account restore form.</p><button class="secondary" data-action="download">Download device copy</button>${failures.map((f) => html`<div class="recovery-item"><b>${recordName(f)}</b><p>${f.message}</p><button class="secondary" data-action="retry" data-key="${f.key}">${f.conflict ? (f.deleted || f.deletedEntry ? "Bring back my record" : "Use my change") : "Retry"}</button>${f.body && (f.id === "settings" || /^e-/.test(f.id)) ? html`<button class="secondary" data-action="edit" data-key="${f.key}">Edit a held copy</button>` : ""}<button class="x" data-action="discard" data-key="${f.key}">${f.conflict ? "Keep server copy" : "Discard"}</button></div>`)}`,
      );
  }

  // ---- toast, with an optional Undo ----
  let toastTimer;
  let lastUndo = null; // the Undo of the toast on screen, for the keyboard
  const hideToast = () => {
    $("toastbar").hidden = true;
    lastUndo = null;
  };
  // An Undo is a write, and the store refuses writes in a read-only tab, during a restore and after sign-out.
  // Ctrl+Z reaches here without the click guard above, so say why nothing happened instead of throwing.
  const runUndo = (fn) => {
    try {
      fn();
    } catch (error) {
      toast(error.message);
    }
  };
  document.addEventListener("keydown", (e) => {
    if (
      !lastUndo ||
      e.defaultPrevented || // something with its own undo (the Fretboard) has already answered
      e.key.toLowerCase() !== "z" ||
      !(e.ctrlKey || e.metaKey) ||
      e.shiftKey ||
      e.altKey
    )
      return;
    if (e.target.closest?.("input,textarea,select,[contenteditable]")) return; // fields keep their own undo
    e.preventDefault();
    const { fn } = lastUndo;
    hideToast();
    runUndo(fn);
  });
  function toast(message, undo) {
    const bar = $("toastbar");
    bar.replaceChildren(Object.assign(document.createElement("span"), { textContent: message }));
    // An Undo answers Ctrl or ⌘ + Z; a plain action ("Show") does not.
    lastUndo = undo && !undo.plain ? { fn: undo.fn } : null;
    if (undo) {
      const b = Object.assign(document.createElement("button"), {
        textContent: undo.label,
        ...(undo.plain ? {} : { title: `${undo.label} (Ctrl or ⌘ + Z)` }),
      });
      b.addEventListener("click", () => {
        hideToast();
        runUndo(undo.fn);
      });
      bar.append(b);
    }
    bar.hidden = false;
    // A toast with Undo stays longer, and waits while the pointer or keyboard focus is on it.
    const wait = undo ? 12000 : 8000;
    const arm = () => {
      clearTimeout(toastTimer);
      toastTimer = setTimeout(hideToast, wait);
    };
    bar.onpointerenter = bar.onfocusin = () => clearTimeout(toastTimer);
    bar.onpointerleave = bar.onfocusout = arm;
    arm();
  }

  // ---- the date moves on by itself, even if the app was left open overnight ----
  let lastToday = ctx.today();
  const renderHeader = () => {
    $("today").textContent = fmtLongDay(ctx.today(), ctx.settings().locale);
  };
  function tick() {
    renderHeader();
    if (ctx.today() !== lastToday) {
      lastToday = ctx.today();
      renderActive();
    }
  }
  const refresh = async () => {
    tick();
    loadDefaults().then(() => notice.update());
    if (!coordination.writable) {
      await storage?.refresh?.();
      store.refreshDevice();
    }
    store.load();
    refreshMe();
  };
  setInterval(tick, 30_000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
  addEventListener("focus", tick);
  addEventListener("pageshow", refresh);
  addEventListener("online", () => {
    store.flush();
    store.load();
    refreshMe();
  });

  // Restore presentation state before revealing the app. Keep each view's scroll position,
  // filters, paging and selected item, without storing form secrets or replacing record drafts.
  const NAV_KEY = `jiggered:nav:${me.id}`;
  const saveNav = () => {
    if (!ready || leaving) return;
    scrolls[active] = Math.round(scrollY);
    if (views[active]?.snapshot) ui.set(active, views[active].snapshot());
    ui.details($(active + "-panel"));
    ui.set("nav", { tab: active, scrolls, beforeHelp });
    const profile = normaliseProfile(store.view("settings")?.profile);
    ui.set("appearance", { theme: profile.theme, energyTheme: profile.energyTheme });
    try {
      sessionStorage.setItem(
        NAV_KEY,
        JSON.stringify({
          tab: active,
          y: Math.round(scrollY),
          day: active === "today" ? views.today.day() : null,
        }),
      );
    } catch {
      /* private window or blocked storage */
    }
  };
  const savedNav = (() => {
    const current = ui.get("nav");
    if (current.tab) return { ...current, y: current.scrolls?.[current.tab] };
    try {
      return JSON.parse(sessionStorage.getItem(NAV_KEY) || "null");
    } catch {
      return null;
    }
  })();
  const startTab = () => {
    const t = hashTab();
    return Object.hasOwn(views, t)
      ? t
      : savedNav && Object.hasOwn(views, savedNav.tab)
        ? savedNav.tab
        : // Someone with no Days yet starts on Today, where setting up and the first Check-in happen.
          Object.keys(store.all()).some(isDayId)
          ? "dashboard"
          : "today";
  }; // after the Admin tab is mounted
  function hashTab() {
    try {
      return decodeURIComponent(location.hash.slice(1));
    } catch {
      return "";
    }
  }
  addEventListener("pagehide", saveNav);
  for (const type of ["click", "input", "change", "toggle"])
    document.addEventListener(type, () => queueMicrotask(saveNav), type === "toggle");
  let scrollFrame = null;
  addEventListener(
    "scroll",
    () => {
      if (scrollFrame !== null) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = null;
        saveNav();
      });
    },
    { passive: true },
  );
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saveNav();
  });
  addEventListener("hashchange", () => {
    const t = hashTab();
    if (Object.hasOwn(views, t) && t !== active) go(t);
  }); // the address was edited by hand
  function restorePlace() {
    if (!savedNav || savedNav.tab !== active) return;
    if (
      active === "today" &&
      /^\d{4}-\d{2}-\d{2}$/.test(savedNav.day || "") &&
      savedNav.day < ctx.today()
    )
      views.today.open(savedNav.day);
    beforeHelp = Object.hasOwn(views, savedNav.beforeHelp) ? savedNav.beforeHelp : "dashboard";
    scrollTo(0, Math.max(0, Number(savedNav.y) || 0));
  }

  // ---- sign out: never silently throw away changes that haven't reached the server ----
  $("signout").addEventListener("submit", async (e) => {
    e.preventDefault();
    return withBusy($("signout").querySelector("button"), "Signing out…", async () => {
      await store.flush();
      const n = store.status().pending + store.status().failed,
        unfinished = drafts.count();
      if (
        (n || unfinished) &&
        !confirm(
          `${n} unsaved changes and ${unfinished} unfinished drafts have device copies here. Signing out removes them. Download the device copy first if you need them. Sign out anyway?`,
        )
      )
        return;
      try {
        const r = await fetch("/logout", { method: "POST", credentials: "same-origin" });
        if (!r.ok) throw new Error("HTTP " + r.status); // a proxy error page is not a sign-out
      } catch {
        toast("Jiggered can't sign you out right now (offline, or the server isn't answering).");
        return;
      }
      await ctx.leave();
    });
  });

  addEventListener("beforeunload", (e) => {
    if (
      !leaving &&
      (((store.status().pending || store.status().failed) && !store.status().durable) ||
        (drafts.count() && draftError))
    ) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  if ("serviceWorker" in navigator) {
    // lets the app open offline; everything works without it
    const register = () => navigator.serviceWorker.register("/sw.js").catch(() => {});
    if (document.readyState === "complete")
      register(); // the load event may well have fired while we waited for /api/me
    else addEventListener("load", register);
  }

  await syncAdmin();
  accountView.identity(ctx);
  // A recovery-email link opened in the browser you are signed in to: finish it here instead of dropping it.
  let linkTab = null,
    linkToast = "";
  {
    const link = new URLSearchParams(location.hash.slice(1));
    if (link.get("verify")) {
      history.replaceState(null, "", "/#account");
      const r = await api("POST", "/api/auth/verify", { token: link.get("verify") });
      linkTab = "account";
      linkToast = r.ok ? r.data.message : r.error;
    } else if (link.get("reset")) {
      history.replaceState(null, "", "/#account");
      linkTab = "account";
      linkToast = "That is a password-reset link. Sign out, then open it again.";
    }
  }
  await go(linkTab || startTab());
  if (linkToast) toast(linkToast);
  notice.update();
  tick();
  document.body.classList.remove("app-loading");
  restorePlace();
  ready = true;
  updateSync();
  saveNav();
  // Freeze the starting defaults into this account so future shared edits do not replace personal choices.
  if (coordination.writable && defaultsTag && store.status().loaded && !store.view("settings"))
    store.dispatch({ id: "settings", type: "replace", arg: normaliseSettings(sharedDefaults) });
})();
