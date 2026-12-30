import "./styles.css";
import * as api from "./api.js";
import { exampleProgram } from "./example.js";
import { mountBreakdown } from "./breakdown.js";
import { prepareVideo, checkVideo, warmUp } from "./upload.js";
import * as notify from "./notify.js";
import { liftSets, series, records, newPRs } from "./progress.js";
import { PR_LIFTS, PR_SETS, KINDS, validScore, scoreKind, prTarget, beats, rankScores } from "./scores.js";
import { openTimer, closeTimer, presetFor, restSecs } from "./timer.js";
import { PARAMS, STOCK_TAGS, RX_CATEGORIES, CIRCUIT_RESULTS, metricOf, paramOf, resultTag, resultLabel, filterRows, sortRows, pageOf, tagCounts, rxTitle, applyRx, cleanSwaps, cleanTags, embedUrl } from "./library.js";
import { planById, planLabel, STREAMS as SIGNUP_STREAMS } from "./plans.js";
import { DEFAULT_CALLS, slotsFor, callMonth, nextMonth, googleLink, icsFile } from "./calls.js";
import {
  FEEDBACK_HOURS, DOW_LONG, W1_LINE, ymd, fmtDay, fmtLong, fmtTime,
  dueAt, timeLeft, weekOf, sessionDate, rxLine, bumpTarget, blockLabels, exKey, hasPct, pctLoad,
  daysBetween, parseYmd, addDays, METRICS, rowsOf, applyRows, parseVal, shortRx, bumpPct, DAY_ORDER, dayNum, valText,
  groupsOf, relabel, linked, toggleLink, rxSummary, autofill,
} from "./schedule.js";

const STREAMS = ["Tribe Build", "Hypertrophy X", "TribeFit", "Aerobic Conditioning", "HYROX"];
const app = document.getElementById("app");
const tabsEl = document.getElementById("tabs");

// All data the signed-in person may see, loaded once and kept in sync as they act.
let D = { profiles: [], programs: [], logs: [], videos: [], messages: [], chatReady: false, clipsReady: false, exercises: [], maxes: [], progReady: false, teams: [], teamsReady: false, socialReady: false, prs: [], prHistory: [], prsReady: false, checkins: [], checkinsReady: false, invites: [], invitesReady: false, libItems: [], libReady: false };
let me = null; // signed-in profile
let ui = { tab: null, view: null, programId: null, week: 0, clientId: null, logKey: null, drafts: {}, file: null, busy: false };

/* ---------- helpers ---------- */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const isCoach = () => me?.role === "coach";
const profile = (id) => D.profiles.find((p) => p.id === id);
const program = (id) => (id === "tpl" ? ui.tplProg : D.programs.find((p) => p.id === id));
const clients = () => D.profiles.filter((p) => p.role === "client");
const today = () => ymd(new Date());
const findLog = (cid, pid, w, dayId) => D.logs.find((l) => l.client_id === cid && l.program_id === pid && l.week === w && l.day_id === dayId);
const waiting = () => D.videos.filter((v) => v.status === "waiting");
const newId = () => crypto.randomUUID().slice(0, 8);
// What an athlete trains: their own program first, otherwise their team's, each with its start date.
const teamOf = (c) => D.teams.find((t) => t.id === c?.team_id);
function planFor(c) {
  if (c?.program_id && program(c.program_id)) return { p: program(c.program_id), start: c.start_date, team: null };
  const t = teamOf(c);
  if (t?.program_id && program(t.program_id)) return { p: program(t.program_id), start: t.start_date, team: t };
  return { p: null, start: null, team: t || null };
}
const libraryPrograms = () => D.programs.filter((p) => !p.owner_id);
// A program cut to start at week n (1-based): week n becomes week 1, starting this Monday.
const thisMonday = () => { const t = new Date(); return ymd(addDays(t, -((t.getDay() + 6) % 7))); };
const nowWeek = (plan) => Math.min(Math.max(weekOf(plan.start, new Date()) + 1, 1), plan.p?.weeks.length || 1);
const weekPick = (id, p, sel) => `<select class="t mini" id="${id}" aria-label="Start from week">${p.weeks.map((w, i) => `<option value="${i + 1}"${i + 1 === sel ? " selected" : ""}>from week ${i + 1}${w.days.length ? "" : " (empty)"}</option>`).join("")}</select>`;
async function copyFor(c, src, from) {
  const base = { name: `${src.name} (${c.name || c.email})`, note: src.note, weeks: structuredClone(src.weeks.slice(from - 1)) };
  const row = await api.createProgram({ ...base, owner_id: c.id });
  D.programs.unshift(row);
  const start = from > 1 ? thisMonday() : c.start_date || planFor(c).start;
  const prof = await api.updateProfile(c.id, { program_id: row.id, ...(start ? { start_date: start } : {}) });
  D.profiles = D.profiles.map((x) => (x.id === c.id ? prof : x));
  return row;
}
// Exercise library entry and an athlete's 1RM for an exercise name, matched loosely.
const libFor = (name) => D.exercises.find((x) => exKey(x.name) === exKey(name));
const maxOf = (cid, name) => D.maxes.find((m) => m.client_id === cid && exKey(m.exercise) === exKey(name));
// An exercise's Reference Max (library) decides whose 1RM a % is taken from, like TrainHeroic; its own 1RM if that one has none.
const maxFor = (cid, name) => { const ref = libFor(name)?.ref_max?.trim(); return (ref && maxOf(cid, ref)) || maxOf(cid, name); };
// Track As (library): sets logged on one exercise count towards another's charts and PRs.
const trackName = (name) => libFor(name)?.track_as?.trim() || name;
// Copy and paste between programs: one week, one session or one block (all exercises sharing a letter).
// Kept in this browser so it survives switching programs or reloading.
const CLIP_KEY = "tribe-clip";
const clip = {
  get() { try { return JSON.parse(localStorage.getItem(CLIP_KEY) || "null"); } catch { return null; } },
  set(c) { try { c ? localStorage.setItem(CLIP_KEY, JSON.stringify(c)) : localStorage.removeItem(CLIP_KEY); } catch {} },
};
// A pasted copy gets new ids so it never shares logs or edits with the original.
const freshDay = (d) => ({ ...structuredClone(d), id: newId(), exercises: d.exercises.map((x) => ({ ...structuredClone(x), id: newId() })) });
const freshWeek = (w) => ({ ...structuredClone(w), days: w.days.map(freshDay) });
function clipBar() {
  const c = clip.get();
  return c ? `<div class="clipbar row spread"><span class="small">Copied: <strong>${esc(c.label)}</strong>. ${{ week: "Paste it after any week, in this program or another.", session: "Paste it on any day with Paste, in this program or another.", sessions: "Hover a day and press Paste, or right-click it. Works in any program.", block: "Open any session and tap Paste block." }[c.kind]}</span><button class="link small" data-act="clip-clear">Clear</button></div>` : "";
}
// Copy sessions as a pattern: each keeps its week and day offset from the earliest one, so pasting lands them the same way.
function copySessions(list) {
  if (!list.length) return;
  const col = (x) => DAY_ORDER.indexOf(x.day.dow), w0 = Math.min(...list.map((x) => x.w)), c0 = Math.min(...list.filter((x) => x.w === w0).map(col));
  clip.set({ kind: "sessions", label: list.length === 1 ? `${list[0].day.name || "Session"} (week ${list[0].w + 1} day ${dayNum(list[0].day.dow)})` : `${list.length} sessions`,
    data: list.map((x) => ({ dw: x.w - w0, dc: col(x) - c0, day: x.day })) });
  render(); toast(`Copied ${list.length} session(s). Hover or right-click a day to paste.`);
}
// The sessions picked on the program calendar, earliest first.
const selected = (p) => [...(ui.sel || [])].map((k) => { const [w, id] = k.split(":"); const day = p.weeks[+w]?.days.find((x) => x.id === id); return day && { w: +w, day }; })
  .filter(Boolean).sort((a, b) => a.w - b.w || DAY_ORDER.indexOf(a.day.dow) - DAY_ORDER.indexOf(b.day.dow));
// Move one step up or down. A block of one swaps with the neighbouring block; inside a superset it swaps with its neighbour, and at the edge it leaves the superset.
function moveEx(exs, i, dir) {
  const groups = groupsOf(exs), g = groups.findIndex(([a, z]) => i >= a && i <= z), [a, z] = groups[g];
  if (a === z) {
    const o = groups[g + dir]; if (!o) return;
    const mine = exs.splice(a, 1)[0]; exs.splice(dir < 0 ? o[0] : o[1], 0, mine);
  } else if ((dir < 0 && i > a) || (dir > 0 && i < z)) [exs[i], exs[i + dir]] = [exs[i + dir], exs[i]];
  else { const x = exs.splice(i, 1)[0]; x.block = "~solo"; exs.splice(dir < 0 ? a : z, 0, x); }
  relabel(exs);
}
const nextBlock = (exs) => { const last = exs.map((e) => String(e.block || "").trim().toUpperCase()).filter(Boolean).pop(); return last ? String.fromCharCode(Math.min(90, last.charCodeAt(0) + 1)) : "A"; };
// Breakdown clips on a video, oldest first: one from before labels (review_path), then the labelled ones.
const clipsOf = (v) => [...(v.review_path ? [{ path: v.review_path, label: "Breakdown" }] : []), ...(v.clips || [])];
const unread = (cid) => D.messages.filter((m) => m.client_id === cid && m.sender_id !== me.id && !m.read_at).length;

let bd = null; // the open breakdown tool, if any
let stopChat = null; // live message subscription

let toastT;
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3000);
}
function fail(e, what) { console.error(e); toast(`${what} didn't save: ${e.message || e}. Check your connection and try again.`); }

const timers = {};
function debounce(key, fn, ms = 700) { clearTimeout(timers[key]); timers[key] = setTimeout(fn, ms); }

/* ---------- boot ---------- */
async function boot() {
  if (!api.configured) return renderShell(vNotConfigured());
  api.onAuth((session, event) => {
    // Arrived from a "reset password" email: ask for the new password before anything else.
    if (event === "PASSWORD_RECOVERY") { ui.recovery = true; return renderShell(vSetPassword(true)); }
    start(session);
  });
  start(await api.getSession());
}

// An athlete's data as last loaded, for opening the app with no connection.
const snapshot = {
  key: (uid) => `tribe-snapshot-${uid}`,
  save(uid, v) { try { localStorage.setItem(this.key(uid), JSON.stringify(v)); } catch { /* too big or blocked: no offline copy */ } },
  load(uid) { try { return JSON.parse(localStorage.getItem(this.key(uid))); } catch { return null; } },
};
let started = null;
async function start(session) {
  const uid = session?.user?.id || null;
  if (ui.recovery || (started === uid && me)) return;
  started = uid;
  if (!uid) { me = null; return renderShell(vSignIn()); }
  ui.authMode = "in";
  renderShell('<div class="empty">Loading</div>');
  try {
    let snap = null;
    try {
      me = await api.myProfile(uid);
      if (!me) return renderShell(vPending(true));
      if (!me.approved) return renderShell(vPending(false));
      D = await api.loadAll();
      ui.offlineData = false;
      if (!isCoach()) snapshot.save(uid, { me, D });
    } catch (e) {
      // No connection: an athlete carries on from the copy saved last time, so they can still log.
      if (!(snap = snapshot.load(uid))) throw e;
      ({ me, D } = snap); ui.offlineData = true;
      addEventListener("online", () => { started = null; start(session); }, { once: true });
    }
    flushPending();
    stopChat?.(); stopChat = D.chatReady ? api.onMessage(onIncoming) : null;
    ui.tab = isCoach() ? "queue" : "today";
    render();
    if (location.hash) { openLink(location.hash); history.replaceState(null, "", location.pathname + location.search); }
    notify.state().then((st) => { ui.push = st; if (!bd) render(); }).catch(() => {});
  } catch (e) {
    console.error(e);
    renderShell(`<div class="empty">Couldn't load your data: ${esc(e.message)}. Refresh to try again.</div>`);
  }
}

function renderShell(html) {
  tabsEl.innerHTML = "";
  document.body.classList.remove("coach");
  const jump = document.querySelector(".jump"); if (jump) jump.hidden = true;
  document.querySelector(".top-timer").hidden = true;
  document.querySelector(".tabs").hidden = true;
  app.innerHTML = html + lockup();
}

/* ---------- auth screens ---------- */
function vNotConfigured() {
  return `<section class="hero"><div class="kicker">Setup</div><h1>Not connected yet</h1>
    <p class="muted">Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to the environment, then rebuild. See the README.</p></section>`;
}
function vSignIn() {
  const m = ui.authMode || "in";
  const title = { in: "Sign in", up: "Create your account", forgot: "Reset your password" }[m];
  const lead = {
    in: "Use the email and password you signed up with.",
    up: "New here? Set up your login. Your coach approves new accounts before you can see your program.",
    forgot: "Enter your email and we'll send you a link to choose a new password.",
  }[m];
  return `<section class="hero"><div class="kicker">Tribe Coach</div><h1>${title}</h1><p class="muted">${lead}</p></section>
    <form class="card" id="signin" data-mode="${m}">
      ${m === "up" ? '<label class="f">Your name<input class="t" id="si-name" autocomplete="name" required></label>' : ""}
      <label class="f">Email<input class="t" id="si-email" type="email" autocomplete="email" value="${esc(ui.authEmail || "")}" required></label>
      ${m === "forgot" ? "" : `<label class="f">Password<input class="t" id="si-pass" type="password" minlength="8" autocomplete="${m === "up" ? "new-password" : "current-password"}" required></label>`}
      ${m === "up" ? '<p class="small muted">At least 8 characters.</p>' : ""}
      <div class="row"><button class="btn primary" type="submit">${{ in: "Sign in", up: "Create account", forgot: "Send reset link" }[m]}</button></div>
      <p class="small" id="si-msg" role="status"></p>
    </form>
    <div class="row auth-links">
      ${m !== "in" ? '<button class="link" data-act="auth-mode" data-v="in">I already have an account</button>' : '<button class="link" data-act="auth-mode" data-v="up">Create an account</button><button class="link" data-act="auth-mode" data-v="forgot">Forgot password?</button>'}
    </div>
    <p class="small muted">New to Tribe? <a class="link" href="/join">See the plans</a></p>`;
}
function vSetPassword(recovery) {
  return `<section class="hero"><div class="kicker">${recovery ? "Reset password" : "Account"}</div><h1>${recovery ? "Choose a new password" : "Change password"}</h1>
    <p class="muted">At least 8 characters. You'll use it with ${esc(me?.email || "your email")} to sign in.</p></section>
    <form class="card" id="setpass">
      <label class="f">New password<input class="t" id="sp-pass" type="password" minlength="8" autocomplete="new-password" required></label>
      <div class="row"><button class="btn primary" type="submit">Save password</button>${recovery ? "" : '<button class="btn ghost" type="button" data-act="back">Cancel</button>'}</div>
      <p class="small" id="sp-msg" role="status"></p>
    </form>`;
}
function vPending(noProfile) {
  return `<section class="hero"><div class="kicker">Almost there</div><h1>Waiting for approval</h1>
    <p class="muted">${noProfile ? "Your account is still being set up." : "Your coach needs to approve your account before you can see your program. You'll get access as soon as they do."} Refresh this page later.</p>
    ${noProfile ? "" : '<p class="small muted">Signing up for a plan? <a class="link" href="/join#plans">Pick it here</a> and your account opens as soon as you\'ve paid.</p>'}</section>
    <div class="row"><button class="btn" data-act="signout">Sign out</button></div>`;
}

/* ---------- main render ---------- */
// The rail keeps its section lit inside it too: a program or session is under Programs, an athlete or team under Clients.
const section = () => !isCoach() || !ui.view ? (ui.view ? null : ui.tab)
  : ({ program: "programs", session: "programs", exlib: "programs", client: "clients", team: "clients", calls: "clients", review: ui.lib ? "clients" : "queue", quick: "queue" })[ui.view] || null;
function renderTabs() {
  const tabs = isCoach()
    ? [["queue", "Review", waiting().length], ["programs", "Library"], ["clients", "Clients", clients().filter((c) => !c.approved).length + clients().reduce((n, c) => n + unread(c.id), 0)]]
    : [["today", "Training"], ["videos", "Videos"], ["chat", "Coach", unread(me.id)], ["history", "Log"]];
  document.querySelector(".tabs").hidden = false;
  document.body.classList.toggle("coach", isCoach());
  renderJump();
  tabsEl.innerHTML = tabs.map(([k, label, n]) =>
    `<button data-act="tab" data-v="${k}"${section() === k ? ' aria-current="page"' : ""}><span class="tab-ico">${TAB_ICON[k]}${n ? `<span class="badge num">${n}</span>` : ""}</span>${label}</button>`).join("");
}
// Coach top bar: type any athlete, team or program and go straight there, like TrainHeroic's switcher.
function jumpTargets() {
  return [...clients().filter((c) => c.approved).map((c) => [`${c.name || c.email} (athlete)`, "client", c.id]),
    ...D.teams.map((t) => [`${t.name} (team)`, "team", t.id]),
    ...libraryPrograms().map((p) => [`${p.name} (program)`, "program", p.id])];
}
function renderJump() {
  let box = document.querySelector(".jump");
  if (!isCoach()) { if (box) box.hidden = true; return; }
  if (!box) {
    document.querySelector(".top-in .logo").insertAdjacentHTML("afterend", `<div class="jump"><input class="t" id="jump" list="jump-list" placeholder="Jump to an athlete, team or program" aria-label="Jump to an athlete, team or program" autocomplete="off"><datalist id="jump-list"></datalist></div>`);
    box = document.querySelector(".jump");
  }
  box.hidden = false;
  document.getElementById("jump-list").innerHTML = jumpTargets().map(([l]) => `<option value="${esc(l)}">`).join("");
}
function jumpTo(input) {
  const hit = jumpTargets().find(([l]) => l === input.value);
  if (!hit || (bd?.unsaved && !confirm("Leave without saving this breakdown?"))) return;
  const [, kind, id] = hit;
  input.value = ""; input.blur();
  go(() => {
    ui.view = kind; ui.sess = null; ui.calBack = null; ui.confirmDelProgram = false; ui.confirmDelTeam = false;
    if (kind === "client") { ui.clientId = id; ui.clientTab = "profile"; ui.chatRef = null; }
    else if (kind === "team") ui.teamId = id;
    else { ui.programId = id; ui.week = 0; }
  });
  scrollTo(0, 0);
}
function render() {
  renderTabs();
  // The timer is one tap away on every Training screen (the week, and a session opened from it).
  document.querySelector(".top-timer").hidden = isCoach() || !(ui.view === "log" || (!ui.view && ui.tab === "today"));

  if (bd && ui.view !== "review" && ui.view !== "quick") { bd.destroy(); bd = null; }
  if (ui.view !== "quick" && ui.quick) { URL.revokeObjectURL(ui.quick.url); ui.quick = null; }
  if (ui.view !== "review") dropPrefetch();
  if (bd) return; // the breakdown tool manages its own screen

  let html;
  if (ui.view === "program") html = vProgramEdit();
  else if (ui.view === "session") html = vSession();
  else if (ui.view === "client") html = vClientDetail();
  else if (ui.view === "log") html = vLog();
  else if (ui.view === "team") html = vTeam();
  else if (ui.view === "calls") html = vCalls();
  else if (ui.view === "password") html = vSetPassword(false);
  else if (ui.view === "review") html = vReview();
  else if (ui.view === "quick") html = vQuick();
  else if (isCoach()) html = ui.tab === "queue" ? vQueue() : ui.tab === "programs" ? vPrograms() : vClients();
  else html = ui.tab === "today" ? vToday() : ui.tab === "videos" ? vClientVideos() : ui.tab === "chat" ? vClientChat() : vHistory();
  app.innerHTML = offlineBar() + html + footer();
  hydrateVideos();
  afterChatPaint();
  filterAth();
  hydrateBoards();
  document.body.classList.toggle("wide", ["program", "session"].includes(ui.view) || (isCoach() && !ui.view && ["clients", "programs"].includes(ui.tab)));
  if (ui.view === "review") { openBreakdown(); paintCompare(); }
  if (ui.view === "quick") openQuick();
  if (ui.focus) { const el = document.getElementById(ui.focus); ui.focus = null; if (el) { el.focus(); el.select?.(); } }
}

function lockup() {
  return `<div class="lockup"><div class="logo" role="img" aria-label="TRIBE.HQ"></div><div class="tag">Functional Strength &amp; Conditioning</div></div>`;
}
// Paid plan from /join (migration 0021), if any.
const streamOf = (t) => SIGNUP_STREAMS.find((x) => x.id === t?.stream) || null;
const subOf = (id) => (D.subs || []).find((x) => x.user_id === id) || null;
const SUB_BAD = { past_due: "Payment failed", unpaid: "Unpaid", canceled: "Cancelled", incomplete: "Not paid", incomplete_expired: "Not paid", paused: "Paused" };
function subChip(c) {
  const x = subOf(c.id);
  if (!x) return "";
  const name = planLabel(planById(x.plan)) || x.plan || "Plan";
  return SUB_BAD[x.status] ? ` <span class="chip red">${esc(name)}: ${SUB_BAD[x.status]}</span>` : ` <span class="chip">${esc(name)}</span>`;
}
function footer() {
  return lockup() + `<div class="row" style="justify-content:center">
    <span class="small muted">${esc(me.email || "")}</span>${D.chatReady && ui.push === "on" ? '<button class="btn small ghost" data-act="push-off">Turn off notifications</button>' : ""}${!isCoach() && subOf(me.id)?.stripe_customer ? '<button class="btn small ghost" data-act="billing">Manage billing</button>' : ""}<button class="btn small ghost" data-act="password">Change password</button><button class="btn small ghost" data-act="signout">Sign out</button>
    ${isCoach() ? '<button class="btn small ghost" data-act="cleanup">Clear video files reviewed 30+ days ago</button>' : ""}</div>`;
}

/* ----- coach: review queue ----- */
const queue = () => waiting().sort((a, b) => a.uploaded_at.localeCompare(b.uploaded_at));
function vQueue() {
  const list = queue();
  const overdue = list.filter((v) => timeLeft(dueAt(v.uploaded_at)).overdue).length;
  let out = `<section class="hero"><div class="kicker">Video review</div>
    <div class="hero-grid"><div class="big num">${list.length}</div><h1>${list.length ? `video${list.length === 1 ? "" : "s"} to review` : "All caught up"}</h1></div>
    <p class="muted small">You get an email for each new video. Clients are promised feedback within ${FEEDBACK_HOURS} hours.${overdue ? ` <strong>${overdue} past ${FEEDBACK_HOURS} hours.</strong>` : ""}</p>
    ${list.length ? `<div class="row"><button class="btn primary" data-act="review" data-id="${list[0].id}">Start reviewing</button><span class="small muted">Oldest first. Send one and the next opens.</span></div>` : ""}
    <div class="row"><label class="btn small" for="quick-file">Quick review</label><input id="quick-file" type="file" accept="video/*" hidden><span class="small muted">Break down any video, for someone who isn't on the app. Nothing is uploaded.</span></div></section>`;
  if (list.length) out += `<section class="stack"><div class="section-head"><h2>Oldest first</h2></div><div class="list">${list.map(queueRow).join("")}</div></section>`;
  else out += '<div class="empty">No videos waiting. You\'ll get an email when a client sends one.</div>';
  return out + reviewedList();
}
function queueRow(v) {
  const c = profile(v.client_id), left = timeLeft(dueAt(v.uploaded_at));
  return `<button class="item" data-act="review" data-id="${v.id}"><div class="row spread"><h3>${esc(c?.name || "Client")}: ${esc(v.exercise)}</h3><span class="chip${left.overdue ? " red" : ""}">${left.label}</span></div>
    <p class="small muted">Uploaded ${fmtTime(v.uploaded_at)}${clipsOf(v).length ? `, ${clipsOf(v).length} breakdown${clipsOf(v).length > 1 ? "s" : ""} saved` : ""}</p>${v.note ? `<p class="small">"${esc(v.note)}"</p>` : ""}</button>`;
}
function reviewedList() {
  const done = D.videos.filter((v) => v.status === "reviewed").sort((a, b) => (b.reviewed_at || "").localeCompare(a.reviewed_at || ""));
  return done.length ? `<details class="stack"><summary>Reviewed (${done.length})</summary><div class="list" style="margin-top:10px">${done.slice(0, 30).map((v) =>
    `<div class="item static"><div class="row spread"><strong>${esc(profile(v.client_id)?.name || "Client")} - ${esc(v.exercise)}</strong><span class="row">${clipsOf(v).length ? `<span class="chip">${clipsOf(v).length > 1 ? `${clipsOf(v).length} breakdowns` : "Breakdown"}</span>` : ""}${verdictChip(v.verdict)}</span></div><p class="small muted">${esc(v.feedback)}</p></div>`).join("")}</div></details>` : "";
}
function videoBox(v) {
  if (!v.storage_path) return '<div class="vid placeholder">Video file cleared after review.</div>';
  return `<div class="vid" data-video="${esc(v.storage_path)}">Loading video</div>`;
}
function hydrateVideos() {
  document.querySelectorAll("[data-video]").forEach(async (box) => {
    try {
      const url = await api.videoUrl(box.dataset.video);
      if (box.querySelector("video")) return;
      const v = document.createElement("video");
      v.src = url; v.controls = true; v.playsInline = true; v.preload = "metadata";
      box.textContent = ""; box.appendChild(v);
      if (box.nextElementSibling?.dataset.act !== "save-vid")
        box.insertAdjacentHTML("afterend", `<button class="link small save-vid" data-act="save-vid" data-path="${esc(box.dataset.video)}">Save video</button>`);
    } catch (e) {
      box.className = "vid placeholder"; box.textContent = "Couldn't load this video.";
    }
  });
}
// On a phone the share sheet is the only route to the camera roll (iPhone has no download in its
// video controls). Sharing has to follow a tap closely, so a slow download asks for a second tap.
const saved = new Map();
async function saveVideo(b) {
  const path = b.dataset.path;
  let file = saved.get(path);
  if (!file) {
    b.disabled = true; b.textContent = "Saving";
    try {
      const blob = await api.videoBlob(path), ext = path.split(".").pop() || "mp4";
      file = new File([blob], `tribe-${path.split("/").pop().replace(/\.[^.]*$/, "")}.${ext}`, { type: blob.type || `video/${ext === "mov" ? "quicktime" : ext}` });
      saved.set(path, file);
    } catch (e) { console.error(e); return toast("Couldn't download this video. Check your connection and try again."); } finally { b.disabled = false; b.textContent = "Save video"; }
  }
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); } catch (e) {
      if (e.name === "AbortError") return;
      if (e.name === "NotAllowedError") { b.textContent = "Tap again to save"; return; }
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const verdictChip = (v) => ({ good: '<span class="chip green">Good to go</span>', tweak: '<span class="chip accent">Small fix</span>', refilm: '<span class="chip red">Re-film it</span>' })[v] || "";

/* ----- coach: review one video at a time ----- */
// The breakdown tool owns its part of the screen while it's open (render() leaves it alone), so the
// feedback panel and compare picker below update their own DOM instead of re-rendering.
function nextAfter(v) {
  const rest = queue().filter((x) => x.id !== v.id);
  return rest.find((x) => x.uploaded_at > v.uploaded_at) || rest[0] || null;
}
function openReview(id, lib = false) {
  if (bd) { bd.destroy(); bd = null; }
  ui.cmpOpen = false; ui.lib = lib;
  go(() => { ui.view = id ? "review" : null; ui.bdId = id; });
  scrollTo(0, 0);
}
// Downloads of the next video start while the coach works on the current one.
const prefetched = new Map();
function clipUrl(path) {
  const hit = prefetched.get(path);
  prefetched.delete(path);
  return hit || api.videoBlobUrl(path);
}
function prefetch(paths) {
  for (const [p, u] of prefetched) if (!paths.includes(p)) { prefetched.delete(p); u.then((x) => x && URL.revokeObjectURL(x)); }
  paths.forEach((p) => prefetched.has(p) || prefetched.set(p, api.videoBlobUrl(p).catch(() => null)));
}
const dropPrefetch = () => prefetch([]);

/* ----- coach: quick review (a video from the coach's own phone, for someone not on the app) ----- */
// Nothing goes to Supabase: the video and the recording stay on the device, and the recording is shared or downloaded.
function vQuick() {
  return `<div class="row"><button class="link" data-act="quick-back">Back to queue</button></div>
    <section class="hero"><div class="kicker">Quick review</div><h1>${esc(ui.quick.name)}</h1>
    <p class="small muted">Draw, slow it down and record your breakdown. Then share it by text, WhatsApp or email, or save it to your phone. Nothing is stored in the app.</p></section>
    <div id="bd-root" class="bd"><div class="empty">Loading video</div></div>`;
}
function openQuick() {
  const root = document.getElementById("bd-root");
  if (!root || !ui.quick) return;
  bd = mountBreakdown(root, {
    src: ui.quick.url, label: "",
    maxSeconds: api.MAX_REVIEW_MIN * 60, maxBytes: Infinity,
    saveLabel: "Share or save", savedLabel: "Shared",
    onSave: async (blob) => {
      const ext = blob.type.includes("webm") ? "webm" : "mp4";
      const file = new File([blob], `breakdown-${ui.quick.name.replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "-").slice(0, 40) || "video"}.${ext}`, { type: blob.type || "video/mp4" });
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: "Breakdown" }); return; }
        catch (e) { if (e.name === "AbortError") return false; }
      }
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: file.name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      toast("Saved to your downloads.");
    },
  });
}

function vReview() {
  const v = D.videos.find((x) => x.id === ui.bdId), c = v && profile(v.client_id);
  if (!v?.storage_path) { ui.view = null; return vQueue(); }
  const list = queue(), at = list.findIndex((x) => x.id === v.id), left = timeLeft(dueAt(v.uploaded_at));
  const { p, start } = planFor(c), w = weekOf(start, new Date());
  if (ui.lib) return `<div class="row"><button class="link" data-act="lib-back">Back to ${esc(c?.name || "client")}'s library</button></div>
    <section class="hero"><div class="kicker">${esc(c?.name || "Client")}, library</div><h1>${esc(v.exercise)}</h1>
    <div class="row">${v.status === "waiting" ? '<span class="chip">Waiting for review</span>' : verdictChip(v.verdict)}<span class="small muted">Uploaded ${fmtTime(v.uploaded_at)}</span></div>
    ${v.feedback ? `<p class="small">Your feedback: ${esc(v.feedback)}</p>` : ""}</section>
    <div class="row"><button class="btn small" data-act="cmp-toggle" id="cmp-btn">Compare</button><div class="small muted" id="cmp-state">Put an earlier rep or one of your reference reps beside or over this one.</div></div>
    <div id="cmp-pick" class="card stack" hidden></div>
    <div id="bd-root" class="bd"><div class="empty">Loading video</div></div>
    <p class="small muted">${D.chatReady ? `Record and save a breakdown and it's sent to ${esc(c?.name || "them")} in your chat.` : "Saving a breakdown here replaces the one on this video."}</p>`;
  return `<div class="row spread"><button class="link" data-act="back">Back to queue</button>${at >= 0 ? `<span class="small muted num">${at + 1} of ${list.length}</span>` : ""}</div>
    <section class="hero"><div class="kicker">${esc(c?.name || "Client")}${p ? `, ${esc(p.name)}${w >= 0 ? ` week ${w + 1}` : ""}` : ""}</div><h1>${esc(v.exercise)}</h1>
    <div class="row"><span class="chip${left.overdue ? " red" : ""}">${left.label}</span><span class="small muted">Uploaded ${fmtTime(v.uploaded_at)}</span></div>
    ${v.note ? `<p>"${esc(v.note)}"</p>` : '<p class="small muted">No note from the client.</p>'}</section>
    <div class="row"><button class="btn small" data-act="cmp-toggle" id="cmp-btn">Compare</button><div class="small muted" id="cmp-state">Put an earlier rep or one of your reference reps beside or over this one.</div></div>
    <div id="cmp-pick" class="card stack" hidden></div>
    <div id="bd-root" class="bd"><div class="empty">Loading video</div></div>
    <p class="small muted">To send a breakdown: tap Record, then play, slow down, pause and draw while you talk. Everything on screen and your voice go into one video for ${esc(c?.name || "your client")}.${D.clipsReady ? " Cover one point per recording and label it; they all go out together when you send." : ""}</p>
    ${D.clipsReady ? `<section class="card stack" id="rv-clips">${clipsPanel(v)}</section>` : ""}
    <section class="card stack" id="rv-panel">${reviewPanel(v)}</section>`;
}
function clipsPanel(v) {
  const list = clipsOf(v);
  return `<div class="section-head"><h3>Breakdowns</h3><span class="small muted num">${list.length}</span></div>
    ${list.length ? `<div class="list">${list.map((c, i) => `<div class="item static row spread"><span><span class="num muted">${i + 1}.</span> ${esc(c.label)}</span>
      <span class="row"><button class="btn small ghost" data-act="clip-play" data-path="${esc(c.path)}">Watch</button><button class="btn small ghost" data-act="clip-del" data-id="${v.id}" data-path="${esc(c.path)}" aria-label="Delete ${esc(c.label)}">Delete</button></span></div>`).join("")}</div>
      <div id="clip-watch"></div>` : '<p class="small muted">None yet. Record one point, label it, then record the next.</p>'}`;
}
function paintClips(v) { const el = document.getElementById("rv-clips"); if (el) el.innerHTML = clipsPanel(v); }
function reviewPanel(v) {
  const d = ui.drafts[v.id] || { verdict: "", feedback: "" }, next = nextAfter(v);
  return `<h3>Feedback</h3>
    <div class="verdicts" role="group" aria-label="Verdict">${[["good", "Good to go"], ["tweak", "Small fix"], ["refilm", "Re-film it"]].map(([k, l]) =>
      `<button data-act="rv-verdict" data-id="${v.id}" data-v="${k}" aria-pressed="${d.verdict === k}">${l}</button>`).join("")}</div>
    <label class="f">Notes<textarea class="t" id="fb-${v.id}" data-input="feedback" data-id="${v.id}" placeholder="What you saw and what to change next set.">${esc(d.feedback)}</textarea></label>
    <div class="row"><button class="btn primary" data-act="rv-send" data-id="${v.id}"${d.verdict ? "" : " disabled"}>${next ? "Send and next video" : "Send feedback"}</button>
    ${next ? `<button class="btn ghost" data-act="rv-skip" data-id="${v.id}">Skip for now</button>` : ""}<span class="muted small" id="rv-hint">${d.verdict ? "" : "Pick a verdict first."}</span></div>`;
}
async function openBreakdown() {
  const v = D.videos.find((x) => x.id === ui.bdId), root = document.getElementById("bd-root");
  if (!v || !root) return;
  const next = nextAfter(v);
  try {
    const src = await clipUrl(v.storage_path);
    if (!src) throw new Error("download failed");
    if (ui.view !== "review" || ui.bdId !== v.id || !root.isConnected) return URL.revokeObjectURL(src);
    const toChat = ui.lib && D.chatReady, multi = toChat || D.clipsReady;
    const cur = () => D.videos.find((x) => x.id === v.id) || v;
    bd = mountBreakdown(root, {
      src, label: fmtFilmed(filmedOf(v)),
      maxSeconds: api.MAX_REVIEW_MIN * 60, maxBytes: api.MAX_VIDEO_MB * 1048576,
      multi, nextLabel: () => (toChat ? v.exercise : `Point ${clipsOf(cur()).length + 1}`),
      onSave: async (blob, label) => {
        if (toChat) {
          const clip_path = await api.uploadChatClip(v.client_id, blob);
          addMessage(await api.sendMessage({ client_id: v.client_id, body: label && label !== v.exercise ? `Breakdown: ${v.exercise}, ${label}` : `Breakdown: ${v.exercise}`, video_id: v.id, clip_path }));
          return toast(`Sent to ${profile(v.client_id)?.name || "the athlete"}'s chat.`);
        }
        const row = D.clipsReady ? await api.addClip(cur(), blob, label) : await api.uploadBreakdown(v, blob);
        D.videos = D.videos.map((x) => (x.id === row.id ? row : x));
        paintClips(row);
        toast(ui.lib ? "Breakdown saved." : D.clipsReady ? `Saved "${label}". Record another point, or add a verdict and send.` : "Breakdown saved. Add a verdict and send it.");
      },
    });
    if (!ui.lib) prefetch(next ? [next.storage_path] : []);
  } catch (e) {
    root.innerHTML = `<div class="empty">Couldn't open the video: ${esc(e.message || e)}</div>`;
  }
}

/* compare picker */
// When a video was filmed: the date the coach set (migration 0015), else the day it was uploaded.
const fmtFilmed = (d) => fmtDay(d) + (d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : "");
const filmedOf = (v) => (v.filmed_on ? parseYmd(v.filmed_on) : new Date(v.uploaded_at));
const filmedReady = () => D.videos.some((x) => "filmed_on" in x);
async function paintCompare() {
  const box = document.getElementById("cmp-pick"), v = D.videos.find((x) => x.id === ui.bdId);
  if (!box || !v) return;
  box.hidden = !ui.cmpOpen;
  if (!ui.cmpOpen) return;
  const same = (x) => x.exercise.trim().toLowerCase() === v.exercise.trim().toLowerCase();
  const theirs = D.videos.filter((x) => x.client_id === v.client_id && x.id !== v.id && x.storage_path)
    .sort((a, b) => same(b) - same(a) || filmedOf(b) - filmedOf(a)); // same exercise first, newest first
  const pick = (path, label, title, vid = "") => `<button class="item" data-act="cmp-pick" data-path="${esc(path)}" data-label="${esc(label)}" data-vid="${esc(vid)}">${title}</button>`;
  box.innerHTML = `<div class="section-head"><h3>Compare with</h3><button class="link" data-act="cmp-toggle">Close</button></div>
    <p class="kicker">${esc(profile(v.client_id)?.name || "Client")}'s other videos</p>
    ${theirs.length ? `<div class="list">${theirs.map((x) => pick(x.storage_path, fmtFilmed(filmedOf(x)), `<div class="row spread"><strong>${esc(x.exercise)}</strong><span class="row">${verdictChip(x.verdict)}<span class="small muted">${fmtFilmed(filmedOf(x))}</span></span></div>`, x.id)).join("")}</div>` : '<p class="small muted">No other videos from them yet.</p>'}
    <p class="kicker">Your reference reps</p>
    ${ui.refs == null ? '<p class="small muted">Loading...</p>' : ui.refs.length ? `<div class="list">${ui.refs.map((r) =>
      `<div class="row ref-row">${pick(r.path, r.label, `<strong>${esc(r.label)}</strong>`)}<button class="btn small ghost" data-act="ref-del" data-path="${esc(r.path)}" aria-label="Delete ${esc(r.label)}">Delete</button></div>`).join("")}</div>` : '<p class="small muted">None yet. Add a clip of a good rep and use it with any athlete.</p>'}
    <div class="row"><input class="t" id="ref-label" maxlength="50" placeholder="Name it, e.g. Back Squat side on" aria-label="Reference rep name">
    <label class="btn small" for="ref-file">Add reference rep</label><input id="ref-file" type="file" accept="video/*" hidden></div>
    <p class="small" id="ref-msg" role="status"></p>`;
  if (ui.refs == null) {
    try { ui.refs = await api.listRefs(me.id); } catch (e) { ui.refs = []; toast(`Couldn't load your reference reps: ${e.message || e}`); }
    paintCompare();
  }
}
function cmpState(text, on) {
  const s = document.getElementById("cmp-state"), b = document.getElementById("cmp-btn");
  if (s) s.innerHTML = text;
  if (b) { b.textContent = on ? "Change compare" : "Compare"; }
}
// A date box under each clip when comparing. Changing one renames the tag on that clip and, for an athlete's video, saves when it was filmed.
function cmpDates(v, cmp) {
  const box = (i, title, vid, ref, val) => `<label class="f small">${title}<input class="t" type="date" data-change="cmp-date" data-i="${i}" data-vid="${esc(vid)}" data-ref="${esc(ref)}" value="${esc(val)}"></label>`;
  const c = cmp.vid ? D.videos.find((x) => x.id === cmp.vid) : null;
  return `<div class="grid2 cmp-dates">${box(0, "This video filmed", v.id, "", ymd(filmedOf(v)))}${box(1, c ? "Compare video filmed" : `${esc(cmp.label)} filmed`, cmp.vid || "", c ? "" : cmp.label, c ? ymd(filmedOf(c)) : "")}</div>`;
}
async function pickCompare(path, label, vid = "") {
  if (!bd) return;
  if (bd.recording) return toast("Stop recording before changing the compare video.");
  ui.cmpOpen = false; paintCompare();
  cmpState("Loading compare video...");
  try {
    const url = await api.videoBlobUrl(path);
    if (!bd || !bd.setCompare(url, label)) { URL.revokeObjectURL(url); cmpState(""); return; }
    const v = D.videos.find((x) => x.id === ui.bdId);
    cmpState(`Comparing with <strong>${esc(label)}</strong>. Line the reps up one at a time, then play Both. Tap Overlay to lay it over this video instead. <button class="link" data-act="cmp-clear">Remove</button>${v ? cmpDates(v, { vid, label }) : ""}`, true);
  } catch (e) { cmpState(`Couldn't load that video: ${esc(e.message || e)}`); }
}
async function addRef(file) {
  const msg = document.getElementById("ref-msg"), label = document.getElementById("ref-label")?.value.trim();
  if (!label) { msg.textContent = "Name the reference rep first, then choose the video."; document.getElementById("ref-label")?.focus(); return; }
  try {
    const f = await prepareVideo(file, (t) => (msg.textContent = t));
    msg.textContent = "Uploading...";
    const r = await api.uploadRef(me.id, f, label);
    ui.refs = [r, ...(ui.refs || [])];
    await pickCompare(r.path, r.label);
  } catch (e) { msg.textContent = `Didn't upload: ${e.message || e}`; }
}

/* ----- coach: programs ----- */
/* ----- program builder, laid out like TrainHeroic's: program list, week x day calendar, session builder ----- */
const initials = (s) => String(s || "").replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/).filter(Boolean).slice(0, 3).map((w) => w[0]).join("").toUpperCase() || "P";
const tile = (name) => `<span class="th-tile" aria-hidden="true">${esc(initials(name))}</span>`;
const BICON = {
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  up: '<path d="m6 15 6-6 6 6"/>', down: '<path d="m6 9 6 6 6-6"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/>', repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>', search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', play: '<path d="M8 5v14l11-7z"/>',
  book: '<path d="M4 19V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2zm0 0a2 2 0 0 0 2 2h14"/>', left: '<path d="m15 6-6 6 6 6"/>', right: '<path d="m9 6 6 6-6 6"/>', paste: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
};
const ico = (k) => svg(BICON[k]);
// Block categories, as TrainHeroic names them. The category is also the block's title until the coach types one.
const CATS = ["Uncategorized", "Prep", "Speed/Agility", "Skill/Tech", "Strength/Power", "Conditioning", "Recovery"];
// What a block is scored in. Stored as the "(FOR X)" tag the athlete app already reads; Rounds + reps is ours, TrainHeroic can't score it.
// TrainHeroic's Results list in its order, then Rounds + reps; older tags ("(FOR METRES)", "(FOR LOAD)") still show under their own name.
const RESULTS = [...CIRCUIT_RESULTS.map((l) => [resultTag(l), l]), ["(FOR ROUNDS + REPS)", "Rounds + reps"], ["(FOR METRES)", "Metres"], ["(FOR LOAD)", "Load"]];
const resultSelect = (e, attrs, label) => {
  const cur = String(e.score || ""), known = RESULTS.some(([v]) => v === cur);
  return `<select class="t mini th-res" data-change="score" ${attrs} aria-label="${label}">${known ? "" : `<option value="${esc(cur)}" selected>${esc(cur.replace(/[()]/g, ""))}</option>`}${RESULTS.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${!v && !isCircuit(e) ? "-" : l}</option>`).join("")}</select>`;
};
// The set table's measure column, labelled the way TrainHeroic labels it.
const MEASURE = { "": "Optional", kg: "Weight (kg)", "% 1RM": "Weight (%)", RPE: "RPE", Watts: "Watts", Seconds: "Seconds (s)", Metres: "Distance (meters)", Calories: "Calories (cal)", Time: "Time (min:sec)", Velocity: "Velocity (m/s)", Other: "Other Number" };
const tagOf = (e) => String(e.score || "").replace(/[()]/g, "").trim();
const isCircuit = (e) => e.kind === "circuit";

/* ----- coach: the Library, filed like TrainHeroic's: one flat table per type, A to Z, 100 a page ----- */
const LIB_TABS = [["programs", "Programs"], ["sessions", "Sessions"], ["exercises", "Exercises"], ["circuits", "Circuits"], ["prescriptions", "Prescriptions"]];
const KIND_OF = { sessions: "session", circuits: "circuit", prescriptions: "prescription" };
const libOf = (kind) => (D.libItems || []).filter((x) => x.kind === kind);
const libItem = (id) => (D.libItems || []).find((x) => x.id === id);
const myName = () => me?.name || "Coach";
const byName = (a, b) => a.name.localeCompare(b.name);
const short = (s, n = 90) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const chips = (list) => (list?.length ? `<span class="lib-chips">${list.map((t) => `<span class="lib-chip">${esc(t)}</span>`).join("")}</span>` : "");
const titleBtn = (act, id, name) => `<button class="th-title" data-act="${act}" data-id="${id}">${tile(name)}<span>${esc(name)}</span></button>`;
const hasVideo = (x) => !!(x?.demo_url || x?.demo_path);
const libDate = (iso) => (iso ? new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "");
const libState = (tab) => ((ui.libState ||= {})[tab] ||= { q: "", tag: "", sort: "title", dir: "asc", page: 0 });

function libRows(tab) {
  if (tab === "programs") return libraryPrograms();
  if (tab === "exercises") return D.exercises;
  return libOf(KIND_OF[tab]);
}
const rowTitle = (tab, r) => (tab === "programs" || tab === "exercises" ? r.name : r.title);
const rowTags = (tab, r) => (tab === "programs" || tab === "sessions" ? [] : r.tags || []);
function libCols(tab, usage) {
  const title = { k: "title", label: "Title", get: (r) => rowTitle(tab, r) };
  const by = { k: "by", label: "Created By", get: (r) => r.created_by || "" };
  const tags = { k: "tags", label: tab === "prescriptions" ? "Categories" : "Tags", get: (r) => (r.tags || []).join(", "), cell: (r) => chips(r.tags) };
  switch (tab) {
    case "programs": return [
      { ...title, cell: (p) => titleBtn("open-program", p.id, p.name) },
      { k: "weeks", label: "Weeks", num: true, get: (p) => p.weeks.length },
      { k: "sessions", label: "Sessions", num: true, get: (p) => p.weeks.reduce((a, w) => a + w.days.length, 0) },
      { k: "usage", label: "Athletes", num: true, get: (p) => usage.get(p.id) || 0 },
      { k: "desc", label: "Description", get: (p) => p.note || "", cell: (p) => `<span class="small muted">${esc(short(p.note))}</span>` },
      { k: "act", label: "Actions", cell: (p) => `<span class="row nowrap"><button class="th-ib" data-act="open-program" data-id="${p.id}" title="Edit" aria-label="Edit ${esc(p.name)}">${ico("pencil")}</button><button class="th-ib" data-act="prog-settings" data-id="${p.id}" title="Settings" aria-label="Settings for ${esc(p.name)}">${ico("gear")}</button></span>` }];
    case "sessions": return [
      { ...title, cell: (r) => titleBtn("open-tpl", r.id, r.title) }, by,
      { k: "date", label: "Date Created", get: (r) => r.created_at || "", cell: (r) => `<span class="small num">${libDate(r.created_at)}</span>` },
      { k: "act", label: "Actions", cell: (r) => `<button class="th-ib" data-act="lib-del-one" data-id="${r.id}" title="Delete" aria-label="Delete ${esc(r.title)}">${ico("trash")}</button>` }];
    case "exercises": return [
      { ...title, cell: (x) => titleBtn("open-ex", x.id, x.name) },
      { k: "video", label: "Video", get: (x) => (hasVideo(x) ? 0 : 1), cell: (x) => (hasVideo(x) ? `<span class="lib-vid" title="Has a video">${ico("play")}</span>` : "") },
      { k: "pop", label: "Points of Performance", get: (x) => x.cues || "", cell: (x) => `<span class="small muted">${esc(short(x.cues, 70))}</span>` },
      { k: "swaps", label: "Suggested Swaps", get: (x) => (x.swaps || []).join(", "), cell: (x) => `<span class="small">${esc((x.swaps || []).join(", "))}</span>` },
      tags, by];
    case "circuits": return [
      { ...title, cell: (r) => titleBtn("open-circ", r.id, r.title) },
      { k: "results", label: "Results", get: (r) => r.data?.results || "For Completion" },
      { k: "video", label: "Video", get: (r) => (r.data?.videos?.length ? 0 : 1), cell: (r) => (r.data?.videos?.length ? `<span class="lib-vid" title="${esc(r.data.videos.join(", "))}">${ico("play")}</span>` : "") },
      { k: "ins", label: "Instructions", get: (r) => r.data?.instructions || "", cell: (r) => `<span class="small muted">${esc(short(r.data?.instructions, 70))}</span>` },
      tags, by];
    default: return [
      { ...title, cell: (r) => titleBtn("open-rx", r.id, r.title) },
      { k: "sets", label: "Sets", num: true, get: (r) => r.data?.rows?.length || 0 },
      { k: "p1", label: "Parameter 1", get: (r) => r.data?.param1 || "" },
      { k: "p2", label: "Parameter 2", get: (r) => r.data?.param2 || "" },
      tags];
  }
}
function vPrograms() {
  const tab = ui.libTab || "programs", L = libState(tab), sel = ui.libSel || (ui.libSel = new Set());
  const usage = new Map();
  if (tab === "programs") for (const c of clients()) { const id = planFor(c).p?.id; if (id) usage.set(id, (usage.get(id) || 0) + 1); }
  const cols = libCols(tab, usage), all = libRows(tab), tagged = ["exercises", "circuits", "prescriptions"].includes(tab);
  const needsDb = !D.libReady && tab !== "programs";
  const rows = filterRows(all, { q: L.q, tag: L.tag, title: (r) => rowTitle(tab, r), tags: (r) => rowTags(tab, r) });
  const col = cols.find((c) => c.k === L.sort && c.get) || cols[0];
  const pg = pageOf(sortRows(rows, (r) => col.get(r), L.dir), L.page);
  const createLabel = { programs: "Create Program", sessions: "Create Session Template", exercises: "Create Exercise", circuits: "Create Circuit", prescriptions: "Create Prescription" }[tab];
  const tagWord = tab === "prescriptions" ? "categories" : "tags";
  const bar = `<div class="lib-bar">${tagged && !needsDb ? `<select class="t mini" data-change="lib-tag" aria-label="Filter by ${tagWord}"><option value="">All ${tagWord}</option>${tagCounts(all, (r) => rowTags(tab, r)).map(([t, n]) => `<option value="${esc(t)}"${t.toLowerCase() === L.tag.toLowerCase() ? " selected" : ""}>${esc(t)} (${n})</option>`).join("")}</select>` : "<span></span>"}
    <span class="row nowrap"><button class="th-ib" data-act="lib-del" title="Delete selected" aria-label="Delete selected"${sel.size ? "" : " disabled"}>${ico("trash")}</button>
    ${tab === "prescriptions" ? "" : `<label class="lib-search">${ico("search")}<input class="t" id="lib-q" type="search" data-input="lib-q" value="${esc(L.q)}" placeholder="Search" aria-label="Search ${tab} by title" autocomplete="off"></label>`}
    ${tab === "programs" && !all.length ? '<button class="btn" data-act="example-program">Start from an example block</button>' : ""}<button class="btn primary" data-act="lib-create"${needsDb ? " disabled" : ""}>${createLabel}</button></span></div>`;
  const allOn = pg.rows.length && pg.rows.every((r) => sel.has(r.id));
  const table = pg.rows.length ? `<div class="th-tablewrap"><table class="th-table lib-table"><thead><tr><th class="lib-ck"><input type="checkbox" data-change="lib-all" aria-label="Select every row on this page"${allOn ? " checked" : ""}></th>${cols.map((c) => c.get
      ? `<th${c.num ? ' class="num"' : ""}${L.sort === c.k ? ` aria-sort="${L.dir === "asc" ? "ascending" : "descending"}"` : ""}><button class="lib-sort" data-act="lib-sort" data-v="${c.k}">${c.label}${L.sort === c.k ? ico(L.dir === "asc" ? "up" : "down") : ""}</button></th>`
      : `<th>${c.label}</th>`).join("")}</tr></thead>
    <tbody>${pg.rows.map((r) => `<tr><td class="lib-ck"><input type="checkbox" data-change="lib-sel" data-id="${r.id}" aria-label="Select ${esc(rowTitle(tab, r))}"${sel.has(r.id) ? " checked" : ""}></td>${cols.map((c) => `<td${c.num ? ' class="num"' : ""}>${c.cell ? c.cell(r) : esc(c.get(r))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <div class="lib-pager"><span class="small muted num">${pg.from}-${pg.to} of ${pg.total}</span><button class="th-ib" data-act="lib-page" data-v="-1" aria-label="Previous page"${pg.page ? "" : " disabled"}>${ico("left")}</button><button class="th-ib" data-act="lib-page" data-v="1" aria-label="Next page"${pg.page < pg.pages - 1 ? "" : " disabled"}>${ico("right")}</button></div>`
    : `<div class="empty">${needsDb ? "This part of the library needs one database update first: paste run-0019-library.sql into Supabase's SQL editor and press Run." : L.q || L.tag ? "Nothing matches. Clear the search or the filter." : { programs: "No programs yet. Create one to start building.", sessions: "No session templates yet. Create one here, or open any session in a program and use Save to Library.", exercises: "No exercises yet.", circuits: "No circuits yet.", prescriptions: "No prescriptions yet. Save a set table from any exercise, or create one here." }[tab]}</div>`;
  return `<div class="th-libhead"><h1>Library</h1></div>
    <nav class="lib-tabs" role="tablist" aria-label="Library">${LIB_TABS.map(([k, l]) => `<button role="tab" data-act="lib-tab" data-v="${k}" aria-selected="${k === tab}">${l}</button>`).join("")}</nav>
    ${bar}${table}${ui.newProg ? newProgramModal() : ""}${libDrawer()}`;
}

// The right-hand drawer: one form per item type, edited as a draft until Save.
function libDrawer() {
  const dr = ui.drawer; if (!dr) return "";
  const body = dr.kind === "exercise" ? exDrawer(dr.d) : dr.kind === "circuit" ? circDrawer(dr.d) : rxDrawer(dr.d);
  return `<div class="dr-scrim" data-act="dr-cancel"></div><aside class="dr" role="dialog" aria-modal="true" aria-labelledby="dr-h">${body}</aside>`;
}
const drHead = (t) => `<div class="dr-head"><h2 id="dr-h">${t}</h2><button class="th-ib" data-act="dr-cancel" aria-label="Close">${ico("x")}</button></div>`;
const drFoot = (t) => `<div class="dr-foot"><button class="link" data-act="dr-cancel">Cancel</button><button class="btn primary" data-act="dr-save">${t}</button></div>`;
const paramSel = (k, cur, req, rerender) => `<select class="t" id="dr-${k}" data-dr="${k}"${rerender ? ' data-rerender="1"' : ""}>${PARAMS.filter((p) => p || !req).map((p) => `<option value="${esc(p)}"${p === (cur || "") ? " selected" : ""}>${p || "-"}</option>`).join("")}</select>`;
const drCount = (k, v) => `<span class="count num" id="dr-cnt-${k}">${String(v || "").length}/10000</span>`;
function tagBox(list, opts, label, placeholder) {
  const have = new Set(list.map((t) => t.toLowerCase()));
  return `<div class="f"><span>${label}</span>${list.length ? `<div class="lib-chips">${list.map((t, i) => `<span class="lib-chip">${esc(t)}<button data-act="dr-untag" data-i="${i}" aria-label="Remove ${esc(t)}">${ico("x")}</button></span>`).join("")}</div>` : ""}
    <input class="t" id="dr-tag" list="dr-tags" placeholder="${placeholder}" autocomplete="off" aria-label="Add to ${label}"><datalist id="dr-tags">${[...new Set(opts)].filter((o) => !have.has(o.toLowerCase())).map((o) => `<option value="${esc(o)}">`).join("")}</datalist></div>`;
}
const customTags = (rows, stock) => tagCounts(rows).map(([t]) => t).filter((t) => !stock.some((s) => s.toLowerCase() === t.toLowerCase()));
function exDrawer(d) {
  const lite = !D.libReady;
  return `${drHead(d.id ? "Edit Exercise" : "Create Exercise")}<div class="dr-body stack">
    <label class="f">Title<input class="t" id="dr-name" data-dr="name" maxlength="80" value="${esc(d.name)}" placeholder="Exercise title"></label>
    ${lite ? "" : `<h3 class="dr-sec">Default Parameters</h3><div class="grid2"><label class="f">Parameter 1${paramSel("param1", d.param1, true)}</label><label class="f">Parameter 2${paramSel("param2", d.param2)}</label></div>`}
    <h3 class="dr-sec">Video</h3>
    <label class="f">YouTube or Vimeo link<input class="t" type="url" id="dr-url" data-dr="demo_url" value="${esc(d.demo_url)}" placeholder="https://"></label>
    <div class="row"><label class="btn small" for="xl-file">Or upload a video</label><input id="xl-file" type="file" accept="video/*" hidden><span class="small muted" id="xl-file-name">${esc(ui.demoFile?.name || "")}</span>${d.demo_path ? `<button class="btn small ghost" data-act="demo" data-path="${esc(d.demo_path)}">Watch uploaded video</button>` : ""}${d.demo_url && !embedUrl(d.demo_url) ? `<a class="btn small ghost" href="${esc(d.demo_url)}" target="_blank" rel="noopener">Open link</a>` : ""}</div><div class="demo-vid">${embedUrl(d.demo_url) ? ytFrame(d.demo_url) : ""}</div>
    ${lite ? "" : `<h3 class="dr-sec">Suggested Swaps <span class="muted small">(max 3)</span></h3>${[0, 1, 2].map((i) => `<input class="t" list="dr-names" data-dr="swap" data-i="${i}" value="${esc(d.swaps[i] || "")}" placeholder="Swap ${i + 1}" aria-label="Suggested swap ${i + 1}">`).join("")}`}
    <div class="row spread"><h3 class="dr-sec">Points of Performance</h3>${drCount("cues", d.cues)}</div>
    <textarea class="th-ta" data-dr="cues" maxlength="10000" placeholder="Cues the athlete sees with the demo.">${esc(d.cues)}</textarea>
    ${lite ? '<p class="small muted">Tags, swaps, parameters and reference max arrive with the library database update (run-0019-library.sql).</p>' : `${tagBox(d.tags, [...STOCK_TAGS, ...customTags(D.exercises, STOCK_TAGS)], "Tags", "Add a tag")}
    <label class="f">Reference Max<input class="t" list="dr-names" data-dr="ref_max" value="${esc(d.ref_max)}" placeholder="${esc(d.name || "This exercise")}"><span class="small muted">When loads are prescribed in %, the working max of this exercise is referenced.</span></label>
    <label class="f">Track As<input class="t" list="dr-names" data-dr="track_as" value="${esc(d.track_as)}" placeholder="${esc(d.name || "This exercise")}"><span class="small muted">Sets logged on this exercise count towards that exercise's charts and PRs.</span></label>
    <datalist id="dr-names">${D.exercises.filter((x) => x.id !== d.id).map((x) => `<option value="${esc(x.name)}">`).join("")}</datalist>`}
  </div>${drFoot("Save Exercise")}`;
}
function circDrawer(d) {
  const withVid = D.exercises.filter(hasVideo).map((x) => x.name);
  return `${drHead(d.id ? "Edit Circuit" : "Create Circuit")}<div class="dr-body stack">
    <label class="f">Title<input class="t" id="dr-title" data-dr="title" maxlength="120" value="${esc(d.title)}" placeholder="Circuit title"></label>
    <div class="row spread"><h3 class="dr-sec">Instructions</h3>${drCount("instructions", d.instructions)}</div>
    <textarea class="th-ta" data-dr="instructions" maxlength="10000" placeholder="EX.&#10;3 Rounds for Time&#10;400m Run&#10;21 Kettlebell Swings 24/16kg">${esc(d.instructions)}</textarea>
    <label class="f">Results<select class="t" data-dr="results" aria-label="Select leaderboard">${CIRCUIT_RESULTS.map((r) => `<option${r === d.results ? " selected" : ""}>${r}</option>`).join("")}</select></label>
    ${tagBox(d.tags, [...STOCK_TAGS, ...customTags(libOf("circuit"), STOCK_TAGS)], "Tags", "Add a tag")}
    <div class="f"><span>Videos</span>${d.videos.length ? `<div class="lib-chips">${d.videos.map((v, i) => `<span class="lib-chip">${esc(v)}<button data-act="dr-unvid" data-i="${i}" aria-label="Remove ${esc(v)}">${ico("x")}</button></span>`).join("")}</div>` : ""}
      <input class="t" id="dr-vid" list="dr-vids" placeholder="${withVid.length ? "Add an exercise video" : "No exercises have a video yet"}" autocomplete="off" aria-label="Add an exercise video"${withVid.length ? "" : " disabled"}><datalist id="dr-vids">${withVid.filter((n) => !d.videos.includes(n)).map((n) => `<option value="${esc(n)}">`).join("")}</datalist></div>
  </div>${drFoot("Save Circuit")}`;
}
const sameRx = (a, b) => a.param1 === b.param1 && (a.param2 || "") === (b.param2 || "") && JSON.stringify((a.rows || []).map((r) => [String(r.reps).trim(), String(r.val).trim()])) === JSON.stringify((b.rows || []).map((r) => [String(r.reps).trim(), String(r.val).trim()]));
function rxDrawer(d) {
  const dup = libOf("prescription").find((r) => r.id !== d.id && sameRx(r.data || {}, d));
  return `${drHead(d.id ? "Edit Prescription" : "Create Prescription")}<div class="dr-body stack">
    <div class="th-rx" id="dr-rxt">${esc(rxTitle(d))}</div>
    <div class="grid3"><label class="f">Sets<select class="t" data-change="dr-sets">${Array.from({ length: 10 }, (_, i) => `<option${i + 1 === d.rows.length ? " selected" : ""}>${i + 1}</option>`).join("")}</select></label>
      <label class="f">Parameter 1${paramSel("param1", d.param1, true, true)}</label><label class="f">Parameter 2${paramSel("param2", d.param2, false, true)}</label></div>
    <table class="sets th"><thead><tr><th class="num">Set</th><th>${esc(d.param1)}</th>${d.param2 ? `<th>${esc(d.param2)}</th>` : ""}</tr></thead>
      <tbody>${d.rows.map((r, i) => `<tr><td class="num muted">${i + 1}</td><td><input class="t num" data-dr="rx" data-i="${i}" data-f="reps" value="${esc(r.reps)}" aria-label="Set ${i + 1} ${esc(d.param1)}"></td>${d.param2 ? `<td><input class="t num" data-dr="rx" data-i="${i}" data-f="val" value="${esc(r.val)}" aria-label="Set ${i + 1} ${esc(d.param2)}"></td>` : ""}</tr>`).join("")}</tbody></table>
    ${tagBox(d.tags, [...RX_CATEGORIES, ...customTags(libOf("prescription"), RX_CATEGORIES)], "Category", "Add a category")}
    ${dup ? '<p class="small">This prescription is already in the library.</p>' : ""}
  </div>${drFoot("Save Prescription")}`;
}
const newEx = () => ({ name: "", param1: "Reps", param2: "Weight (kg)", demo_url: "", demo_path: null, swaps: ["", "", ""], cues: "", tags: [], ref_max: "", track_as: "" });
const exDraft = (x) => ({ ...newEx(), ...structuredClone(x), param1: x.param1 || "Reps", param2: x.param2 ?? "Weight (kg)", swaps: [...(x.swaps || []), "", "", ""].slice(0, 3), tags: [...(x.tags || [])], cues: x.cues || "", demo_url: x.demo_url || "", ref_max: x.ref_max || "", track_as: x.track_as || "" });
const circDraft = (it) => ({ id: it?.id, created_by: it?.created_by, title: it?.title || "", instructions: it?.data?.instructions || "", results: it?.data?.results || "For Completion", tags: [...(it?.tags || [])], videos: [...(it?.data?.videos || [])] });
const blankRows = (n) => Array.from({ length: n }, () => ({ reps: "", val: "" }));
const rxDraft = (it) => ({ id: it?.id, created_by: it?.created_by, param1: it?.data?.param1 || "Reps", param2: it?.data?.param2 ?? "Weight (%)", rows: structuredClone(it?.data?.rows?.length ? it.data.rows : blankRows(3)), tags: [...(it?.tags || [])] });
function drInput(t) {
  const d = ui.drawer?.d, k = t.dataset.dr; if (!d) return;
  if (k === "swap") d.swaps[+t.dataset.i] = t.value;
  else if (k === "rx") {
    // Like the builder's set table: a value fills every set below it.
    const i = +t.dataset.i, f = t.dataset.f; d.rows = autofill(d.rows, i, f, t.value);
    d.rows.forEach((r, j) => { if (j > i) { const el = document.querySelector(`[data-dr="rx"][data-i="${j}"][data-f="${f}"]`); if (el) el.value = r[f]; } });
  }
  else d[k] = t.value;
  if (k === "demo_url") { const box = t.closest(".dr-body")?.querySelector(".demo-vid"), src = embedUrl(t.value); if (box && (box.querySelector("iframe")?.src || "") !== src) box.innerHTML = src ? ytFrame(t.value) : ""; }
  const c = document.getElementById(`dr-cnt-${k}`); if (c) c.textContent = `${t.value.length}/10000`;
  const h = document.getElementById("dr-rxt"); if (h) h.textContent = rxTitle(d);
}
function drAddTag(t, key) {
  const d = ui.drawer?.d, v = t.value.trim(); if (!d || !v) return;
  if (key === "videos") { if (!d.videos.includes(v) && D.exercises.some((x) => x.name === v)) d.videos.push(v); }
  else d.tags = cleanTags([...d.tags, v]);
  ui.focus = t.id; render();
}
async function drSave(btn) {
  const dr = ui.drawer, d = dr.d, by = d.created_by || myName();
  if (dr.kind === "exercise") {
    const name = d.name.trim(), url = d.demo_url.trim();
    if (!name) return toast("Give the exercise a title.");
    const dup = D.exercises.find((x) => x.id !== d.id && exKey(x.name) === exKey(name));
    if (dup) return toast(`${dup.name} is already in the library.`);
    if (url && !/^https:\/\//i.test(url)) return toast("The video link needs to start with https://");
    btn.disabled = true;
    let demo_path = d.demo_path || null, up = null;
    try {
      if (ui.demoFile) { const f = await prepareVideo(ui.demoFile, (t) => (btn.textContent = t)); btn.textContent = "Uploading..."; up = demo_path = await api.uploadDemo(me.id, f, name); }
      const x = { id: d.id, name, demo_url: url, demo_path, cues: d.cues.trim() };
      if (D.libReady) Object.assign(x, { param1: d.param1, param2: d.param2, tags: cleanTags(d.tags), swaps: cleanSwaps(d.swaps), ref_max: d.ref_max.trim(), track_as: d.track_as.trim(), created_by: by });
      const row = await api.saveExercise(x);
      if (up && d.demo_path && d.demo_path !== up) api.removeFile(d.demo_path).catch(() => {});
      D.exercises = [...D.exercises.filter((y) => y.id !== row.id), row].sort(byName); pickNames = null;
      ui.demoFile = null; ui.drawer = null; render(); toast(`${name} saved.`);
    } catch (e) { if (up) api.removeFile(up).catch(() => {}); btn.disabled = false; btn.textContent = "Save Exercise"; fail(e, "Exercise"); }
    return;
  }
  const it = dr.kind === "circuit"
    ? { id: d.id, kind: "circuit", title: d.title.trim(), tags: cleanTags(d.tags), data: { instructions: d.instructions, results: d.results, videos: d.videos }, created_by: by }
    : { id: d.id, kind: "prescription", title: rxTitle(d) || "Prescription", tags: cleanTags(d.tags), data: { param1: d.param1, param2: d.param2, rows: d.rows.map((r) => ({ reps: String(r.reps).trim(), val: String(r.val).trim() })) }, created_by: by };
  if (!it.title) return toast("Give the circuit a title.");
  btn.disabled = true;
  try { await keepLibItem(it); ui.drawer = null; render(); toast(`${it.title} saved.`); }
  catch (e) { btn.disabled = false; fail(e, dr.kind === "circuit" ? "Circuit" : "Prescription"); }
}
async function keepLibItem(it) {
  const row = await api.saveLibItem(it);
  D.libItems = [...(D.libItems || []).filter((x) => x.id !== row.id), row];
  return row;
}
// Session templates open in the session builder, as a one-session program that saves to the library.
function openTemplate(it) {
  const day = it ? { exercises: [], coachNote: "", ...structuredClone(it.data), dow: 1 } : { name: "", coachNote: "", exercises: [] };
  day.id ||= newId(); day.dow = 1;
  ui.tplProg = { id: "tpl", tpl: true, name: "Session template", itemId: it?.id || null, created_by: it?.created_by || "", weeks: [{ days: [day] }] };
  go(() => { ui.programId = "tpl"; ui.week = 0; ui.sess = { w: 0, id: day.id }; ui.view = "session"; ui.drawer = null; });
  scrollTo(0, 0);
}
async function saveTpl(p) {
  const day = p.weeks[0].days[0]; if (!day) return;
  p.dirty = false;
  const row = await keepLibItem({ id: p.itemId, kind: "session", title: (day.name || "").trim().slice(0, 120) || "Untitled session", tags: [], data: day, created_by: p.created_by || myName() });
  p.itemId = row.id;
}
const queueTpl = (p) => (p.saving = (p.saving || Promise.resolve()).catch(() => {}).then(() => saveTpl(p)));
// Pick a session template to drop onto a day ("Add from library").
function tplModal() {
  const a = ui.addTpl;
  return `<div class="th-scrim"><div class="th-modal" role="dialog" aria-modal="true" aria-labelledby="tp-h"><h2 id="tp-h">Add from Library</h2>
    <input class="t" id="tpl-q" type="search" data-input="tpl-q" placeholder="Search session templates" value="${esc(a.q || "")}" autocomplete="off" aria-label="Search session templates">
    <div class="tpl-list" id="tpl-list">${tplList(a.q)}</div>
    <div class="row th-modal-foot"><button class="link" data-act="tpl-cancel">Cancel</button></div></div></div>`;
}
function tplList(q) {
  const rows = sortRows(filterRows(libOf("session"), { q: q || "" }), (r) => r.title);
  return rows.map((r) => `<button class="item" data-act="tpl-add" data-id="${r.id}"><div class="row spread"><strong>${esc(r.title)}</strong><span class="small muted">${(r.data?.exercises || []).length} blocks</span></div></button>`).join("") || '<p class="small muted">No session templates match.</p>';
}
function newProgramModal() {
  const n = ui.newProg;
  return `<div class="th-scrim"><div class="th-modal" role="dialog" aria-modal="true" aria-labelledby="np-h"><h2 id="np-h">Create Program</h2>
    <label class="f">Program Name<input class="t" id="np-name" maxlength="75" data-input="np" placeholder="Ex: Hypertrophy Block 1" value="${esc(n.name)}"><span class="count num" id="np-count">${n.name.length}/75</span></label>
    <label class="f">Number of Weeks in Program<input class="t num" id="np-weeks" type="number" min="1" max="52" inputmode="numeric" data-input="np" value="${esc(n.weeks)}"></label>
    <div class="row th-modal-foot"><button class="link" data-act="np-cancel">Cancel</button><button class="btn primary" data-act="np-create" id="np-go"${n.name.trim() && +n.weeks >= 1 ? "" : " disabled"}>Create Program</button></div></div></div>`;
}

// Calendar card: tile, name, kebab, then each item as a letter circle, name and summary. Linked items share a line.
function sessCard(wi, day, current) {
  const labels = blockLabels(day.exercises), at = `data-w="${wi}" data-id="${day.id}"`, picked = ui.sel?.has(`${wi}:${day.id}`);
  const items = day.exercises.map((e, i) => {
    const head = ui.showTitles && (i === 0 || !linked(day.exercises, i)) ? `<span class="sx-head">${esc(e.section || e.cat || "")}</span>` : "";
    const tag = isCircuit(e) || (tagOf(e) && !(day.exercises[i + 1] && linked(day.exercises, i + 1))) ? (tagOf(e) ? `<span class="trophy">${TROPHY}${esc(tagOf(e))}</span>` : "") : "";
    const ins = ui.showIns && e.note ? `<span class="sx-ins">${esc(e.note)}</span>` : "";
    return `${head}<span class="sx${linked(day.exercises, i) ? " ss" : ""}"><span class="lb">${labels[i] || ""}</span><span class="sx-t"><span>${esc(e.name || (isCircuit(e) ? "Circuit" : "New exercise"))}</span>${rxSummary(e) ? `<span class="small num">${esc(rxSummary(e))}</span>` : ""}${tag}${ins}</span></span>`;
  }).join("");
  return `<div class="sess-box${picked ? " picked" : ""}" draggable="true" data-w="${wi}" data-id="${day.id}"><button class="sess${current ? " on" : ""}" data-act="open-sess" ${at}><span class="sess-top">${tile(day.name)}<span class="sess-name">${esc(day.name || "Session")}</span></span>
    ${ui.showIns && day.coachNote ? `<span class="sx-ins">${esc(day.coachNote)}</span>` : ""}${items}${day.exercises.length ? "" : '<span class="muted small">No blocks yet</span>'}</button>
    <details class="kebab"><summary aria-label="Options for ${esc(day.name || "session")}">&#8942;</summary><div class="kmenu">
      <button data-act="open-sess" ${at}>Edit</button><button data-act="card-repeat" ${at}>Repeat</button><button data-act="card-copy" ${at}>Copy</button><button data-act="card-savetpl" ${at}>Save to Library</button><button class="danger" data-act="card-del" ${at}>Delete</button></div></details></div>`;
}
const TROPHY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 14v4M8 21h8M9 18h6"/></svg>';
const clipSessions = () => { const c = clip.get(); return c?.kind === "sessions" ? c.data : c?.kind === "session" ? [{ dw: 0, dc: 0, day: c.data }] : null; };
function vProgramEdit() {
  const p = program(ui.programId);
  if (!p) { ui.view = null; return vPrograms(); }
  if (!p.weeks.length) p.weeks.push({ days: [] });
  const cs = clipSessions(), cw = clip.get()?.kind === "week", fromLib = D.libReady && libOf("session").length;
  let out = `${clipBar()}<div class="row spread"><button class="link" data-act="back">${p.owner_id ? "Back to athlete" : "Back to programs"}</button><span class="save-pill" id="save-state">${ui.saveState || "Saved"}</span></div>
    ${p.owner_id ? `<div class="kicker">Program just for ${esc(profile(p.owner_id)?.name || "one athlete")}</div>` : ""}
    <div class="th-sub"><span class="row">${tile(p.name)}<strong class="th-pname">${esc(p.name)}</strong><span class="muted">${p.weeks.length} Week Program</span></span>
      <span class="row th-icons"><span class="th-pop"><button class="th-ib" data-act="pv-opts" aria-label="View options" aria-expanded="${!!ui.pvOpts}">${ico("eye")}</button>${ui.pvOpts ? `<div class="kmenu th-menu"><button data-act="pv-ins">${ui.showIns ? "Hide" : "Show"} Instructions</button><button data-act="pv-titles">${ui.showTitles ? "Hide" : "Show"} Block Titles</button></div>` : ""}</span>
      <button class="th-ib" data-act="p-settings" aria-label="Program settings" aria-expanded="${!!ui.pSettings}">${ico("gear")}</button></span></div>
    ${ui.pSettings ? `<section class="card stack"><div class="grid2"><label class="f">Program Name<input class="t" id="p-name" maxlength="75" data-input="p-name" value="${esc(p.name)}"></label>
      <label class="f">Description<input class="t" id="p-note" data-input="p-note" value="${esc(p.note)}"></label></div>
      <div class="row"><button class="btn small" data-act="add-week">Add a week</button>${ui.confirmDelProgram ? '<span>Delete this program? Clients on it lose their sessions.</span><button class="btn small primary" data-act="del-program-yes">Delete</button><button class="btn small" data-act="del-program-no">Keep it</button>' : '<button class="btn small danger" data-act="del-program">Delete program</button>'}</div></section>` : ""}
    <div class="pgrid-wrap"><div class="pgrid" id="pgrid">${DAY_ORDER.map((dow) => `<div class="pg-head">Day ${dayNum(dow)} <span class="muted">${DOW_LONG[dow].slice(0, 3)}</span></div>`).join("")}`;
  p.weeks.forEach((w, wi) => {
    out += `<div class="pg-week"><h2>Week ${wi + 1}</h2><span class="pg-wk-acts"><button class="link small" data-act="clip-week" data-w="${wi}">Copy week</button>${cw ? `<button class="link small" data-act="paste-week" data-w="${wi}">Paste week after</button>` : ""}<button class="link small" data-act="dup-week" data-w="${wi}">Copy to new week</button>${p.weeks.length > 1 ? `<button class="link small danger" data-act="del-week" data-w="${wi}">Delete week</button>` : ""}</span></div>`;
    out += DAY_ORDER.map((dow) => { const here = w.days.filter((d) => d.dow === dow);
      return `<div class="pg-cell${here.length ? "" : " empty-day"}" data-w="${wi}" data-dow="${dow}">${here.map((d) => sessCard(wi, d)).join("")}
      <span class="pg-hover">${here.length ? `<button data-act="open-sess" data-w="${wi}" data-id="${here[0].id}">Edit</button><button data-act="sess-add" data-w="${wi}" data-dow="${dow}">Add session</button>` : `<button data-act="sess-add" data-w="${wi}" data-dow="${dow}" aria-label="Create session, week ${wi + 1} day ${dayNum(dow)}">Create session</button>`}${fromLib ? `<button data-act="tpl-pick" data-w="${wi}" data-dow="${dow}">Add from library</button>` : ""}${cs ? `<button data-act="paste-sess" data-w="${wi}" data-dow="${dow}">Paste ${cs.length} session${cs.length === 1 ? "" : "s"}</button>` : ""}</span></div>`; }).join("");
  });
  out += `</div></div><div class="row"><button class="btn" data-act="add-week">Add a week</button>${cw ? `<button class="btn" data-act="paste-week" data-w="${p.weeks.length - 1}">Paste ${esc(clip.get().label)} at the end</button>` : ""}</div>
    <p class="small muted">Drag a session to move it. Drag a box around sessions to repeat, copy or delete them. Right-click a day to copy or paste.</p>`;
  if (ui.sel?.size) out += `<div class="th-selbar" role="toolbar" aria-label="Selected sessions"><button data-act="sel-clear">${ico("x")} Back</button><span>${ui.sel.size} Session${ui.sel.size === 1 ? "" : "s"} Selected</span><span class="row"><button data-act="sel-repeat">${ico("repeat")} Repeat</button><button data-act="sel-copy">${ico("copy")} Copy</button><button data-act="sel-del">${ico("trash")} Delete</button></span></div>`;
  if (ui.ctx) {
    const k = ui.ctx, n = p.weeks[k.w]?.days.filter((d) => d.dow === k.dow).length || 0;
    out += `<div class="kmenu th-ctx" style="left:${k.x}px;top:${k.y}px"><button data-act="ctx-copy"${n ? "" : " disabled"}>Copy ${n} Session${n === 1 ? "" : "s"}</button><button data-act="paste-sess" data-w="${k.w}" data-dow="${k.dow}"${cs ? "" : " disabled"}>Paste ${cs?.length || 0} Session${cs?.length === 1 ? "" : "s"}</button><button class="danger" data-act="ctx-del"${n ? "" : " disabled"}>Delete ${n} Session${n === 1 ? "" : "s"}</button></div>`;
  }
  if (ui.repeat) out += repeatModal(p);
  if (ui.addTpl) out += tplModal();
  return out;
}
// Repeat: one session through a later week on chosen days, or a selection forward N times.
function repeatModal(p) {
  const r = ui.repeat;
  if (r.one) {
    const { w, day } = r.one;
    return `<div class="th-scrim"><div class="th-modal" role="dialog" aria-modal="true" aria-labelledby="rp-h"><h2 id="rp-h">Repeat 1 Session</h2>
      <label class="f">Repeat through<select class="t" id="rp-through">${p.weeks.map((_, i) => i >= w ? `<option value="${i}"${i === p.weeks.length - 1 ? " selected" : ""}>End of Week ${i + 1}</option>` : "").join("")}</select></label>
      <fieldset class="th-days"><legend class="small muted">Days</legend>${DAY_ORDER.map((dow) => `<label><input type="checkbox" data-rp-day="${dow}"${dow === day.dow ? " checked" : ""}> Day ${dayNum(dow)}</label>`).join("")}</fieldset>
      <div class="row th-modal-foot"><button class="link" data-act="rp-cancel">Cancel</button><button class="btn primary" data-act="rp-apply">Apply Changes</button></div></div></div>`;
  }
  const { items, span, maxW } = r, max = Math.floor((p.weeks.length - 1 - maxW) / span);
  const busy = (k) => items.filter((it) => p.weeks[it.w + k * span]?.days.some((d) => d.dow === it.day.dow)).length;
  const taken = Array.from({ length: max }, (_, i) => busy(i + 1)).reduce((a, b) => a + b, 0);
  return `<div class="th-scrim"><div class="th-modal" role="dialog" aria-modal="true" aria-labelledby="rp-h"><h2 id="rp-h">Repeat ${items.length} Session${items.length === 1 ? "" : "s"}</h2>
    ${max ? `<label class="f">Repeat<select class="t" id="rp-times">${Array.from({ length: max }, (_, i) => `<option value="${i + 1}"${i + 1 === max ? " selected" : ""}>${i + 1} Time${i ? "s" : ""}</option>`).join("")}</select></label>
    <p class="small muted">Copies ${span === 1 ? "this week's pattern" : `this ${span}-week pattern`} into the following weeks.${taken ? ` Some of those days already have a session; the copies go alongside them.` : ""}</p>` : '<p class="small">There are no later weeks to repeat into. Add a week first.</p>'}
    <div class="row th-modal-foot"><button class="link" data-act="rp-cancel">Cancel</button><button class="btn primary" data-act="rp-apply"${max ? "" : " disabled"}>Apply Changes</button></div></div></div>`;
}

// Session builder: mini calendar and a live preview on the left, the session on the right.
function previewOf(day, current) {
  const labels = blockLabels(day.exercises);
  return `<div class="pv${current ? " on" : ""}"><button class="pv-head" data-act="open-sess" data-w="${ui.sess.w}" data-id="${day.id}">${tile(day.name)}<span>${esc(day.name || "Session")}</span></button>
    ${day.exercises.map((e, i) => `<span class="sx${linked(day.exercises, i) ? " ss" : ""}"><span class="lb">${labels[i] || ""}</span><span class="sx-t"><span>${esc(e.name || (isCircuit(e) ? "Circuit" : e.section || e.cat || "Strength/Power"))}</span><span class="small num" id="pv-${e.id}">${esc(rxSummary(e))}</span></span></span>`).join("")}</div>`;
}
function vSession() {
  const p = program(ui.programId), s = ui.sess;
  if (!p || !s || !p.weeks[s.w]) { ui.view = p ? "program" : null; return p ? vProgramEdit() : vPrograms(); }
  const wk = p.weeks[s.w], day = wk.days.find((d) => d.id === s.id), dow = day ? day.dow : s.dow, di = wk.days.indexOf(day);
  const sameDay = wk.days.filter((d) => d.dow === dow), cs = clipSessions(), cb = clip.get(), tpl = !!p.tpl;
  const cal = tpl ? "" : p.weeks.map((w, wi) => `<div class="cal-wk"><span class="kicker">Week ${wi + 1}</span><div class="cal-row">${DAY_ORDER.map((dd) => {
    const n = w.days.filter((d) => d.dow === dd).length;
    return `<button class="cal-d num" data-act="sess-day" data-w="${wi}" data-dow="${dd}"${wi === s.w && dd === dow ? ' aria-current="true"' : ""} aria-label="Week ${wi + 1} day ${dayNum(dd)}, ${n} session${n === 1 ? "" : "s"}">${wi * 7 + dayNum(dd)}<span class="dots">${"&bull;".repeat(Math.min(n, 3))}</span></button>`; }).join("")}</div></div>`).join("");
  let out = `<div class="sess-layout"><aside class="sess-side">${tpl ? "" : `<div class="cal">${cal}</div>`}
    <div class="stack"><h2>Session Preview</h2>${tpl ? "" : `<span class="kicker">Day ${s.w * 7 + dayNum(dow)}</span>`}${sameDay.map((d) => previewOf(d, d === day)).join("") || '<p class="small muted">Rest day</p>'}</div></aside>
    <div class="sess-main stack">${clipBar()}
    <div class="row spread"><button class="link" data-act="back">${tpl ? "Back To Library" : ui.calBack ? "Back to calendar" : "Back To Program"}</button><span class="save-pill" id="save-state">${ui.saveState || "Saved"}</span></div>
    <div class="row spread th-h1"><h1>${tpl ? "Session Template Form" : `Week ${s.w + 1} Day ${dayNum(dow)}`}</h1>${day ? `<span class="row"><button class="th-ib" data-act="clip-sess" data-d="${di}" aria-label="Copy session" title="Copy session">${ico("copy")}</button>${tpl ? "" : `<button class="th-ib" data-act="card-savetpl" data-w="${s.w}" data-id="${day.id}" aria-label="Save to Library" title="Save to Library">${ico("book")}</button>`}${tpl ? "" : `<button class="th-ib" data-act="sess-del" data-d="${di}" aria-label="Delete session" title="Delete session">${ico("trash")}</button>`}</span>` : ""}</div>`;
  const fromLib = D.libReady && libOf("session").length ? `<button class="btn th-big" data-act="tpl-pick" data-w="${s.w}" data-dow="${dow}">Add from Library</button>` : "";
  const addSess = tpl ? "" : `<button class="btn th-big" data-act="sess-add" data-w="${s.w}" data-dow="${dow}">Add New Session</button>${fromLib}${cs ? `<button class="btn th-big" data-act="paste-sess" data-w="${s.w}" data-dow="${dow}">Paste ${cs.length} session${cs.length === 1 ? "" : "s"}</button>` : ""}`;
  if (!day) return out + `<div class="empty stack"><strong>Scheduled Rest Day</strong><div class="row th-adds">${addSess}</div></div></div></div>${ui.addTpl ? tplModal() : ""}`;
  if (sameDay.length > 1) out += `<div class="seg" role="group" aria-label="Sessions on this day">${sameDay.map((d) => `<button data-act="open-sess" data-w="${s.w}" data-id="${d.id}" aria-pressed="${d === day}">${esc(d.name || "Session")}</button>`).join("")}</div>`;
  out += `<label class="th-name">${tile(day.name)}<input class="th-sname" id="d-name-${day.id}" list="streams" data-input="d-name" data-d="${di}" value="${esc(day.name)}" placeholder="${tpl ? "Session Title" : `Week ${s.w + 1} Day ${dayNum(dow)}`}" aria-label="${tpl ? "Session title" : "Session name"}"><span class="th-pen">${ico("pencil")}</span></label>
    <section class="th-card"><div class="row spread"><strong>${tpl ? "Session Instructions" : "Coach Instructions"}</strong><span class="count num" id="cnt-d-${day.id}">${(day.coachNote || "").length}/10000</span></div>
      <textarea class="th-ta" id="d-note-${day.id}" maxlength="10000" data-input="d-note" data-d="${di}" data-count="cnt-d-${day.id}" placeholder="Use this area to help the athlete understand goals for today's session.">${esc(day.coachNote)}</textarea></section>`;
  const exs = day.exercises, labels = blockLabels(exs);
  groupsOf(exs).forEach(([a, b]) => {
    out += `<section class="th-block">${blockHead(exs[a], di, a)}`;
    for (let i = a; i <= b; i++) out += (i > a ? chain(di, i, true) : "") + exRow(exs[i], di, i, labels[i], i === a, i === b, exs.length);
    out += `</section>${b < exs.length - 1 ? chain(di, b + 1, false) : ""}`;
  });
  out += `<div class="th-adds"><button class="btn primary th-big" data-act="ex-add" data-d="${di}" title="Blocks are the building blocks of your session. They hold an exercise or a circuit; link blocks to make supersets.">Add Block</button>${cb?.kind === "block" ? `<button class="btn th-big" data-act="paste-block" data-d="${di}">Paste ${esc(cb.label)}</button>` : ""}${addSess ? `<hr>${addSess}` : ""}</div>
    <datalist id="streams">${STREAMS.map((x) => `<option value="${x}">`).join("")}</datalist></div></div>${ui.addTpl ? tplModal() : ""}`;
  return out;
}
function blockHead(e, di, ei) {
  const attrs = `data-d="${di}" data-e="${ei}"`, cat = e.cat || (isCircuit(e) ? "Conditioning" : "Strength/Power");
  return `<div class="blk-head"><select class="t mini th-cat" data-change="cat" ${attrs} aria-label="Block category" title="Change Block Category">${CATS.map((c) => `<option${c === cat ? " selected" : ""}>${c}</option>`).join("")}</select>
    <input class="blk-title" id="x-section-${e.id}" data-input="ex" data-k="section" ${attrs} value="${esc(e.section)}" placeholder="Block title" aria-label="Block title" title="Change Block Title">
    <span class="row">${isCircuit(e) ? "" : `<span class="th-lb" title="Score this block">${TROPHY}${resultSelect(e, attrs, "Block result")}</span>`}
    <details class="kebab"><summary aria-label="Block options">&#8943;</summary><div class="kmenu"><button data-act="clip-block" ${attrs}>Copy block</button>${isCircuit(e) ? `<button data-act="circ-savelib" ${attrs}>Save circuit to Library</button>` : ""}<button class="danger" data-act="blk-del" ${attrs}>Delete block</button></div></details></span></div>`;
}
const chain = (di, i, on) => `<div class="th-chain${on ? " on" : ""}"><button data-act="link" data-d="${di}" data-e="${i}" aria-label="${on ? "Remove superset" : "Create superset"}" title="${on ? "Remove superset" : "Create superset"}">${ico("link")}</button></div>`;
function exRow(e, di, ei, label, first, last, n) {
  const attrs = `data-d="${di}" data-e="${ei}"`, circ = isCircuit(e);
  const gut = `<div class="th-gut"><button class="th-ib" data-act="ex-del" ${attrs} aria-label="Delete ${esc(e.name || "exercise")}">${ico("trash")}</button>
    ${ei ? `<button class="th-ib" data-act="ex-up" ${attrs} aria-label="Move up" title="Move Exercise Up">${ico("up")}</button>` : ""}${ei < n - 1 ? `<button class="th-ib" data-act="ex-down" ${attrs} aria-label="Move down" title="Move Exercise Down">${ico("down")}</button>` : ""}</div>`;
  const pick = `<div class="xpick"><input class="t xname" id="x-name-${e.id}" data-input="ex" data-k="name" data-pick="1" ${attrs} value="${esc(e.name)}" placeholder="${circ ? "Circuit" : "Select Exercise or Circuit"}" autocomplete="off" role="combobox" aria-expanded="false" aria-label="${circ ? "Circuit name" : "Exercise"}"><div class="xlist" hidden></div></div>`;
  const count = (k, max = 10000) => `<span class="count num" id="cnt-${k}-${e.id}">${(e[k] || "").length}/${max}</span>`;
  let left, right;
  if (circ) {
    left = `${pick}<section class="th-card grey"><div class="row spread"><strong>Circuit Details</strong>${count("note")}</div>
      <textarea class="th-ta" id="x-note-${e.id}" maxlength="10000" data-input="ex" data-k="note" data-count="cnt-note-${e.id}" ${attrs} placeholder="EX.&#10;3 Rounds for Time&#10;400m Run&#10;21 Kettlebell Swings 24/16kg">${esc(e.note)}</textarea></section>`;
    right = `<label class="f">Results${resultSelect(e, attrs, "Circuit result")}</label>`;
  } else {
    const rows = rowsOf(e);
    left = `${pick}<section class="th-card"><div class="row spread"><strong>Exercise Instructions</strong>${count("note")}</div>
      <textarea class="th-ta" id="x-note-${e.id}" maxlength="10000" data-input="ex" data-k="note" data-count="cnt-note-${e.id}" ${attrs} placeholder="Add cues for this session.">${esc(e.note)}</textarea></section>
      <div class="grid3 th-extra">${fld("Tempo", "tempo", e, di, ei, "", "text", "3-0-1-0")}${fld("Rest", "rest", e, di, ei, "", "text", "Rest 2 min")}${fld("Cue (in brackets)", "cue", e, di, ei, "", "text", "full depth")}</div>`;
    const rxs = D.libReady ? libOf("prescription") : [];
    right = `<div class="th-rx" id="rx-${e.id}">${esc(rxSummary(e))}</div>
      ${D.libReady ? `<div class="row th-rxlib">${rxs.length ? `<select class="t mini" data-change="rx-apply" ${attrs} aria-label="Apply a prescription from the library"><option value="">Prescriptions</option>${sortRows(rxs, (r) => r.title).map((r) => `<option value="${r.id}">${esc(r.title)}</option>`).join("")}</select>` : ""}<button class="link small" data-act="rx-save" ${attrs}>Save Prescription</button></div>` : ""}
      <table class="sets th"><thead><tr><th class="num">${rows.length} Sets</th><th>Reps</th><th><select class="t mini" id="x-metric-${e.id}" data-change="metric" ${attrs} aria-label="Second column">${METRICS.map((m) => `<option value="${m}"${(e.metric || "") === m ? " selected" : ""}>${MEASURE[m] || m}</option>`).join("")}</select></th></tr></thead>
      <tbody>${rows.map((r, ri) => `<tr><td class="num muted">${ri + 1}</td><td><input class="t num" id="r-${e.id}-${ri}-reps" data-input="row" data-f="reps" data-r="${ri}" ${attrs} value="${esc(r.reps)}" aria-label="Set ${ri + 1} reps"></td>
        <td>${e.metric ? `<input class="t num" id="r-${e.id}-${ri}-val" data-input="row" data-f="val" data-r="${ri}" ${attrs} value="${esc(r.val)}" aria-label="Set ${ri + 1} ${esc(MEASURE[e.metric] || e.metric)}">` : ""}</td></tr>`).join("")}</tbody></table>
      <div class="th-setsbtn"><button data-act="row-pop" ${attrs} aria-label="Remove a set"${rows.length > 1 ? "" : " disabled"}>&minus;</button><span>Sets</span><button data-act="row-add" ${attrs} aria-label="Add a set">+</button></div>`;
  }
  return `<div class="th-ex${first ? " first" : ""}${last ? " last" : ""}" id="ex-${e.id}">${gut}<div class="th-lbcol"><span class="exb-lb" id="blk-${e.id}">${label || ""}</span></div><div class="th-exl stack">${left}</div><div class="th-exr stack">${right}</div></div>`;
}
function fld(label, key, e, di, ei, cls = "", type = "text", ph = "") {
  return `<label class="f ${cls}">${label}<input class="t" id="x-${key}-${e.id}" type="${type}" data-input="ex" data-k="${key}" data-d="${di}" data-e="${ei}" value="${esc(e[key])}"${ph ? ` placeholder="${esc(ph)}"` : ""}></label>`;
}
function saveProgramSoon() {
  const p = program(ui.programId); if (!p) return;
  const show = (t) => { ui.saveState = t; document.querySelectorAll("#save-state").forEach((x) => { x.textContent = t; x.dataset.state = t; }); };
  show("Saving...");
  if (p.tpl) { p.dirty = true; debounce("program", () => queueTpl(p).then(() => show("Saved")).catch((e) => { show("Not saved"); fail(e, "Session template"); })); return; }
  debounce("program", () => api.saveProgram(p).then(() => show("Saved")).catch((e) => { show("Not saved"); fail(e, "Program"); }));
}

// Exercise picker: every name in the exercise library or already used in a program, best matches first.
let pickNames = null;
function allExNames() {
  if (pickNames) return pickNames;
  const m = new Map();
  for (const x of D.exercises) m.set(exKey(x.name), x.name);
  for (const p of D.programs) for (const w of p.weeks) for (const d of w.days) for (const e of d.exercises) if (e.name && !isCircuit(e) && !m.has(exKey(e.name))) m.set(exKey(e.name), e.name.trim());
  return (pickNames = [...m.values()].sort((a, b) => a.localeCompare(b)));
}
function pickList(input) {
  const q = exKey(input.value), all = allExNames();
  const hits = q ? all.filter((n) => exKey(n).includes(q)).sort((a, b) => (exKey(b).startsWith(q) - exKey(a).startsWith(q)) || a.length - b.length) : all;
  const box = input.nextElementSibling, shown = hits.slice(0, 60);
  // Saved circuits come up too, like TrainHeroic's "Select Exercise or Circuit".
  const circs = D.libReady ? sortRows(libOf("circuit").filter((c) => !q || exKey(c.title).includes(q)), (c) => c.title).slice(0, 20) : [];
  const items = [...shown.map((n) => [`data-pick-name="${esc(n)}"`, n, libFor(n) ? "Library" : ""]), ...circs.map((c) => [`data-pick-circ="${c.id}"`, c.title, "Circuit"])];
  ui.pickAt = Math.min(ui.pickAt || 0, Math.max(items.length - 1, 0));
  box.innerHTML = `<div class="xl-count">${hits.length} exercise${hits.length === 1 ? "" : "s"}${circs.length ? `, ${circs.length} circuit${circs.length === 1 ? "" : "s"}` : ""} shown</div><div class="xl-items" role="listbox">${items.map(([at, n, tag], i) => `<button type="button" role="option" class="xl-item${i === ui.pickAt ? " on" : ""}" ${at} aria-selected="${i === ui.pickAt}">${esc(n)}${tag ? `<span class="xl-tag">${tag}</span>` : ""}</button>`).join("") || `<p class="small muted xl-none">No match. Press Enter to use "${esc(input.value.trim())}".</p>`}</div>
    <div class="xl-foot"><button type="button" data-pick-new="1">New Exercise</button><button type="button" data-pick-circuit="1">New Circuit</button></div>`;
  box.hidden = false; input.setAttribute("aria-expanded", "true");
}
function closePick(input) { const box = input?.nextElementSibling; if (box) box.hidden = true; input?.setAttribute("aria-expanded", "false"); ui.pickAt = 0; }
async function choosePick(input, how) {
  const p = program(ui.programId), x = p.weeks[ui.week].days[+input.dataset.d].exercises[+input.dataset.e];
  if (how?.circ) {
    const it = libItem(how.circ); if (!it) return;
    Object.assign(x, { kind: "circuit", name: it.title, cat: x.cat || "Conditioning", note: it.data?.instructions || "", score: resultTag(it.data?.results), metric: "", rows: undefined, sets: "", reps: "", target: "" });
    closePick(input); ui.focus = `x-note-${x.id}`; render(); saveProgramSoon(); return;
  }
  const name = how === "circuit" ? input.value.trim() || "Circuit" : how === "new" ? input.value.trim() : how;
  if (how === "circuit") Object.assign(x, { kind: "circuit", name, cat: x.cat || "Conditioning", metric: "", rows: undefined, sets: "", reps: "", target: "" });
  else if (name) {
    x.name = name;
    // A fresh exercise takes its second set column from the library's Parameter 2.
    const lib = libFor(name);
    if (lib && "param2" in lib && !rowsOf(x).some((r) => String(r.reps ?? "").trim() || String(r.val ?? "").trim())) x.metric = metricOf(lib.param2);
  }
  closePick(input); pickNames = null; ui.focus = how === "circuit" ? `x-note-${x.id}` : `r-${x.id}-0-reps`;
  render(); saveProgramSoon();
  if (how === "new" && name && D.progReady && !libFor(name)) {
    try { const row = await api.saveExercise({ name, demo_url: "", demo_path: null, cues: "" }); D.exercises = [...D.exercises, row].sort((a, b) => a.name.localeCompare(b.name)); toast(`${name} added to your exercise library.`); }
    catch (err) { fail(err, "Exercise library"); }
  }
}

/* ----- coach: teams and each athlete's program ----- */
// Team, own program (overrides the team's) and start date, plus copying a program just for this athlete.
function programBox(c) {
  const own = D.programs.filter((p) => p.owner_id === c.id), team = teamOf(c), plan = planFor(c);
  const opts = (sel) => `<option value="">${team?.program_id ? "None, follow the team" : "None"}</option>
    ${own.length ? `<optgroup label="Just for ${esc(c.name || "them")}">${own.map((p) => `<option value="${p.id}"${sel === p.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</optgroup>` : ""}
    <optgroup label="Programs">${libraryPrograms().map((p) => `<option value="${p.id}"${sel === p.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</optgroup>`;
  return `${D.teamsReady ? `<label class="f">Team<select class="t" id="c-team" data-change="c-team"><option value="">No team</option>${D.teams.map((t) => `<option value="${t.id}"${c.team_id === t.id ? " selected" : ""}>${esc(t.name)}</option>`).join("")}</select></label>` : ""}
    <div class="grid2"><label class="f">${team ? "Own program" : "Program"}<select class="t" id="c-prog" data-change="c-prog">${opts(c.program_id)}</select></label>
    <label class="f">Start date<input class="t" type="date" id="c-start" data-change="c-start" value="${esc(c.start_date || "")}"></label></div>
    <p class="muted small">${plan.team && !c.program_id ? `Following ${esc(plan.team.name)}${plan.p ? `: ${esc(plan.p.name)}` : ""}${plan.start ? ` from ${fmtDay(plan.start)}` : ""}. Pick an own program to override it.` : "Start on a Monday so week numbers line up with the calendar."}</p>
    ${D.teamsReady ? `<div class="row">${plan.p && plan.p.owner_id !== c.id ? `${weekPick("copy-from", plan.p, nowWeek(plan))}<button class="btn small" data-act="copy-for" data-id="${c.id}">Copy ${esc(plan.p.name)} just for ${esc(c.name || "them")}</button>` : ""}<button class="btn small ghost" data-act="new-for" data-id="${c.id}">Write a new program for ${esc(c.name || "them")}</button></div>
    ${own.length ? `<div class="list">${own.map((p) => `<button class="item" data-act="open-program" data-id="${p.id}"><div class="row spread"><strong>${esc(p.name)}</strong><span class="small muted">Edit</span></div></button>`).join("")}</div>` : ""}` : ""}`;
}
/* ----- calendars: a team's or an athlete's sessions on real dates, a month at a time, like TrainHeroic ----- */
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// The sessions a plan puts on one date: the program week the date falls in, that week's days on its weekday.
function sessionsOn(plan, d) {
  const w = weekOf(plan.start, d), wk = plan.p?.weeks[w];
  return wk ? wk.days.filter((x) => x.dow === d.getDay()).map((day) => ({ w, day })) : [];
}
// who: the athletes whose logs count. An athlete's calendar shows done or missed; a team's (one) shows how many finished.
// scope: the team or athlete id, so a picked session only opens on the calendar it was picked on.
function calBox(plan, who, scope, note, team) {
  if (!plan.p || !plan.start) return `<section class="stack"><div class="section-head"><h2>Calendar</h2></div><div class="empty">Pick a program and a start date to see the calendar.</div></section>`;
  const first = parseYmd(ui.calMonth || today().slice(0, 8) + "01"), t = today();
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const from = addDays(first, -((first.getDay() + 6) % 7)), to = addDays(last, (7 - last.getDay()) % 7);
  // Who finished what, worked out once: a team of 150 over a month would otherwise rescan every log per card.
  const doneSet = new Set(D.logs.filter((l) => l.done && l.program_id === plan.p.id).map((l) => `${l.client_id}|${l.week}|${l.day_id}`));
  let cells = "";
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const key = ymd(d);
    cells += `<div class="mc-cell${d.getMonth() !== first.getMonth() ? " out" : ""}${key === t ? " today" : ""}"><span class="mc-date num">${d.getDate()}</span>${sessionsOn(plan, d).map(({ w, day }) => calCard(plan, w, day, who, key, scope, team, doneSet)).join("")}</div>`;
  }
  return `<section class="mc"><div class="row spread"><div class="row"><button class="btn small" data-act="cal-month" data-v="-1" aria-label="Previous month">&larr;</button><button class="btn small" data-act="cal-month" data-v="1" aria-label="Next month">&rarr;</button><h2>${MONTHS[first.getMonth()]} ${first.getFullYear()}</h2></div>
    <span class="row"><span class="small muted">${esc(plan.p.name)} from ${fmtDay(plan.start)}</span><button class="btn small ghost" data-act="cal-month" data-v="0">Today</button></span></div>
    <div class="mc-scroll"><div class="mc-grid">${DAY_ORDER.map((n) => `<div class="mc-dow">${DOW_LONG[n].slice(0, 3)}</div>`).join("")}${cells}</div></div>${calPanel(plan, who, scope, note, team)}</section>`;
}
function calCard(plan, w, day, who, key, scope, team, doneSet) {
  const done = who.filter((cid) => doneSet.has(`${cid}|${w}|${day.id}`)).length, k = ui.calPick;
  const status = !team ? (done ? '<span class="mc-ok">&#10003; Done</span>' : key < today() ? '<span class="mc-miss">Missed</span>' : "")
    : who.length ? `<span class="mc-n num${done ? " some" : ""}">${done}/${who.length} done</span>` : "";
  const labels = blockLabels(day.exercises), on = k && k.scope === scope && k.w === w && k.id === day.id;
  return `<button class="mc-card${on ? " on" : ""}" data-act="cal-pick" data-scope="${scope}" data-pid="${plan.p.id}" data-w="${w}" data-id="${day.id}" data-date="${key}"><span class="mc-name">${esc(day.name || "Session")}</span>${status}
    ${day.exercises.map((e, i) => `<span class="mc-x"><span class="mc-lb">${labels[i] || ""}</span><span>${esc(e.name || "Exercise")}</span></span>`).join("")}</button>`;
}
// A picked session: what was prescribed next to what was logged (one athlete) or who has finished (a team).
function calPanel(plan, who, scope, note, team) {
  const k = ui.calPick;
  if (!k || k.scope !== scope || k.pid !== plan.p.id) return "";
  const day = plan.p.weeks[k.w]?.days.find((x) => x.id === k.id);
  if (!day) return "";
  const labels = blockLabels(day.exercises);
  const rx = day.exercises.map((e, i) => `<div class="small"><strong>${labels[i] ? labels[i] + " " : ""}${esc(e.name || "Exercise")}</strong> <span class="muted num">${esc(rxLine(e))}</span></div>`).join("") || '<p class="small muted">No exercises yet.</p>';
  let right;
  if (!team) { const l = findLog(who[0], plan.p.id, k.w, day.id); right = l ? logSummary(l) : '<div class="empty">Not logged yet.</div>'; }
  else {
    const done = who.filter((cid) => findLog(cid, plan.p.id, k.w, day.id)?.done), name = (cid) => esc(profile(cid)?.name || profile(cid)?.email || "Athlete");
    right = who.length ? `<p class="small"><strong>Done (${done.length}):</strong> ${done.map(name).join(", ") || "nobody yet"}</p>
      <p class="small muted"><strong>Not yet (${who.length - done.length}):</strong> ${who.filter((cid) => !done.includes(cid)).map(name).join(", ") || "nobody"}</p>` : '<p class="small muted">No athletes follow this team program.</p>';
  }
  return `<div class="card mc-panel"><div class="row spread"><h3>${esc(day.name || "Session")} <span class="small muted">Week ${k.w + 1}, ${fmtLong(k.date)}</span></h3>
    <span class="row"><button class="btn small" data-act="cal-edit">Edit session</button><button class="link small" data-act="cal-close">Close</button></span></div>
    ${note ? `<p class="small muted">${note}</p>` : ""}
    <div class="grid2 mc-split"><div class="stack"><div class="kicker">Prescribed</div>${day.coachNote ? `<p class="small ins">${esc(day.coachNote)}</p>` : ""}${rx}</div>
    <div class="stack"><div class="kicker">${team ? "Athletes" : "Logged"}</div>${right}</div></div></div>`;
}
const teamFollowers = (t) => clients().filter((c) => c.approved && c.team_id === t.id && !c.program_id).map((c) => c.id);
function vTeam() {
  const t = D.teams.find((x) => x.id === ui.teamId);
  if (!t) { ui.view = null; return vClients(); }
  const athletes = clients().filter((c) => c.approved);
  return `<div class="row"><button class="link" data-act="back">Back to clients</button></div>
    <section class="stack"><div class="kicker">Team</div>
    <label class="f">Name<input class="t" id="t-name" maxlength="60" data-change="t-name" value="${esc(t.name)}"></label>
    <div class="grid2"><label class="f">Program<select class="t" id="t-prog" data-change="t-prog"><option value="">None</option>${libraryPrograms().map((p) => `<option value="${p.id}"${t.program_id === p.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
    <label class="f">Start date<input class="t" type="date" id="t-start" data-change="t-start" value="${esc(t.start_date || "")}"></label></div>
    <p class="muted small">Everyone in the team trains this program from this date, unless they have their own program.</p>
    ${D.socialReady ? `<label class="row small"><input type="checkbox" data-change="t-board"${t.leaderboard !== false ? " checked" : ""}> Show the team leaderboard to its athletes</label>` : ""}
    ${"stream" in t ? `<label class="f">Website sign-ups join this team<select class="t" data-change="t-stream"><option value="">No stream</option>${SIGNUP_STREAMS.map((x) => { const other = D.teams.find((o) => o.stream === x.id && o.id !== t.id);
      return `<option value="${x.id}"${t.stream === x.id ? " selected" : ""}>${esc(x.name)}${x.join === "week1" ? " (own copy from week 1)" : ""}${other ? ` - now ${esc(other.name)}` : ""}</option>`; }).join("")}</select></label>
    <p class="muted small">${t.stream ? (streamOf(t)?.join === "week1" ? "Someone who pays for this stream joins this team and gets their own copy of its program, starting at week 1 this Monday." : "Someone who pays for this stream joins this team and trains the live week with everyone.") : "Pick a stream and people who pay for it on the sign-up page land here automatically."}</p>` : ""}</section>
    ${calBox({ p: program(t.program_id), start: t.start_date }, teamFollowers(t), t.id, "", true)}
    ${teamCopies(t)}
    ${boardBox(t, true)}
    <section class="stack"><div class="section-head"><h2>Athletes</h2><span class="muted small num">${athletes.filter((c) => c.team_id === t.id).length}</span></div>
    ${athletes.length ? `<div class="list">${athletes.map((c) => { const other = c.team_id && c.team_id !== t.id ? teamOf(c) : null;
      return `<label class="item static row spread"><span><strong>${esc(c.name || c.email)}</strong>${other ? ` <span class="small muted">in ${esc(other.name)}</span>` : ""}${c.program_id ? ' <span class="small muted">has own program</span>' : ""}</span>
        <input type="checkbox" data-change="t-member" data-id="${c.id}"${c.team_id === t.id ? " checked" : ""} aria-label="${esc(c.name || c.email)} in ${esc(t.name)}"></label>`; }).join("")}</div>` : '<div class="empty">No approved athletes yet.</div>'}</section>
    ${D.invitesReady ? inviteBox(t) : ""}
    <div class="row">${ui.confirmDelTeam ? `<span>Delete ${esc(t.name)}? Athletes stay, they just leave the team.</span><button class="btn small primary" data-act="team-del-yes">Delete</button><button class="btn small" data-act="team-del-no">Keep it</button>` : '<button class="btn small danger" data-act="team-del">Delete team</button>'}</div>`;
}

// Give every athlete on the team their own copy of its program, optionally starting part way through.
function teamCopies(t) {
  const p = program(t.program_id), n = clients().filter((c) => c.approved && c.team_id === t.id && !c.program_id).length;
  if (!p || !n) return "";
  return `<section class="stack"><div class="row">${weekPick("team-from", p, nowWeek({ p, start: t.start_date }))}<button class="btn small" data-act="team-copies">Give ${n} athlete${n === 1 ? "" : "s"} their own copy</button></div>
    <p class="muted small">Each gets ${esc(p.name)} as their own program to edit. Pick a later week to drop them in there; it becomes their week 1 from this Monday.</p></section>`;
}

// Add athletes by email, before or after they sign up. Waiting emails join this team, approved, when they make an account.
function inviteBox(t) {
  const waiting = D.invites.filter((i) => i.team_id === t.id);
  return `<section class="stack"><div class="section-head"><h2>Add by email</h2>${waiting.length ? `<span class="muted small num">${waiting.length} waiting</span>` : ""}</div>
    <textarea class="t" id="t-emails" rows="3" placeholder="Paste emails, one per line or separated by commas" aria-label="Athlete emails"></textarea>
    <div class="row"><button class="btn small primary" data-act="t-invite">Add to ${esc(t.name)}</button></div>
    <p class="muted small">Anyone with an account joins now. Everyone else joins this team, already approved, the moment they sign up with that email.</p>
    ${waiting.length ? `<div class="kicker">Waiting to sign up</div><div class="list">${waiting.map((i) => `<div class="item static row spread"><span class="small">${esc(i.email)}</span><button class="btn small ghost" data-act="t-uninvite" data-id="${esc(i.email)}">Remove</button></div>`).join("")}</div>` : ""}</section>`;
}
const parseEmails = (text) => {
  const all = String(text).toLowerCase().split(/[\s,;<>]+/).filter(Boolean);
  const ok = [...new Set(all.filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))];
  return { ok, bad: all.filter((e) => e.includes("@") && !ok.includes(e)) };
};

/* ----- daily check-in: the athlete rates sleep, soreness and energy; the coach sees who's flagging ----- */
const CHECK = [["sleep", "Sleep", "poor", "great"], ["soreness", "Soreness", "very sore", "fresh"], ["energy", "Energy", "flat", "flying"]];
const checkinOf = (cid, day) => D.checkins.find((c) => c.client_id === cid && c.day === day);
const lowCheck = (c) => CHECK.some(([k]) => c[k] && c[k] <= 2);
const checkChips = (c) => CHECK.filter(([k]) => c[k]).map(([k, label]) => `<span class="chip num${c[k] <= 2 ? " red" : ""}">${label} ${c[k]}</span>`).join("");
function checkinBox() {
  if (!D.checkinsReady) return "";
  const c = checkinOf(me.id, today()) || {};
  if (CHECK.every(([k]) => c[k]) && !ui.ckEdit) return `<section class="card checkin"><div class="row spread"><span class="row ck-chips"><strong>Checked in</strong>${checkChips(c)}</span><button class="link small" data-act="ck-edit">Change</button></div></section>`;
  return `<section class="card stack checkin"><div class="row spread"><h3>How are you today?</h3>${c.day ? '<span class="chip green">Sent to your coach</span>' : ""}</div>
    ${CHECK.map(([k, label, lo, hi]) => `<div class="ck-row"><span class="ck-label"><strong>${label}</strong><span class="small muted">1 ${lo}, 5 ${hi}</span></span>
      <div class="seg ck" role="group" aria-label="${label}">${[1, 2, 3, 4, 5].map((n) => `<button data-act="checkin" data-k="${k}" data-v="${n}" aria-pressed="${c[k] === n}">${n}</button>`).join("")}</div></div>`).join("")}
    <input class="t" id="ck-note" data-change="ck-note" maxlength="300" placeholder="Anything your coach should know? (optional)" aria-label="Note for your coach" value="${esc(c.note)}"></section>`;
}
async function saveCheckin(patch) {
  const day = today(), cur = checkinOf(me.id, day), row = { client_id: me.id, day, sleep: null, soreness: null, energy: null, note: "", ...cur, ...patch };
  D.checkins = [row, ...D.checkins.filter((c) => c !== cur)];
  try { await api.saveCheckin(row); } catch (err) { fail(err, "Your check-in"); }
}
// Coach, Clients tab: today's check-ins, anyone scoring 1 or 2 first.
function checkinsToday() {
  if (!D.checkinsReady) return "";
  const list = clients().filter((c) => c.approved).map((c) => [c, checkinOf(c.id, today())]).filter(([, k]) => k).sort(([, a], [, b]) => lowCheck(b) - lowCheck(a));
  const low = list.filter(([, k]) => lowCheck(k)).length;
  return `<section class="stack"><div class="section-head"><h2>Check-ins today</h2><span class="small muted num">${list.length ? `${list.length} in${low ? `, ${low} flagging` : ""}` : "None yet"}</span></div>
    ${list.length ? `<div class="list">${list.map(([c, k]) => `<button class="item" data-act="open-client" data-id="${c.id}"><div class="row spread"><strong>${esc(c.name || c.email)}</strong><span class="row ck-chips">${checkChips(k)}</span></div>${k.note ? `<p class="small">"${esc(k.note)}"</p>` : ""}</button>`).join("")}</div>` : ""}</section>`;
}
// Coach, athlete profile: their last two weeks of check-ins.
function checkinHistory(cid) {
  if (!D.checkinsReady) return "";
  const list = D.checkins.filter((c) => c.client_id === cid).slice(0, 14);
  return `<section class="stack"><div class="section-head"><h2>Check-ins</h2><span class="small muted">1 is worst, 5 is best</span></div>
    ${list.length ? `<div class="list">${list.map((k) => `<div class="item static"><div class="row spread"><strong class="small">${fmtDay(k.day)}</strong><span class="row ck-chips">${checkChips(k)}</span></div>${k.note ? `<p class="small">"${esc(k.note)}"</p>` : ""}</div>`).join("")}</div>` : '<p class="small muted">No check-ins yet.</p>'}</section>`;
}

/* ----- coach: clients ----- */
/* ----- monthly check-in calls: athletes book a 30-minute slot in the first days of the month ----- */
const callCfg = () => ({ ...DEFAULT_CALLS, ...(D.callCfg || {}) });
const iso = (t) => new Date(t).toISOString();
const coachFirst = () => (D.profiles.find((p) => p.role === "coach")?.name || "your coach").split(" ")[0];
const monthName = (month) => new Date(+month.slice(0, 4), +month.slice(5) - 1, 15).toLocaleString("en-AU", { month: "long" });
// Times show on the viewer's own clock.
const fmtClock = (at) => new Date(at).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, "").toLowerCase();
const fmtCall = (at) => `${fmtLong(new Date(at))}, ${fmtClock(at)}`;
const myTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const city = (tz) => tz.split("/").pop().replace(/_/g, " ");
const tzNote = (cfg) => (myTz === cfg.tz ? `Times are ${city(cfg.tz)} time.` : `Times are shown in your time zone (${city(myTz)}).`);

// Athlete, Training tab: book this month's call, or see the booked one with calendar buttons.
function callCard() {
  if (!D.callsReady || isCoach()) return "";
  const cfg = callCfg();
  if (!cfg.on) return "";
  const month = callMonth(cfg), mine = D.calls.find((c) => c.client_id === me.id && c.month === month), mname = monthName(month);
  if (!mine) return `<section class="card stack callcard"><h3>Book your ${mname} check-in call</h3>
    <p class="small muted">30 minutes with ${esc(coachFirst())} in the first week of ${mname}. Book your time any time before then.</p>
    <div class="row"><button class="btn primary" data-act="calls">See open times</button></div></section>`;
  const late = new Date(mine.starts_at) - Date.now() < 12 * 36e5;
  return `<section class="card stack callcard"><div class="row spread"><h3>Check-in call booked</h3><span class="chip green">${mname}</span></div>
    <p><strong>${fmtCall(mine.starts_at)}</strong> <span class="small muted">30 minutes</span></p>
    <div class="row"><a class="btn small" target="_blank" rel="noopener" href="${esc(googleLink(mine.starts_at, `Tribe check-in call with ${coachFirst()}`, "Booked in Tribe Coach."))}">Add to Google Calendar</a>
    <button class="btn small ghost" data-act="call-ics" data-id="${mine.id}">Apple or Outlook calendar</button>${late ? "" : `<button class="btn small ghost" data-act="calls">Change time</button><button class="btn small ghost" data-act="call-cancel" data-id="${mine.id}">Cancel call</button>`}</div>
    <p class="small muted">${late ? "It's less than 12 hours away, so it can't be moved here. Message your coach if you need to." : "An invite was emailed to you too."}</p></section>`;
}
// Coach, Clients tab: who has booked this month.
function callsToday() {
  if (!D.callsReady) return "";
  const cfg = callCfg(), month = callMonth(cfg), booked = D.calls.filter((c) => c.month === month && c.client_id).sort((a, b) => iso(a.starts_at).localeCompare(iso(b.starts_at)));
  const n = clients().filter((c) => c.approved).length;
  return `<section class="stack"><div class="section-head"><h2>${monthName(month)} check-in calls</h2><button class="btn small" data-act="calls">Hours and times</button></div>
    ${!cfg.on ? '<p class="small muted">Booking is switched off.</p>' : booked.length ? `<div class="list">${booked.map((c) => `<div class="item static row spread"><strong>${esc(profile(c.client_id)?.name || profile(c.client_id)?.email || "Athlete")}</strong><span class="small num">${fmtCall(c.starts_at)}</span></div>`).join("")}</div>` : ""}
    <p class="small muted">${booked.length} of ${n} athlete${n === 1 ? "" : "s"} booked.</p></section>`;
}
async function openCalls(month) {
  month ||= callMonth(callCfg());
  go(() => { ui.view = "calls"; ui.callMonth = month; ui.taken = null; }); scrollTo(0, 0);
  try { ui.taken = new Set((isCoach() ? D.calls.filter((c) => c.month === month).map((c) => c.starts_at) : await api.takenCalls(month)).map(iso)); }
  catch (e) { ui.taken = new Set(); toast(`Couldn't load the booked times: ${e.message || e}`); }
  if (ui.view === "calls") render();
}
function vCalls() {
  const cfg = callCfg(), month = ui.callMonth || callMonth(cfg), now = Date.now();
  const mine = !isCoach() && D.calls.find((c) => c.client_id === me.id && c.month === month);
  const days = new Map();
  for (const s of slotsFor(month, cfg)) { const k = ymd(new Date(s.at)); if (!days.has(k)) days.set(k, []); days.get(k).push(s); }
  let out = `<div class="row"><button class="link" data-act="back">Back</button></div>
    <section class="hero"><div class="kicker">Check-in call</div><h1>${monthName(month)}</h1>
    <p class="muted small">${isCoach() ? "Tap an open time to block it, or a blocked one to open it again. Tap a booked call to cancel it." : `30 minutes with ${esc(coachFirst())}. ${mine ? `You're booked for ${fmtCall(mine.starts_at)}; tap another time to move it, or tap yours to cancel.` : "Tap a time to book it. Faded times are taken."}`} ${tzNote(cfg)}</p></section>`;
  if (isCoach()) out += callSettings(cfg, month);
  if (!ui.taken) return out + '<div class="empty">Loading times</div>';
  if (!cfg.on && !isCoach()) return out + '<div class="empty">Booking is closed for now.</div>';
  if (!days.size) return out + '<div class="empty">No times open. Pick at least one day and a from and to time.</div>';
  for (const [day, list] of days) {
    const open = list.filter((s) => new Date(s.at) > now && !ui.taken.has(s.at)).length;
    if (!isCoach() && new Date(list[list.length - 1].at) <= now) continue; // athletes don't need days already gone
    out += `<section class="stack"><div class="section-head"><h2>${fmtLong(parseYmd(day))}</h2><span class="small muted num">${open} open</span></div><div class="slots">${list.map((s) => {
      const past = new Date(s.at) <= now, t = fmtClock(s.at);
      if (isCoach()) {
        const r = D.calls.find((c) => iso(c.starts_at) === s.at);
        if (r?.client_id) return `<button class="slot booked" data-act="call-cancel" data-id="${r.id}">${t}<span class="who">${esc(profile(r.client_id)?.name || "Athlete")}</span></button>`;
        if (r) return `<button class="slot taken" data-act="call-unblock" data-id="${r.id}" aria-label="${t}, blocked. Open it again">${t}<span class="who">Blocked</span></button>`;
        return `<button class="slot${past ? " taken" : ""}" data-act="call-block" data-at="${s.at}"${past ? " disabled" : ""}>${t}</button>`;
      }
      if (mine && iso(mine.starts_at) === s.at) return `<button class="slot mine" data-act="call-cancel" data-id="${mine.id}" aria-label="${t}, your call. Cancel it">${t}<span class="who">Yours</span></button>`;
      const off = past || ui.taken.has(s.at);
      return `<button class="slot${off ? " taken" : ""}" data-act="call-book" data-at="${s.at}"${off ? ` disabled aria-label="${t}, taken"` : ""}>${t}</button>`;
    }).join("")}</div></section>`;
  }
  return out;
}
function callSettings(cfg, month) {
  const cur = callMonth(cfg);
  return `<section class="card stack"><div class="row spread"><h3>Your hours</h3><div class="seg" role="group" aria-label="Month">${[[cur, "This month"], [nextMonth(cur), "Next month"]].map(([m, l]) =>
      `<button data-act="call-month" data-v="${m}" aria-pressed="${month === m}">${l}</button>`).join("")}</div></div>
    <label class="row small"><input type="checkbox" id="cc-on" data-change="cc"${cfg.on ? " checked" : ""}> Athletes can book check-in calls</label>
    <div class="row">${DAY_ORDER.map((n) => `<label class="chip cc-day"><input type="checkbox" data-change="cc" data-day="${n}"${cfg.days.includes(n) ? " checked" : ""}> ${DOW_LONG[n].slice(0, 3)}</label>`).join("")}</div>
    <div class="grid3"><label class="f">From<input class="t" type="time" step="1800" id="cc-start" data-change="cc" value="${esc(cfg.start)}"></label>
    <label class="f">To<input class="t" type="time" step="1800" id="cc-end" data-change="cc" value="${esc(cfg.end)}"></label>
    <label class="f">First days of the month<input class="t num" type="number" min="1" max="14" id="cc-window" data-change="cc" value="${esc(cfg.window)}"></label></div>
    <p class="small muted">Times are ${esc(city(cfg.tz))} time. Changes apply straight away; calls already booked stay booked.</p></section>`;
}
function vClients() {
  const pending = clients().filter((c) => !c.approved);
  let out = `<section class="hero"><div class="kicker">Roster</div><h1>Clients</h1>
    <p class="muted small">To add a client, send them this app's link. They create an account with their email and a password, then appear below for you to approve.</p></section>`;
  if (pending.length) out += `<section class="stack"><div class="section-head"><h2>Waiting for approval</h2></div><div class="list">${pending.map((c) =>
    `<div class="item static"><div class="row spread"><div><strong>${esc(c.name || "No name")}</strong><p class="small muted">${esc(c.email)}</p></div><button class="btn small primary" data-act="approve" data-id="${c.id}">Approve</button></div></div>`).join("")}</div></section>`;
  out += checkinsToday() + callsToday();
  if (D.teamsReady) out += `<section class="stack"><div class="section-head"><h2>Teams</h2><button class="btn small" data-act="team-new">New team</button></div>
    ${D.teams.length ? `<div class="list">${D.teams.map((t) => { const n = clients().filter((c) => c.team_id === t.id).length, p = program(t.program_id);
      return `<button class="item" data-act="open-team" data-id="${t.id}"><div class="row spread"><h3>${esc(t.name)}</h3><span class="chip num">${n} athlete${n === 1 ? "" : "s"}</span></div><p class="small muted">${p ? esc(p.name) : "No program"}${t.start_date ? `, from ${fmtDay(t.start_date)}` : ""}</p></button>`; }).join("")}</div>`
      : '<p class="small muted">Put athletes on the same program in a team and assign the program once.</p>'}</section>
    <div class="section-head"><h2>Athletes</h2></div>`;
  const approved = clients().filter((c) => c.approved), g = ui.athGroup || "all", sel = ui.athSel || (ui.athSel = new Set());
  const shown = approved.filter((c) => g === "all" || (g === "none" ? !teamOf(c) : c.team_id === g));
  out += `<div class="ath-tools"><label class="f">Group<select class="t" id="ath-group" data-change="ath-group"><option value="all">All athletes (${approved.length})</option>
      ${D.teamsReady ? `${D.teams.map((t) => `<option value="${t.id}"${g === t.id ? " selected" : ""}>${esc(t.name)} (${approved.filter((c) => c.team_id === t.id).length})</option>`).join("")}<option value="none"${g === "none" ? " selected" : ""}>No team (${approved.filter((c) => !teamOf(c)).length})</option>` : ""}</select></label>
    <label class="f grow">Search<input class="t" type="search" id="ath-q" data-input="ath-q" placeholder="Name or email" value="${esc(ui.athQ || "")}"></label>
    ${D.teamsReady && sel.size ? `<div class="row bulk"><span class="small num">${sel.size} selected</span><select class="t mini" id="bulk-team" data-change="bulk-team" aria-label="Add selected to a team"><option value="">Add to team...</option>${D.teams.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}</select><button class="btn small ghost" data-act="bulk-unteam">Remove from teams</button></div>` : ""}</div>`;
  out += `<div class="ath" role="table" aria-label="Athletes"><div class="ath-row ath-head" role="row"><span role="columnheader">${D.teamsReady ? `<input type="checkbox" data-change="ath-all" aria-label="Select all shown"${shown.length && shown.every((c) => sel.has(c.id)) ? " checked" : ""}>` : ""}</span><span role="columnheader">Athlete</span><span role="columnheader">Actions</span><span role="columnheader">Program</span><span role="columnheader">Team</span><span role="columnheader">Last session</span></div>`;
  for (const c of shown) {
    const { p, start } = planFor(c), team = teamOf(c), w = weekOf(start, new Date()), wk = p && w >= 0 && p.weeks[w];
    const logged = wk ? wk.days.filter((d) => findLog(c.id, p.id, w, d.id)?.done).length : 0;
    const vids = D.videos.filter((v) => v.client_id === c.id && v.status === "waiting").length, msgs = unread(c.id);
    const status = !p ? "No program" : !start ? `${esc(p.name)}, no start date` : w < 0 ? `${esc(p.name)}, starts ${fmtDay(start)}` : w >= p.weeks.length ? `${esc(p.name)}, finished` : `${esc(p.name)}, week ${w + 1} of ${p.weeks.length}${wk ? `, ${logged}/${wk.days.length} done` : ""}`;
    const last = D.logs.filter((l) => l.client_id === c.id && l.done).map((l) => l.date).sort().pop(), ago = last ? daysBetween(parseYmd(last), new Date()) : null;
    const name = c.name || c.email, initials = name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join("");
    out += `<div class="ath-row" role="row" data-q="${esc((name + " " + c.email).toLowerCase())}"><span role="cell">${D.teamsReady ? `<input type="checkbox" data-change="ath-sel" data-id="${c.id}" aria-label="Select ${esc(name)}"${sel.has(c.id) ? " checked" : ""}>` : ""}</span>
      <button class="ath-name" role="cell" data-act="open-client" data-id="${c.id}"><span class="av" aria-hidden="true">${esc(initials)}</span><span><strong>${esc(name)}</strong><span class="small muted">${esc(c.email)}</span></span></button>
      <span class="ath-act" role="cell"><button class="ico" data-act="ath-go" data-id="${c.id}" data-v="profile" title="Program" aria-label="${esc(name)} program">${ICON.cal}</button><button class="ico" data-act="ath-go" data-id="${c.id}" data-v="chat" title="Chat" aria-label="Chat with ${esc(name)}">${ICON.chat}${msgs ? `<span class="badge num">${msgs}</span>` : ""}</button><button class="ico" data-act="ath-go" data-id="${c.id}" data-v="library" title="Videos" aria-label="${esc(name)} videos">${ICON.vid}${vids ? `<span class="badge num">${vids}</span>` : ""}</button></span>
      <span class="small" role="cell">${status}${subChip(c)}</span><span class="small muted" role="cell">${team ? esc(team.name) : "No team"}</span><span class="small muted num" role="cell">${ago == null ? "Never" : ago <= 0 ? "Today" : ago === 1 ? "Yesterday" : `${ago} days ago`}</span></div>`;
  }
  if (!shown.length) out += `<div class="empty">${approved.length ? "No athletes in this group." : "No clients yet."}</div>`;
  return out + "</div>";
}
// Line icons for the athlete table, drawn in the text colour.
const svg = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  cal: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  chat: svg('<path d="M4 5h16v11H9l-5 4z"/>'),
  vid: svg('<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/>'),
};
const TAB_ICON = {
  queue: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9.5v5l4.5-2.5z"/>'),
  programs: svg('<rect x="3" y="4" width="7" height="7" rx="1.5"/><rect x="14" y="4" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
  clients: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.8c1.8.7 3 2.4 3.5 5.2"/>'),
  today: svg('<path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11"/>'),
  videos: svg('<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/>'),
  chat: svg('<path d="M4 5h16v11H9l-5 4z"/>'),
  history: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
};
// An athlete's calendar. On the team's program, editing a session changes it for the whole team.
function calOf(c) {
  const plan = planFor(c);
  return calBox(plan, [c.id], c.id, plan.team && !c.program_id ? `This is ${esc(plan.team.name)}'s program: editing a session changes it for everyone in the team.` : "");
}
function vClientDetail() {
  const c = profile(ui.clientId);
  if (!c) { ui.view = null; return vClients(); }
  const tab = ui.clientTab || "profile", n = unread(c.id);
  let out = `<div class="row"><button class="link" data-act="back">Back to clients</button></div>
    <section class="stack"><div class="kicker">Client</div><h1>${esc(c.name || c.email)}</h1><p class="small muted">${esc(c.email)}</p>
    <div class="seg" role="group" aria-label="Section">${[["profile", "Profile"], ["chat", `Chat${n ? ` (${n})` : ""}`], ["library", "Library"]].map(([k, l]) =>
      `<button data-act="client-tab" data-v="${k}" aria-pressed="${tab === k}">${l}</button>`).join("")}</div></section>`;
  if (tab === "chat") return out + chatBox(c.id, c.name || "them");
  if (tab === "library") return out + vLibrary(c);
  out += `<section class="stack">
    <label class="f">Goal<input class="t" id="c-goal" data-input="c-goal" value="${esc(c.goal)}"></label>
    ${programBox(c)}</section>${calOf(c)}${checkinHistory(c.id)}${prBoard(c.id)}${progressBox(c.id)}`;
  const logs = D.logs.filter((l) => l.client_id === c.id);
  out += `<section class="stack"><div class="section-head"><h2>Logged sessions</h2><span class="muted small num">${logs.length}</span></div>${logs.length ? logs.map(logSummary).join("") : '<div class="empty">Nothing logged yet.</div>'}</section>`;
  out += `<div class="row">${ui.confirmRevoke === c.id
    ? `<span>Remove ${esc(c.name || c.email)}'s access? Their history stays and you can approve them again later.</span><button class="btn small primary" data-act="revoke-yes">Remove access</button><button class="btn small" data-act="revoke-no">Cancel</button>`
    : '<button class="btn small danger" data-act="revoke">Remove access</button>'}</div>`;
  return out;
}

/* ----- coach: athlete video library ----- */
const movement = (s) => s.trim().replace(/\s+/g, " ").toLowerCase().replace(/\b\w/g, (x) => x.toUpperCase());
function vLibrary(c) {
  const vids = D.videos.filter((v) => v.client_id === c.id && v.storage_path).sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at));
  const by = ui.libGroup || "movement", groups = {};
  vids.forEach((v) => (groups[by === "theme" ? v.theme || "No theme yet" : movement(v.exercise)] ||= []).push(v));
  const themes = [...new Set(D.videos.map((v) => v.theme).filter(Boolean))].sort();
  const names = Object.keys(groups).sort((a, b) => (a === "No theme yet") - (b === "No theme yet") || a.localeCompare(b));
  let out = `<section class="stack"><div class="row spread"><div class="seg" role="group" aria-label="Group by">${[["movement", "By movement"], ["theme", "By theme"]].map(([k, l]) =>
    `<button data-act="lib-group" data-v="${k}" aria-pressed="${by === k}">${l}</button>`).join("")}</div></div>
    <p class="small muted">Open any video to slow it down, draw on it or compare it with another rep. A breakdown you record from here goes to ${c.name ? esc(c.name) + "'s" : "their"} chat. Give a video a theme to save it: saved videos are never cleared by the 30-day clean-up.</p>
    <datalist id="themes">${themes.map((t) => `<option value="${esc(t)}">`).join("")}</datalist>`;
  if (!vids.length) return out + '<div class="empty">No videos yet.</div></section>';
  for (const g of names) {
    out += `<div class="stack"><div class="section-head"><h3>${esc(g)}</h3><span class="small muted num">${groups[g].length}</span></div><div class="list">${groups[g].map((v) =>
      `<div class="item static stack"><div class="row spread"><strong>${esc(v.exercise)}</strong><span class="row">${v.keep ? '<span class="chip green">Saved</span>' : ""}${v.status === "waiting" ? '<span class="chip">Waiting</span>' : verdictChip(v.verdict)}</span></div>
        <p class="small muted">${fmtTime(v.uploaded_at)}${v.note ? ` · "${esc(v.note)}"` : ""}</p>
        <div class="row"><input class="t lib-theme" list="themes" maxlength="40" placeholder="Add a theme" aria-label="Theme" data-change="lib-theme" data-id="${v.id}" value="${esc(v.theme || "")}">
        <button class="btn small" data-act="lib-open" data-id="${v.id}">Open</button>
        <button class="btn small ghost" data-act="lib-keep" data-id="${v.id}">${v.keep ? "Unsave" : "Save"}</button>
        ${D.chatReady ? `<button class="btn small ghost" data-act="discuss" data-id="${v.id}">Discuss</button>` : ""}</div></div>`).join("")}</div></div>`;
  }
  return out + "</section>";
}

/* ----- chat (both sides) ----- */
function vClientChat() {
  return `<section class="hero"><div class="kicker">Coach</div><h1>Chat</h1><p class="muted small">Questions about your feedback, your program or anything else.</p></section>` + chatBox(me.id, "your coach");
}
const openThread = () => (isCoach() ? (ui.view === "client" && ui.clientTab === "chat" ? ui.clientId : null) : (ui.tab === "chat" && !ui.view ? me.id : null));
function chatBox(cid, who) {
  if (!D.chatReady) return '<div class="empty">Chat isn\'t switched on yet. Run the 0004 database update (see the README).</div>';
  const ref = ui.chatRef && D.videos.find((v) => v.id === ui.chatRef && v.client_id === cid);
  const lref = ui.chatLog && D.logs.find((l) => l.id === ui.chatLog && l.client_id === cid);
  return `<section class="stack">${pushNotice(who)}<div class="chat" id="chat-list">${chatList(cid, who)}</div>
    <form id="chat-form" class="chat-compose stack" data-cid="${cid}">
      ${ref ? `<div class="row"><span class="chip">About ${esc(ref.exercise)}, ${fmtDay(new Date(ref.uploaded_at))}</span><button class="link small" type="button" data-act="unref">Remove</button></div>` : ""}
      ${lref ? `<div class="row"><span class="chip">About ${esc(logTitle(lref))}</span><button class="link small" type="button" data-act="unref">Remove</button></div>` : ""}
      <div class="row chat-row"><textarea class="t" id="chat-body" data-input="chat" rows="2" maxlength="4000" placeholder="Message ${esc(who)}">${esc(ui.chatDraft || "")}</textarea>
      <button class="btn primary" type="submit">Send</button></div></form></section>`;
}
function pushNotice(who) {
  const st = ui.push;
  if (st === "off") return `<div class="card row spread notice"><span class="small">Get a phone alert when ${esc(who)} messages you.</span><button class="btn small primary" data-act="push-on">Turn on notifications</button></div>`;
  if (st === "install") return `<div class="card notice"><p class="small">To get a phone alert when ${esc(who)} messages you, add this app to your Home Screen: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>, then open Tribe from there and turn notifications on.</p></div>`;
  if (st === "blocked") return '<div class="card notice"><p class="small">Notifications are blocked for this app. Allow them in your phone\'s settings to get an alert for new messages.</p></div>';
  return "";
}
// Opens what a notification or email points at: "#chat" or "#videos" for an athlete, "#chat-<athlete id>" for the coach.
function openLink(hash) {
  if (bd || !me) return;
  if (hash === "#videos" && !isCoach()) { // "your feedback is ready": show it, with the review just sent
    go(() => { ui.tab = "videos"; ui.view = null; }); scrollTo(0, 0);
    api.loadAll().then((d) => { D = d; if (ui.tab === "videos" && !ui.view) render(); }).catch(() => {});
    return;
  }
  const m = /^#chat(?:-(.+))?$/.exec(hash || "");
  if (!m) return;
  if (isCoach() && m[1] && profile(m[1])) go(() => { ui.tab = "clients"; ui.view = "client"; ui.clientId = m[1]; ui.clientTab = "chat"; });
  else if (!isCoach()) go(() => { ui.tab = "chat"; ui.view = null; });
  scrollTo(0, 0);
}
// Live updates pause while the phone is locked or the app is in the background; catch up on return.
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible" || !me || !D.chatReady) return;
  try { (await api.loadMessages()).forEach((m) => { const i = D.messages.findIndex((x) => x.id === m.id); if (i < 0) D.messages.push(m); else D.messages[i] = m; }); }
  catch { return; }
  if (!repaintChat()) { renderTabs(); if (isCoach() && ui.tab === "clients" && !ui.view && !bd) render(); }
});
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.type === "open") openLink(new URL(e.data.url).hash); });
function chatList(cid, who) {
  const msgs = D.messages.filter((m) => m.client_id === cid);
  if (!msgs.length) return `<p class="small muted">No messages yet. Say hi to ${esc(who)}.</p>`;
  return msgs.map((m) => {
    const v = m.video_id && D.videos.find((x) => x.id === m.video_id), lg = m.log_id && D.logs.find((x) => x.id === m.log_id);
    return `<div class="msg${m.sender_id === me.id ? " mine" : ""}">${v ? `<span class="small muted">About ${esc(v.exercise)}, ${fmtDay(new Date(v.uploaded_at))}</span>` : ""}${lg ? `<span class="small muted">About ${esc(logTitle(lg))}</span>` : ""}
      ${m.clip_path ? `<div class="vid wide" data-video="${esc(m.clip_path)}">Loading video</div>` : ""}${m.body ? `<p>${esc(m.body)}</p>` : ""}<span class="tiny muted">${fmtTime(m.created_at)}</span></div>`;
  }).join("");
}
// After the chat is on screen: scroll to the newest message and mark the other side's messages read.
function afterChatPaint() {
  const cid = openThread(), list = document.getElementById("chat-list");
  if (!cid || !list) return;
  list.scrollTop = list.scrollHeight;
  if (unread(cid)) {
    const now = new Date().toISOString();
    D.messages.forEach((m) => { if (m.client_id === cid && m.sender_id !== me.id && !m.read_at) m.read_at = now; });
    renderTabs();
    api.markRead(cid).catch((e) => console.warn("mark read", e));
  }
}
function repaintChat() {
  const cid = openThread(), list = document.getElementById("chat-list");
  if (!cid || !list) return false;
  list.innerHTML = chatList(cid, isCoach() ? profile(cid)?.name || "them" : "your coach");
  hydrateVideos(); afterChatPaint();
  return true;
}
function addMessage(m) {
  if (D.messages.some((x) => x.id === m.id)) return false;
  D.messages.push(m);
  return true;
}
function onIncoming(m) {
  if (!addMessage(m)) return;
  if (repaintChat()) return;
  renderTabs();
  if (isCoach() && ui.tab === "clients" && !ui.view && !bd) render(); // refresh the unread chips
}
async function sendChat(form) {
  const cid = form.dataset.cid, box = document.getElementById("chat-body"), body = box.value.trim();
  if (!body) return;
  const btn = form.querySelector("button[type=submit]");
  btn.disabled = true;
  try {
    const row = await api.sendMessage({ client_id: cid, body, video_id: ui.chatRef || null, log_id: D.socialReady ? ui.chatLog : null });
    addMessage(row);
    ui.chatDraft = ""; ui.chatRef = null; ui.chatLog = null; render();
    document.getElementById("chat-body")?.focus();
  } catch (e) { fail(e, "Your message"); btn.disabled = false; }
}
function logSummary(l) {
  const p = program(l.program_id), day = p?.weeks[l.week]?.days.find((d) => d.id === l.day_id);
  const prs = l.done ? newPRs(l, clientLogs(l.client_id).filter((x) => x.date < l.date || (x.date === l.date && x.id < l.id)), nameOf, trackName) : [];
  const lines = (l.entries || []).map((en) => {
    const e = { name: day?.exercises.find((x) => x.id === en.exId)?.name || en.name }; if (!e.name) return "";
    const ex = day?.exercises.find((x) => x.id === en.exId), unit = ex && VAL_METRICS.includes(ex.metric) ? " " + ex.metric.toLowerCase() : "";
    const sets = en.sets.filter((s) => s.done || s.kg || s.reps || s.val); if (!sets.length && !en.result) return "";
    const pr = prs.find((x) => exKey(x.name) === exKey(e.name));
    return `<div class="small"><strong>${esc(e.name)}</strong>${pr || en.pr ? ` <span class="chip solid" title="${en.pr ? "Best score yet" : pr.kind === "heaviest" ? "Heaviest yet" : "Best estimated 1RM yet"}">PR</span>` : ""} <span class="muted num">${sets.map((s) => esc(s.reps || "-") + (s.kg ? ` x ${esc(s.kg)}kg` : "") + (s.val ? ` x ${esc(s.val)}${esc(unit)}` : "") + (s.rpe ? ` @${esc(s.rpe)}` : "")).join(", ")}</span>${en.result ? ` <span class="num">Score ${esc(en.result)}</span>` : ""}</div>`;
  }).join("");
  const talk = D.socialReady && D.chatReady ? D.messages.filter((m) => m.log_id === l.id) : [];
  const who = (m) => (m.sender_id === me.id ? "You" : isCoach() ? esc(profile(m.sender_id)?.name || "Athlete") : "Coach");
  return `<div class="card"><div class="row spread"><strong>${esc(day ? day.name : "Session")}</strong><span class="muted small">W${l.week + 1}, ${fmtDay(l.date)}${l.done ? "" : ", in progress"}</span></div>${lines}${l.note ? `<p class="small">"${esc(l.note)}"</p>` : ""}
    ${talk.map((m) => `<p class="small comment"><strong>${who(m)}:</strong> ${esc(m.body)}</p>`).join("")}
    ${D.socialReady && D.chatReady && l.done ? `<div class="row"><button class="link small" data-act="log-comment" data-id="${l.id}" data-cid="${l.client_id}">${isCoach() ? "Comment" : "Comment to your coach"}</button></div>` : ""}</div>`;
}

/* ----- progress: estimated 1RM over time and PRs, for the athlete and on their profile ----- */
// Exercise name for a logged entry, from the entry itself or the program it was logged against.
const nameOf = (l, exId) => program(l.program_id)?.weeks[l.week]?.days.find((d) => d.id === l.day_id)?.exercises.find((x) => x.id === exId)?.name;
const clientLogs = (cid) => D.logs.filter((l) => l.client_id === cid);
const kgs = (n) => `${+n.toFixed(1)} kg`;
function progressBox(cid) {
  const sets = liftSets(clientLogs(cid), nameOf, trackName), ser = series(sets), recs = records(sets);
  if (!ser.size) return `<section class="stack"><div class="section-head"><h2>Progress</h2></div><div class="empty">Log sets with reps and kg and each lift's progress shows here.</div></section>`;
  const keys = [...ser.keys()].sort((a, b) => ser.get(b).points.length - ser.get(a).points.length || a.localeCompare(b));
  const pick = ui.progEx?.[cid] && ser.has(ui.progEx[cid]) ? ui.progEx[cid] : keys[0], s = ser.get(pick);
  const rows = keys.map((k) => {
    const r = recs.get(k), m = D.progReady && maxFor(cid, r.name), better = D.progReady && r.best && (!m || r.best.e1rm > +m.kg);
    return `<tr><th scope="row">${esc(r.name)}</th><td class="num">${kgs(r.heaviest.kg)} x ${r.heaviest.reps}<span class="muted small"> ${fmtDay(r.heaviest.date)}</span></td>
      <td class="num">${r.best ? kgs(r.best.e1rm) : "-"}${m ? `<span class="muted small"> 1RM ${+m.kg}</span>` : ""}${better ? ` <button class="link small" data-act="use-e1rm" data-cid="${cid}" data-ex="${esc(r.name)}" data-kg="${Math.round(r.best.e1rm * 2) / 2}">Use as 1RM</button>` : ""}</td></tr>`;
  }).join("");
  return `<section class="stack"><div class="section-head"><h2>Progress</h2><span class="muted small">Estimated 1RM from the best set each session</span></div>
    <label class="f">Lift<select class="t" id="prog-ex-${cid}" data-change="prog-ex" data-cid="${cid}">${keys.map((k) => `<option value="${esc(k)}"${k === pick ? " selected" : ""}>${esc(ser.get(k).name)} (${ser.get(k).points.length})</option>`).join("")}</select></label>
    ${chart(s)}
    <div class="tbl"><table class="recs"><caption class="kicker">Personal records</caption><thead><tr><th scope="col">Lift</th><th scope="col">Heaviest</th><th scope="col">Best est. 1RM</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}
// One lift, one line: estimated 1RM by session date. Tap or hover a point for the set behind it.
function chart(s) {
  const W = innerWidth < 600 ? 360 : 600, H = W < 600 ? 210 : 220, L = 40, R = 48, T = 14, B = 28, pts = s.points;
  const vals = pts.map((p) => p.e1rm), lo0 = Math.min(...vals), hi0 = Math.max(...vals), pad = Math.max(2.5, (hi0 - lo0) * 0.15);
  const step = [2.5, 5, 10, 20, 25, 50].find((x) => (hi0 - lo0 + 2 * pad) / x <= 4) || 100;
  const lo = Math.floor((lo0 - pad) / step) * step, hi = Math.ceil((hi0 + pad) / step) * step;
  const t0 = parseYmd(pts[0].date).getTime(), t1 = parseYmd(pts[pts.length - 1].date).getTime();
  const x = (p) => (pts.length === 1 ? (L + W - R) / 2 : L + ((parseYmd(p.date).getTime() - t0) / (t1 - t0 || 1)) * (W - L - R));
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const grid = []; for (let v = lo; v <= hi + 1e-9; v += step) grid.push(v);
  const last = pts[pts.length - 1];
  return `<figure class="chart" data-chart><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(s.name)} estimated 1RM: ${pts.map((p) => `${fmtDay(p.date)} ${kgs(p.e1rm)}`).join(", ")}">
    ${grid.map((v) => `<line class="gl" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${+v.toFixed(1)}</text>`).join("")}
    <text class="ax" x="${L}" y="${H - 8}">${fmtDay(pts[0].date)}</text>${pts.length > 1 ? `<text class="ax" x="${W - R}" y="${H - 8}" text-anchor="end">${fmtDay(last.date)}</text>` : ""}
    ${pts.length > 1 ? `<polyline class="ln" points="${pts.map((p) => `${x(p)},${y(p.e1rm)}`).join(" ")}"/>` : ""}
    ${pts.map((p) => `<circle class="pt" cx="${x(p)}" cy="${y(p.e1rm)}" r="4.5"/><circle class="hit" cx="${x(p)}" cy="${y(p.e1rm)}" r="16" data-tip="${esc(`${fmtDay(p.date)}: ${kgs(p.kg)} x ${p.reps}, est. 1RM ${kgs(p.e1rm)}`)}"/>`).join("")}
    <text class="lbl" x="${x(last) + 9}" y="${y(last.e1rm) + 4}">${+last.e1rm.toFixed(1)}</text></svg>
    <div class="tip" role="status" hidden></div></figure>`;
}
document.addEventListener("pointerover", (ev) => {
  const h = ev.target.closest?.(".hit"); const fig = ev.target.closest?.("[data-chart]"); if (!fig) return;
  const tip = fig.querySelector(".tip");
  if (!h) { tip.hidden = true; return; }
  const box = fig.getBoundingClientRect(), r = h.getBoundingClientRect();
  tip.textContent = h.dataset.tip; tip.hidden = false;
  const half = tip.offsetWidth / 2 + 4;
  tip.style.left = Math.min(Math.max(r.left + r.width / 2 - box.left, half), box.width - half) + "px"; tip.style.top = r.top - box.top - 6 + "px";
});

/* ----- team leaderboard: best set per lift, ranked by estimated 1RM ----- */
// Filled in after render, since it comes from the database rather than what's already loaded.
function boardBox(team, coachView) {
  if (!D.socialReady || !team) return "";
  if (!coachView && team.leaderboard === false) return "";
  const mode = ui.boardMode?.[team.id] || "lifts";
  return `<section class="stack"><div class="section-head"><h2>${esc(team.name)} leaderboard</h2>
    <div class="seg" role="group" aria-label="Leaderboard">${[["lifts", "Lifts"], ["workouts", "Workouts"]].map(([k, l]) => `<button data-act="board-mode" data-tid="${team.id}" data-v="${k}" aria-pressed="${k === mode}">${l}</button>`).join("")}</div></div>
    ${mode === "lifts" ? `<span class="muted small">Best set per lift, ranked by estimated 1RM</span><div data-board="${team.id}">${boardBody(team.id)}</div>`
      : `<span class="muted small">Scored blocks, ranked per workout and day. Fastest time first; most rounds, reps, calories, metres, watts or weight first.</span><div data-scores="${team.id}">${scoresBody(team.id)}</div>`}</section>`;
}
// Workout scores: pick a workout and day, see the team ranked on it.
function scoresBody(tid) {
  const rows = ui.scores?.[tid];
  if (rows === undefined) return '<p class="small muted">Loading leaderboard</p>';
  if (rows === "missing") return `<div class="empty">${isCoach() ? "Workout leaderboards need one database update: paste run-0020-score-board.sql into Supabase's SQL editor and press Run." : "Workout leaderboards are coming soon."}</div>`;
  const groups = rankScores(rows);
  if (!groups.length) return '<div class="empty">No scores logged in this team yet. Athletes add a score under a scored block when they log a session.</div>';
  const g = groups.find((x) => x.key === ui.scoreEx?.[tid]) || groups[0];
  const what = { time: "Time", rounds: "Rounds + reps", reps: "Reps", cal: "Calories", m: "Metres", watts: "Watts", kg: "Weight (kg)", score: "Score" }[g.kind];
  return `<label class="f">Workout<select class="t" data-change="score-ex" data-tid="${tid}">${groups.map((x) => `<option value="${esc(x.key)}"${x === g ? " selected" : ""}>${esc(x.workout)}, ${fmtDay(x.day)} (${x.rows.length})</option>`).join("")}</select></label>
    <div class="tbl"><table class="recs board"><thead><tr><th scope="col">#</th><th scope="col">Athlete</th><th scope="col">${what}</th></tr></thead><tbody>
    ${g.rows.map((r) => `<tr${r.client_id === me.id ? ' class="me"' : ""}><td class="num">${r.place ?? "-"}</td><th scope="row">${esc(r.athlete)}${r.client_id === me.id ? " (you)" : ""}</th><td class="num">${esc(r.result)}</td></tr>`).join("")}</tbody></table></div>
    ${g.kind === "score" ? '<p class="small muted">This block has no score type, so it isn\'t ranked. Set its Results in the session builder.</p>' : ""}`;
}
function boardBody(tid) {
  const rows = ui.boards?.[tid];
  if (!rows) return '<p class="small muted">Loading leaderboard</p>';
  if (!rows.length) return '<div class="empty">No logged sets with reps and kg in this team yet.</div>';
  const lifts = [...new Map(rows.map((r) => [exKey(r.exercise), r.exercise])).entries()]
    .map(([k, name]) => ({ k, name, n: rows.filter((r) => exKey(r.exercise) === k).length })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  const pick = lifts.some((x) => x.k === ui.boardEx?.[tid]) ? ui.boardEx[tid] : lifts[0].k;
  const ranked = rows.filter((r) => exKey(r.exercise) === pick).sort((a, b) => +b.e1rm - +a.e1rm);
  return `<label class="f">Lift<select class="t" id="board-ex-${tid}" data-change="board-ex" data-tid="${tid}">${lifts.map((x) => `<option value="${esc(x.k)}"${x.k === pick ? " selected" : ""}>${esc(x.name)} (${x.n})</option>`).join("")}</select></label>
    <div class="tbl"><table class="recs board"><thead><tr><th scope="col">#</th><th scope="col">Athlete</th><th scope="col">Best set</th><th scope="col">Est. 1RM</th></tr></thead><tbody>
    ${ranked.map((r, i) => `<tr${r.client_id === me.id ? ' class="me"' : ""}><td class="num">${i + 1}</td><th scope="row">${esc(r.athlete)}${r.client_id === me.id ? " (you)" : ""}</th><td class="num">${+r.kg} kg x ${r.reps}<span class="muted small"> ${fmtDay(r.day)}</span></td><td class="num">${+(+r.e1rm).toFixed(1)} kg</td></tr>`).join("")}</tbody></table></div>`;
}
async function hydrateBoards() {
  for (const el of document.querySelectorAll("[data-scores]")) {
    const tid = el.dataset.scores;
    if (ui.scores?.[tid] !== undefined) continue;
    ui.scores = { ...ui.scores, [tid]: null };
    let rows;
    try { rows = await api.teamScores(tid); } catch (err) { console.error(err); rows = /team_scores|function|schema cache/i.test(err.message || "") ? "missing" : []; }
    ui.scores = { ...ui.scores, [tid]: rows };
    document.querySelectorAll(`[data-scores="${tid}"]`).forEach((x) => (x.innerHTML = scoresBody(tid)));
  }
  for (const el of document.querySelectorAll("[data-board]")) {
    const tid = el.dataset.board;
    if (ui.boards?.[tid]) continue;
    try { const rows = await api.teamBoard(tid); ui.boards = { ...ui.boards, [tid]: rows }; }
    catch (err) { console.error(err); ui.boards = { ...ui.boards, [tid]: [] }; }
    document.querySelectorAll(`[data-board="${tid}"]`).forEach((x) => (x.innerHTML = boardBody(tid)));
  }
}
// "Tribe Build, Mon 5 Oct" for a logged session.
const logTitle = (l) => `${program(l.program_id)?.weeks[l.week]?.days.find((d) => d.id === l.day_id)?.name || "Session"}, ${fmtDay(l.date)}`;

/* ----- client: training ----- */
function vToday() { const h = vTodayPlan(), i = h.indexOf("</section>") + 10, top = checkinBox() + callCard(); return i > 9 ? h.slice(0, i) + top + h.slice(i) : top + h; }
function vTodayPlan() {
  const { p, start } = planFor(me);
  let out = `<section class="hero"><div class="kicker">Hey ${esc(me.name || "there")}</div>`;
  if (!p) return out + `<h1>No program yet</h1><p class="muted">Your coach hasn't assigned one. Check back soon.</p></section>`;
  if (!start) return out + `<h1>${esc(p.name)}</h1><p class="muted">Your coach hasn't set a start date yet.</p></section>`;
  const w = weekOf(start, new Date());
  if (w < 0) return out + `<h1>${esc(p.name)}</h1><p class="muted">Starts ${fmtLong(start)}.</p></section>`;
  if (w >= p.weeks.length) return out + `<h1>Block done</h1><p class="muted">You've finished ${esc(p.name)}. Your coach will load the next one.</p></section>`;
  const t = today(), days = [...p.weeks[w].days].sort((a, b) => sessionDate(start, w, a.dow) - sessionDate(start, w, b.dow));
  const todays = days.find((d) => ymd(sessionDate(start, w, d.dow)) === t);
  out += `<h1>${todays ? esc(todays.name) + " today" : `Week ${w + 1} of ${p.weeks.length}`}</h1><p class="muted small">${esc(p.name)}</p></section>`;
  // One big button for the session that matters now: today's, or else the next one not yet logged.
  const next = todays || days.find((d) => ymd(sessionDate(start, w, d.dow)) > t && !findLog(me.id, p.id, w, d.id)?.done);
  if (next) {
    const l = findLog(me.id, p.id, w, next.id), when = next === todays ? "today's session" : `next: ${esc(next.name)}, ${fmtDay(ymd(sessionDate(start, w, next.dow)))}`;
    out += `<button class="btn primary start-btn${l?.done ? " done" : ""}" data-act="open-log" data-w="${w}" data-id="${next.id}"><span>${l?.done ? "View" : l ? "Continue" : "Start"} ${when}</span>${next === todays ? `<span class="small">${esc(next.name)}, ${next.exercises.length} exercises${l?.done ? ", logged" : ""}</span>` : ""}</button>`;
  }
  out += `<div class="list">`;
  for (const d of days) {
    const dt = ymd(sessionDate(start, w, d.dow)), l = findLog(me.id, p.id, w, d.id);
    const state = l?.done ? '<span class="chip green">Logged</span>' : l ? '<span class="chip accent">In progress</span>' : dt < t ? '<span class="chip red">Missed</span>' : dt === t ? '<span class="chip solid">Today</span>' : `<span class="chip">${fmtDay(dt)}</span>`;
    out += `<button class="item" data-act="open-log" data-w="${w}" data-id="${d.id}"><div class="row spread"><h3>${esc(d.name)}</h3>${state}</div><p class="small muted">${fmtLong(dt)}, ${d.exercises.length} exercises</p></button>`;
  }
  out += "</div>";
  if (w > 0) out += `<details><summary>Earlier weeks</summary><div class="list" style="margin-top:10px">${p.weeks.slice(0, w).flatMap((wk, wi) => wk.days.map((d) =>
    `<button class="item" data-act="open-log" data-w="${wi}" data-id="${d.id}"><div class="row spread"><strong>W${wi + 1} ${esc(d.name)}</strong>${findLog(me.id, p.id, wi, d.id)?.done ? '<span class="chip green">Logged</span>' : '<span class="chip">Not logged</span>'}</div></button>`)).join("")}</div></details>`;
  return out;
}
function logFor(k) {
  const { p, start } = planFor(me), day = p?.weeks[k.w]?.days.find((d) => d.id === k.id);
  if (!day) return null;
  let l = findLog(me.id, p.id, k.w, day.id);
  if (!l) {
    // A draft stays out of D.logs until the client actually enters something.
    const dr = ui.draftLog;
    l = dr && dr.week === k.w && dr.day_id === day.id ? dr : (ui.draftLog = { id: crypto.randomUUID(), client_id: me.id, program_id: p.id, week: k.w, day_id: day.id, date: ymd(sessionDate(start, k.w, day.dow)), done: false, note: "",
      entries: day.exercises.map((e) => ({ exId: e.id, name: e.name, sets: Array.from({ length: +e.sets || 1 }, () => ({ reps: "", kg: "", rpe: "", done: false })) })) });
  }
  return { l, day };
}
function touchLog(l) {
  if (!D.logs.includes(l)) { D.logs.unshift(l); ui.draftLog = null; }
  return l;
}
// Every log change is kept on the phone until the server has it, so a session logged with no signal
// isn't lost: it sends when the connection comes back (or the next time the app opens).
const pendKey = () => `tribe-pending-logs-${me?.id}`;
const pending = {
  all() { try { return JSON.parse(localStorage.getItem(pendKey())) || {}; } catch { return {}; } },
  write(m) { try { Object.keys(m).length ? localStorage.setItem(pendKey(), JSON.stringify(m)) : localStorage.removeItem(pendKey()); } catch { /* storage full or blocked */ } },
  put(l) { const m = this.all(); m[l.id] = { log: structuredClone(l), at: Date.now() }; this.write(m); },
  drop(id, at) { const m = this.all(); if (m[id] && m[id].at <= at) { delete m[id]; this.write(m); } },
  count() { return Object.keys(this.all()).length; },
};
async function sendLog(l) {
  const at = Date.now();
  await api.saveLog(l);
  pending.drop(l.id, at);
}
function saveLogSoon(l, now) {
  touchLog(l);
  pending.put(l);
  const go = () => sendLog(l).then(() => { if (ui.offline) { ui.offline = false; render(); } return "sent"; }, (e) => {
    console.error(e);
    if (!ui.offline) { ui.offline = true; render(); }
    return "queued";
  });
  if (now) { clearTimeout(timers["log"]); return go(); }
  debounce("log", go);
}
// Sends whatever is waiting. Logs waiting on this phone also replace the older copies loaded from the server.
async function flushPending() {
  if (!me || isCoach()) return;
  const waiting = Object.values(pending.all()).map((x) => x.log);
  if (!waiting.length) return;
  for (const l of waiting) { const i = D.logs.findIndex((x) => x.id === l.id); if (i >= 0) D.logs[i] = l; else D.logs.unshift(l); }
  let left = 0;
  for (const l of waiting) await sendLog(l).catch(() => left++);
  const was = ui.offline; ui.offline = left > 0;
  if (was !== ui.offline || !left) { if (was && !left) toast("Back online. Your sessions are sent."); render(); }
}
addEventListener("online", () => { flushPending(); });
setInterval(() => { if (pending.count()) flushPending(); }, 30000);
function offlineBar() {
  const n = !isCoach() && pending.count();
  if (!n && !ui.offlineData) return "";
  return `<div class="offline-bar small">${ui.offlineData ? "No connection. Showing what was on this phone when you last opened the app. " : ""}${n ? `${n} session${n > 1 ? "s" : ""} saved on this phone, sending when you're back online.` : ""}</div>`;
}
// "Your 1RM is 120 kg, so 85-90 kg today", or a box to add the 1RM when the target is a percentage.
function loadLine(cid, e) {
  const perSet = e.metric === "% 1RM" && !hasPct(e.target) && e.rows?.some((r) => String(r.val).trim());
  if (!D.progReady || !(hasPct(e.target) || perSet)) return "";
  const m = maxFor(cid, e.name);
  if (m) return `<p class="small load">${esc(perSet ? e.rows.map((r) => pctLoad(r.val + "%", +m.kg)?.replace(" kg", "") || "-").join(" / ") + " kg" : pctLoad(e.target, +m.kg))} today <span class="muted">(1RM ${+m.kg} kg)</span></p>`;
  return `<div class="row max-add"><input class="t num" id="max-${e.id}" inputmode="decimal" placeholder="1RM kg" aria-label="${esc(e.name)} 1RM in kg">
    <button class="btn small" data-act="max-save" data-cid="${cid}" data-ex="${esc(e.name)}" data-in="max-${e.id}">Add 1RM</button><span class="small muted">to see this in kg</span></div>`;
}
// What goes in each set box as a hint: the prescribed reps, and the kg or RPE for that set when the coach set one.
function setHint(e, si, f) {
  const r = e.rows?.[si];
  if (f === "reps") return r ? String(r.reps) : String(e.reps);
  const v = String(r?.val ?? "").trim();
  if (f === "rpe") return e.metric === "RPE" && v ? v : "7";
  if (f === "val") return v;
  if (e.metric === "kg") return v;
  if (e.metric === "% 1RM" && v && D.progReady) { const m = maxFor(me.id, e.name), kg = m && pctLoad(v + "%", +m.kg); return kg ? kg.replace(" kg", "") : ""; }
  return "";
}
// A YouTube or Vimeo demo opens in a player under the button; any other link opens in a new tab.
const demoLink = (url, label, cls = "link small") => embedUrl(url)
  ? `<button class="${cls}" data-act="demo-yt" data-url="${esc(url)}">${label}</button>`
  : `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener">${label}</a>`;
const ytFrame = (url) => `<div class="yt"><iframe src="${esc(embedUrl(url))}" title="Exercise demo" loading="lazy" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;
function demoBit(name) {
  const x = D.progReady && libFor(name);
  if (!x || !(x.demo_url || x.demo_path || x.cues)) return "";
  return `<div class="demo">${x.demo_path ? `<button class="link small" data-act="demo" data-path="${esc(x.demo_path)}">Watch demo</button>` : x.demo_url ? demoLink(x.demo_url, "Watch demo") : ""}
    ${x.cues ? `<p class="ins">${esc(x.cues)}</p>` : ""}<div class="demo-vid"></div></div>`;
}
// PR board for one athlete, editable by the coach and by the athlete. Barbell PRs are the 1RMs in maxes,
// so percentages in the program show as kg from them; gymnastics and benchmarks live in prs.
const prFor = (cid, name) => D.prs.find((r) => r.client_id === cid && exKey(r.name) === exKey(name));
// Earlier values of one PR, newest first, leaving out the current one: "Was 2:58 (Sat 12 Sep), 3:10 (Mon 1 Jun)".
function prTrail(cid, name) {
  const h = D.prHistory.filter((x) => x.client_id === cid && exKey(x.name) === exKey(name)).sort((x, y) => y.scored_on.localeCompare(x.scored_on)).slice(1, 4);
  return h.length ? `<span class="small muted pr-was">Was ${h.map((x) => `${esc(x.value)}${x.category === "lift" ? " kg" : ""} (${fmtDay(x.scored_on)})`).join(", ")}</span>` : "";
}
function prBoard(cid) {
  if (!D.progReady && !D.prsReady) return "";
  // Collapsed, the board shows only what's filled in (plus 1RMs the program needs); "Show all" lists every preset.
  const all = !!ui.prAll?.[cid];
  const p = planFor(profile(cid)).p;
  const pctNames = D.progReady ? [...new Set((p?.weeks || []).flatMap((w) => w.days.flatMap((d) => d.exercises.filter((e) => hasPct(e.target)).map((e) => e.name))).filter(Boolean))] : [];
  const missing = pctNames.filter((n) => !maxFor(cid, n)), needed = new Set(missing.map(exKey));
  const row = (name, input, when) => `<div class="pr-row"><span class="pr-name">${esc(name)}${when ? `<span class="small muted">${fmtDay(when)}</span>` : ""}${prTrail(cid, name)}</span>${input}</div>`;
  const liftRow = (name) => { const m = maxFor(cid, name);
    if (!all && !m && !needed.has(exKey(name))) return "";
    return row(m ? m.exercise : name, `<span class="row"><input class="t num kg" inputmode="decimal" aria-label="${esc(name)} 1RM in kg" data-change="pr-kg" data-cid="${cid}" data-ex="${esc(m ? m.exercise : name)}" value="${m ? +m.kg : ""}"><span class="small">kg</span></span>`, m?.tested_on); };
  const setRow = (cat, name, kind) => { const r = prFor(cid, name), [ph, mode] = KINDS[kind];
    if (!all && !r) return "";
    return row(r ? r.name : name, `<input class="t num pr-in" inputmode="${mode}" placeholder="${ph}" aria-label="${esc(name)} PR" data-change="pr-val" data-cid="${cid}" data-cat="${cat}" data-kind="${kind}" data-name="${esc(r ? r.name : name)}" value="${esc(r?.value)}">`, r?.scored_on); };
  const group = (title, note, rows) => { const shown = rows.filter(Boolean);
    return `<div class="pr-group"><div class="kicker">${title}${note ? ` <span class="muted">${note}</span>` : ""}</div>${shown.length ? `<div class="pr-grid">${shown.join("")}</div>` : '<p class="small muted">None yet.</p>'}</div>`; };
  let out = "", filled = 0;
  if (D.progReady) {
    const presets = new Set(Object.values(PR_LIFTS).flat().map(exKey));
    // Other lifts can run to hundreds (TrainHeroic keeps a max for nearly every exercise), so collapsed shows only
    // the ones this athlete's program loads by percentage; "Show all" lists the rest.
    const inProg = new Set(pctNames.map(exKey));
    const othersAll = D.maxes.filter((m) => m.client_id === cid && !presets.has(exKey(m.exercise))).map((m) => m.exercise);
    const others = all ? othersAll : othersAll.filter((n) => inProg.has(exKey(n))), hidden = othersAll.length - others.length;
    filled += D.maxes.filter((m) => m.client_id === cid).length;
    out += group("Strength", "1RM", [...PR_LIFTS.Strength, ...others, ...missing.filter((n) => !presets.has(exKey(n)))].map(liftRow)) + group("Olympic lifting", "1RM", PR_LIFTS.Olympic.map(liftRow))
      + (hidden ? `<p class="small muted">${hidden} more 1RM${hidden === 1 ? "" : "s"} on file. Show all to see them.</p>` : "");
    if (all) out += `${missing.length ? `<p class="small muted">Missing for this program: ${missing.map(esc).join(", ")}</p>` : ""}
      <div class="row pr-add"><input class="t" id="max-new-ex-${cid}" list="max-names-${cid}" maxlength="80" placeholder="Other lift, e.g. Box Squat" aria-label="Lift">
        <input class="t num kg" id="max-new-kg-${cid}" inputmode="decimal" placeholder="kg" aria-label="1RM in kg">
        <button class="btn small" data-act="max-save" data-cid="${cid}" data-in="max-new-kg-${cid}" data-exin="max-new-ex-${cid}">Add</button></div>
      <datalist id="max-names-${cid}">${[...missing, ...D.exercises.map((x) => x.name)].map((n) => `<option value="${esc(n)}">`).join("")}</datalist>`;
  }
  if (D.prsReady) {
    const sets = (cat) => { const names = new Set(PR_SETS[cat].map(([n]) => exKey(n)));
      return [...PR_SETS[cat], ...D.prs.filter((r) => r.client_id === cid && r.category === cat && !names.has(exKey(r.name))).map((r) => [r.name, "score"])]; };
    filled += D.prs.filter((r) => r.client_id === cid).length;
    out += group("Gymnastics", "max unbroken", sets("gymnastics").map(([n, k]) => setRow("gymnastics", n, k)))
      + group("Benchmarks", "", sets("benchmark").map(([n, k]) => setRow("benchmark", n, k)));
    if (all) out += `<div class="row pr-add"><input class="t" id="pr-new-name-${cid}" maxlength="80" placeholder="Other, e.g. Amanda" aria-label="PR name">
        <select class="t pr-cat" id="pr-new-cat-${cid}" aria-label="Type"><option value="benchmark">Benchmark</option><option value="gymnastics">Gymnastics</option></select>
        <input class="t num pr-in" id="pr-new-val-${cid}" placeholder="score" aria-label="PR">
        <button class="btn small" data-act="pr-add" data-cid="${cid}">Add</button></div>`;
  } else if (isCoach()) out += '<p class="small muted">Gymnastics and benchmark PRs show here once run-0011-prs.sql has been run in Supabase.</p>';
  const toggle = `<button class="btn small" data-act="pr-all" data-cid="${cid}">${all ? "Show filled only" : filled ? "Show all / add" : "Add PRs"}</button>`;
  return `<section class="stack prs"><div class="section-head"><h2>PRs</h2>${toggle}</div>${all ? '<p class="small muted">Clear a box to remove it. Percentages in the program use the 1RMs.</p>' : ""}${out}${all ? `<div class="row">${toggle}</div>` : ""}</section>`;
}
async function savePr(cid, name, cat, val) {
  const rows = await api.setPr(cid, name, cat, val);
  D.prs = [...D.prs.filter((r) => r.client_id !== cid), ...rows];
  await freshHistory(cid);
}
async function saveMax(cid, ex, kg) {
  const rows = await api.setMax(cid, ex, kg);
  D.maxes = [...D.maxes.filter((m) => m.client_id !== cid), ...rows];
  await freshHistory(cid);
}
// Scores in this log that beat the athlete's PR board (benchmarks, max-effort gymnastics). Marks those entries.
function scorePRs(l, day) {
  if (!D.prsReady) return [];
  const wins = [];
  for (const en of l.entries) {
    const e = day.exercises.find((x) => x.id === en.exId), t = e && en.result && prTarget(e, myCustomPrs(l.client_id));
    en.pr = !!(t && validScore(t.kind, en.result) && beats(t.kind, en.result, prFor(l.client_id, t.name)?.value));
    if (en.pr) wins.push({ name: t.name, cat: t.cat, value: en.result });
  }
  return wins;
}
async function freshHistory(cid) {
  if (!D.prsReady) return;
  const rows = await api.prHistory(cid).catch(() => null);
  if (rows) D.prHistory = [...D.prHistory.filter((x) => x.client_id !== cid), ...rows];
}

// Per-set columns that aren't a weight are logged as "val", so they never count towards lifting PRs.
const VAL_METRICS = ["Watts", "Seconds", "Metres", "Calories"];
const myCustomPrs = (cid) => D.prs.filter((r) => r.client_id === cid);
// The block's score (a time, watts, rounds...) under its sets, with the PR to beat when it's on the board.
function scoreRow(e, en) {
  const custom = myCustomPrs(me.id), kind = String(e.score || "").trim() || prTarget(e, custom) ? scoreKind(e, custom) : null;
  if (!kind && !en.result && !ui.scoreOpen?.[e.id]) return `<button class="link small" data-act="add-score" data-ex="${e.id}">Add a score</button>`;
  const [ph, mode] = KINDS[kind || "score"], tgt = D.prsReady && prTarget(e, custom), cur = tgt && prFor(me.id, tgt.name);
  return `<div class="score-row"><label class="f">Score${e.score ? ` <span class="muted">${esc(e.score.replace(/[()]/g, ""))}</span>` : ""}
    <input class="t num" id="score-${e.id}" inputmode="${mode}" placeholder="${ph}" data-input="result" data-ex="${e.id}" value="${esc(en.result)}"></label>
    ${tgt ? `<span class="small muted">${cur ? `PR to beat: ${esc(cur.value)}` : "Goes on your PR board"}</span>` : ""}</div>`;
}
// Ticking a set starts the prescribed rest, except between the exercises of a superset.
function restAfter(exId) {
  const day = logFor(ui.logKey)?.day, i = day?.exercises.findIndex((x) => x.id === exId);
  if (!day || i < 0) return;
  const e = day.exercises[i], next = day.exercises[i + 1], t = restSecs(e.rest);
  if (!t || (next && e.block && next.block === e.block)) return;
  openTimer({ mode: "rest", total: t, label: "Rest" }, true);
}
function vLog() {
  const r = logFor(ui.logKey);
  if (!r) { ui.view = null; return vToday(); }
  const { l, day } = r;
  let out = `<div class="row"><button class="link" data-act="back">Back</button></div><section class="hero"><div class="kicker">Week ${ui.logKey.w + 1}, ${fmtLong(l.date)}</div><h1>${esc(day.name)}</h1>
    ${day.coachNote ? `<div class="feedback"><span class="kicker">From your coach</span><p class="small">${esc(day.coachNote)}</p></div>` : ""}</section>`;
  const labels = blockLabels(day.exercises);
  day.exercises.forEach((e, ei) => {
    const en = l.entries.find((x) => x.exId === e.id) || (l.entries[ei] = { exId: e.id, sets: [{ reps: "", kg: "", rpe: "", done: false }] });
    const ins = [e.note, e.tempo && `Tempo ${e.tempo}`, e.rest].filter(Boolean).join("\n"), vf = VAL_METRICS.includes(e.metric) ? "val" : "kg", circ = e.kind === "circuit";
    const lb = labels[ei], mates = lb && /\d$/.test(lb) ? labels.filter((x) => x && x[0] === lb[0]) : [];
    out += `${e.section ? `<div class="section-tag"><span class="kicker">${esc(e.section)}</span>${e.score ? `<span class="chip">${esc(e.score)}</span>` : ""}</div>` : ""}<section class="card${mates.length ? " superset" : ""}"><div class="row spread"><h3>${lb ? `<span class="blk">${lb}</span> ` : ""}${esc(e.name)}</h3><span class="row">${presetFor([e.name, e.section, e.score, e.reps, e.note].join(" ")) ? `<button class="link small" data-act="timer-ex" data-ex="${e.id}">Timer</button>` : ""}<button class="link small" data-act="film" data-ex="${esc(e.name)}">Film a set</button></span></div>
      ${mates.length && lb.endsWith("1") ? `<p class="small muted">Superset: do ${mates.join(" and ")} back to back, then rest.</p>` : ""}
      ${rxLine(e) ? `<p class="rx">${esc(rxLine(e))}</p>` : ""}${loadLine(me.id, e)}${ins ? `<p class="ins">${esc(ins)}</p>` : ""}${demoBit(e.name)}
      ${circ ? "" : `<div class="colhead"><span>Set</span><span>Reps</span><span>${vf === "val" ? esc(e.metric) : "kg"}</span><span>RPE</span><span></span></div>`}
      ${circ ? "" : en.sets.map((s, si) => `<div class="setrow"><span class="n num">${si + 1}</span>${["reps", vf, "rpe"].map((f) =>
        `<input class="t num" id="s-${e.id}-${si}-${f}" inputmode="decimal" aria-label="Set ${si + 1} ${f}" data-input="set" data-ex="${e.id}" data-s="${si}" data-f="${f}" value="${esc(s[f])}" placeholder="${esc(setHint(e, si, f))}">`).join("")}
        <button class="tick" data-act="tick" data-ex="${e.id}" data-s="${si}" aria-pressed="${!!s.done}" aria-label="Set ${si + 1} done">${s.done ? "&#10003;" : ""}</button></div>`).join("")}${scoreRow(e, en)}</section>`;
  });
  out += `<label class="f">Notes for your coach<textarea class="t" id="log-note" data-input="log-note" placeholder="How it went, anything that felt off.">${esc(l.note)}</textarea></label>
    <div class="row"><button class="btn primary" data-act="finish-log">${l.done ? "Update session" : "Finish session"}</button></div>`;
  return out;
}

/* ----- client: videos ----- */
function vClientVideos() {
  const { p } = planFor(me);
  const names = [...new Set((p?.weeks || []).flatMap((w) => w.days.flatMap((d) => d.exercises.map((e) => e.name))).filter(Boolean))];
  let out = `<section class="hero"><div class="kicker">Technique videos</div><h1>Drop it here, not in my DMs</h1>
    <p class="muted">Upload whenever suits you. You'll get feedback right here within ${FEEDBACK_HOURS} hours.</p></section>
    <section class="card"><label class="drop" id="drop" for="vfile"><strong>${ui.file ? esc(ui.file.name) : "Choose a video"}</strong>
      <span class="muted small">${ui.file ? `${(ui.file.size / 1048576).toFixed(1)} MB, tap to swap` : "Or drag one in. Side-on, whole body in frame, just the set. It's shrunk on your phone before it sends."}</span></label>
      <input id="vfile" type="file" accept="video/*" hidden>
      <label class="f">Exercise<input class="t" id="v-ex" list="ex-names" autocomplete="off" maxlength="80" placeholder="e.g. Back Squat" value="${esc(ui.filmEx || "")}"></label>
      <datalist id="ex-names">${names.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>
      <label class="f">What should I look at?<textarea class="t" id="v-note" placeholder="Set 3 at 80kg. Does my back round?">${esc(ui.vnote || "")}</textarea></label>
      <div class="row"><button class="btn primary" data-act="upload"${ui.file && !ui.busy ? "" : " disabled"}>${ui.busy ? "Uploading..." : "Send to review queue"}</button></div></section>`;
  const mine = D.videos.filter((v) => v.client_id === me.id);
  out += `<section class="stack"><div class="section-head"><h2>Your videos</h2></div>${mine.length ? mine.map((v) =>
    `<article class="card qcard">${videoBox(v)}<div class="stack"><div class="row spread"><strong>${esc(v.exercise)}</strong>${v.status === "waiting" ? `<span class="chip">Feedback by ${fmtTime(dueAt(v.uploaded_at))}</span>` : verdictChip(v.verdict)}</div>
      <p class="small muted">Uploaded ${fmtTime(v.uploaded_at)}</p>${v.note ? `<p class="small">"${esc(v.note)}"</p>` : ""}
      ${v.status === "reviewed" ? `<div class="feedback"><span class="kicker">Coach feedback</span>${clipsOf(v).length ? `<p class="small">Watch your breakdown${clipsOf(v).length > 1 ? "s" : ""}, sound on.</p>${clipsOf(v).map((c, i, all) => `${all.length > 1 ? `<p class="kicker">${i + 1}. ${esc(c.label)}</p>` : ""}<div class="vid wide" data-video="${esc(c.path)}">Loading breakdown</div>`).join("")}` : ""}${v.feedback || !clipsOf(v).length ? `<p class="small">${esc(v.feedback || "No notes.")}</p>` : ""}${D.chatReady ? `<button class="link small" data-act="ask" data-id="${v.id}">Ask your coach about this</button>` : ""}</div>` : ""}</div></article>`).join("") : '<div class="empty">No videos yet. Film a working set and drop it above.</div>'}</section>`;
  return out;
}
function vHistory() {
  const logs = D.logs.filter((l) => l.client_id === me.id);
  return `<section class="hero"><div class="kicker">Training log</div><h1>What you've done</h1></section>${prBoard(me.id)}${progressBox(me.id)}${boardBox(teamOf(me), false)}${logs.length ? logs.map(logSummary).join("") : '<div class="empty">Log a session from the Training tab and it shows up here.</div>'}`;
}

/* ---------- events ---------- */
const go = (fn) => { fn(); render(); };

const AUTH_ERRORS = {
  "Invalid login credentials": "That email and password don't match. Check them, or tap Forgot password.",
  "Email not confirmed": "Confirm your email first: tap the link we sent when you signed up, then sign in.",
  "User already registered": "There's already an account with that email. Sign in instead, or reset your password.",
};
const authError = (e) => AUTH_ERRORS[e.message] || e.message || String(e);

document.addEventListener("submit", async (ev) => {
  const f = ev.target;
  if (f.id === "signin") {
    ev.preventDefault();
    const m = f.dataset.mode, email = document.getElementById("si-email").value.trim();
    const pass = document.getElementById("si-pass")?.value || "", name = document.getElementById("si-name")?.value.trim() || "";
    const msg = document.getElementById("si-msg"), btn = f.querySelector("button[type=submit]");
    ui.authEmail = email; btn.disabled = true; msg.textContent = "One sec...";
    try {
      if (m === "in") { await api.signIn(email, pass); msg.textContent = ""; }
      else if (m === "up") {
        const r = await api.signUp(email, pass, name);
        msg.textContent = r.session ? "" : `Nearly done. We've emailed ${email} a link to confirm it's you. Tap it, then sign in here.`;
      } else { await api.sendReset(email); msg.textContent = `If ${email} has an account, a reset link is on its way. Check your inbox.`; }
    } catch (e) { msg.textContent = authError(e); }
    btn.disabled = false;
  }
  if (f.id === "chat-form") { ev.preventDefault(); sendChat(f); return; }
  if (f.id === "setpass") {
    ev.preventDefault();
    const msg = document.getElementById("sp-msg"), btn = f.querySelector("button[type=submit]");
    btn.disabled = true; msg.textContent = "Saving...";
    try {
      await api.setPassword(document.getElementById("sp-pass").value);
      toast("Password saved. Use it next time you sign in.");
      if (ui.recovery) { ui.recovery = false; started = null; start(await api.getSession()); }
      else go(() => (ui.view = null));
    } catch (e) { msg.textContent = authError(e); btn.disabled = false; }
  }
});

document.addEventListener("click", async (ev) => {
  document.querySelectorAll("details.kebab[open]").forEach((x) => { if (!x.contains(ev.target) || ev.target.closest(".kmenu")) x.open = false; });
  if ((ui.ctx && !ev.target.closest(".th-ctx")) || (ui.pvOpts && !ev.target.closest(".th-pop"))) {
    ui.ctx = null; ui.pvOpts = false;
    if (!ev.target.closest("[data-act]")) { render(); return; }
  }
  const b = ev.target.closest("[data-act]");
  if (!b || b.disabled) return;
  const { act, v, id } = b.dataset, d = +b.dataset.d, e = +b.dataset.e;
  const p = program(ui.programId), wk = p?.weeks[ui.week];
  const progEdit = (fn) => { fn(); render(); saveProgramSoon(); };
  switch (act) {
    case "signout": stopChat?.(); stopChat = null; try { localStorage.removeItem(snapshot.key(me.id)); } catch { /* blocked */ } await api.signOut(); started = null; me = null; ui.authMode = "in"; renderShell(vSignIn()); break;
    case "auth-mode": ui.authEmail = document.getElementById("si-email")?.value.trim() || ui.authEmail; ui.authMode = v; renderShell(vSignIn()); break;
    case "password": go(() => (ui.view = "password")); scrollTo(0, 0); break;
    case "billing":
      try { toast("Opening billing..."); location.href = await api.billingPortal(); } catch (e) { toast(e.message); }
      break;
    case "tab":
    case "back":
      if (bd?.unsaved && !confirm("Leave without saving this breakdown?")) return;
      if (act === "tab") { go(() => { ui.tab = v; ui.view = null; ui.calBack = null; }); scrollTo(0, 0); break; }
      if (ui.view === "session" && p?.tpl) {
        if (p.dirty) { clearTimeout(timers.program); await queueTpl(p).catch((err) => fail(err, "Session template")); }
        go(() => { ui.view = null; ui.tab = "programs"; ui.libTab = "sessions"; ui.sess = null; ui.programId = null; }); scrollTo(0, 0); break;
      }
      if (ui.view === "session" && ui.calBack) { const r = ui.calBack; go(() => { Object.assign(ui, r); ui.sess = null; ui.calBack = null; }); scrollTo(0, 0); break; }
      if (ui.view === "session") { go(() => { ui.view = "program"; ui.sess = null; }); break; }
      if (ui.view === "program" && program(ui.programId)?.owner_id) { const cid = program(ui.programId).owner_id; go(() => { ui.view = "client"; ui.clientId = cid; ui.clientTab = "profile"; ui.confirmDelProgram = false; }); scrollTo(0, 0); break; }
      go(() => { ui.view = null; ui.confirmRevoke = null; ui.confirmDelProgram = false; ui.confirmDelTeam = false; }); break;
    case "review": openReview(id); break;
    case "lib-open": openReview(id, true); break;
    case "quick-back":
      if (bd?.unsaved && !confirm("Leave without sharing this breakdown?")) return;
      if (bd) { bd.destroy(); bd = null; }
      go(() => { ui.view = null; ui.tab = "queue"; }); break;
    case "lib-back":
      if (bd?.unsaved && !confirm("Leave without saving this breakdown?")) return;
      if (bd) { bd.destroy(); bd = null; }
      go(() => { ui.lib = false; ui.view = "client"; ui.clientTab = "library"; }); break;
    case "lib-group": go(() => (ui.libGroup = v)); break;
    case "lib-keep": {
      const x = D.videos.find((y) => y.id === id);
      try { const row = await api.setLibrary(id, { keep: !x.keep }); D.videos = D.videos.map((y) => (y.id === id ? row : y)); render(); }
      catch (err) { fail(err, "Library"); }
      break;
    }
    case "client-tab": go(() => (ui.clientTab = v)); break;
    case "discuss": go(() => { ui.chatRef = id; ui.clientTab = "chat"; }); break;
    case "ask": go(() => { ui.chatRef = id; ui.tab = "chat"; ui.view = null; }); scrollTo(0, 0); break;
    case "push-on":
      b.disabled = true;
      try { await notify.turnOn(isCoach()); ui.push = "on"; toast("Notifications are on for this phone."); }
      catch (err) { err.userFacing ? toast(err.message) : fail(err, "Notifications"); }
      render(); break;
    case "push-off":
      try { await notify.turnOff(); ui.push = "off"; toast("Notifications are off for this phone."); } catch (err) { fail(err, "Notifications"); }
      render(); break;
    case "log-comment":
      if (isCoach()) go(() => { ui.clientId = b.dataset.cid; ui.view = "client"; ui.clientTab = "chat"; ui.chatRef = null; ui.chatLog = id; });
      else go(() => { ui.tab = "chat"; ui.view = null; ui.chatRef = null; ui.chatLog = id; });
      scrollTo(0, 0); break;
    case "unref": ui.chatRef = null; ui.chatLog = null; ui.chatDraft = document.getElementById("chat-body")?.value || ""; render(); break;
    case "rv-verdict": {
      ui.drafts[id] = { ...(ui.drafts[id] || { feedback: "" }), verdict: v };
      b.parentElement.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x === b));
      document.querySelector('[data-act="rv-send"]').disabled = false;
      document.getElementById("rv-hint").textContent = "";
      break;
    }
    case "rv-skip":
      if (bd?.unsaved && !confirm("Leave without saving this breakdown?")) return;
      openReview(nextAfter(D.videos.find((x) => x.id === id))?.id);
      break;
    case "rv-send": {
      const dr = ui.drafts[id]; if (!dr?.verdict) return;
      if (bd?.unsaved && !confirm("Your breakdown recording isn't saved yet. Send without it?")) return;
      b.disabled = true;
      try {
        const cur = D.videos.find((x) => x.id === id);
        const row = await api.reviewVideo(id, dr.verdict, dr.feedback || "");
        D.videos = D.videos.map((x) => (x.id === id ? row : x)); delete ui.drafts[id];
        const next = nextAfter(cur);
        openReview(next?.id);
        toast(`Feedback sent to ${profile(row.client_id)?.name || "client"}.${next ? "" : " That's the queue done."}`);
      } catch (err) { b.disabled = false; fail(err, "Feedback"); }
      break;
    }
    case "cmp-toggle": ui.cmpOpen = !ui.cmpOpen; paintCompare(); break;
    case "cmp-pick": pickCompare(b.dataset.path, b.dataset.label, b.dataset.vid); break;
    case "cmp-clear": if (bd?.setCompare(null)) cmpState("Put an earlier rep or one of your reference reps beside or over this one."); else toast("Stop recording first."); break;
    case "save-vid": saveVideo(b); break;
    case "clip-play": {
      const box = document.getElementById("clip-watch");
      if (box) { box.innerHTML = `<div class="vid wide" data-video="${esc(b.dataset.path)}">Loading breakdown</div>`; hydrateVideos(); }
      break;
    }
    case "clip-del": {
      const v0 = D.videos.find((x) => x.id === id), c = v0 && clipsOf(v0).find((x) => x.path === b.dataset.path);
      if (!c || !confirm(`Delete the breakdown "${c.label}"?`)) return;
      try { const row = await api.deleteClip(v0, c.path); D.videos = D.videos.map((x) => (x.id === row.id ? row : x)); paintClips(row); }
      catch (err) { fail(err, "Delete"); }
      break;
    }
    case "team-new":
      try { const row = await api.createTeam({ name: `Team ${D.teams.length + 1}` }); D.teams.push(row); go(() => { ui.view = "team"; ui.teamId = row.id; }); scrollTo(0, 0); }
      catch (err) { fail(err, "Team"); }
      break;
    case "t-invite": {
      const { ok, bad } = parseEmails(document.getElementById("t-emails")?.value || "");
      if (!ok.length) { toast(bad.length ? `${bad[0]} doesn't look like an email.` : "Paste at least one email."); break; }
      const before = new Set(clients().filter((c) => c.team_id === ui.teamId).map((c) => c.id));
      try {
        const fresh = await api.inviteToTeam(ui.teamId, ok);
        D.profiles = fresh.profiles; D.invites = fresh.invites;
        const joined = clients().filter((c) => c.team_id === ui.teamId && !before.has(c.id)).length, waiting = ok.filter((e) => D.invites.some((i) => i.email === e && i.team_id === ui.teamId)).length;
        render();
        toast(([joined && `${joined} joined now`, waiting && `${waiting} waiting to sign up`, bad.length && `${bad.length} skipped (not an email)`].filter(Boolean).join(", ") + ".").replace(/^\.$/, "") || "They're already in the team.");
      } catch (err) { fail(err, "Invite"); }
      break;
    }
    case "t-uninvite":
      try { await api.uninvite(id); D.invites = D.invites.filter((i) => i.email !== id); render(); toast("Removed."); }
      catch (err) { fail(err, "Remove"); }
      break;
    case "open-team": go(() => { ui.view = "team"; ui.teamId = id; ui.confirmDelTeam = false; }); scrollTo(0, 0); break;
    case "team-del": go(() => (ui.confirmDelTeam = true)); break;
    case "team-del-no": go(() => (ui.confirmDelTeam = false)); break;
    case "team-del-yes":
      try { await api.deleteTeam(ui.teamId); D.teams = D.teams.filter((t) => t.id !== ui.teamId); D.profiles.forEach((c) => { if (c.team_id === ui.teamId) c.team_id = null; }); go(() => { ui.view = null; ui.confirmDelTeam = false; }); }
      catch (err) { fail(err, "Delete"); }
      break;
    case "copy-for": {
      const c = profile(id), src = planFor(c).p, from = +(document.getElementById("copy-from")?.value || 1);
      try {
        const row = await copyFor(c, src, from);
        toast(`Copied${from > 1 ? ` from week ${from}, starting this Monday` : ""}. Changes here only affect ${c.name || "them"}.`);
        go(() => { ui.programId = row.id; ui.week = 0; ui.view = "program"; }); scrollTo(0, 0);
      } catch (err) { fail(err, "Program"); }
      break;
    }
    case "team-copies": {
      const t = D.teams.find((x) => x.id === ui.teamId), src = program(t?.program_id), from = +(document.getElementById("team-from")?.value || 1);
      const todo = clients().filter((c) => c.approved && c.team_id === t.id && !c.program_id);
      if (!src || !todo.length) break;
      if (!confirm(`Give ${todo.length} athlete${todo.length === 1 ? "" : "s"} their own copy of ${src.name}${from > 1 ? ` from week ${from}, starting this Monday` : ""}? Later edits to the team program won't reach them.`)) break;
      b.disabled = true; let done = 0;
      try { for (const c of todo) { await copyFor(c, src, from); done++; b.textContent = `Copying ${done} of ${todo.length}...`; } toast(`${done} athlete${done === 1 ? " now has their" : "s now have their"} own program.`); }
      catch (err) { fail(err, "Program"); toast(`${done} of ${todo.length} copied before the error. Press again to finish the rest.`); }
      render(); break;
    }
    case "new-for": {
      const c = profile(id), plan = planFor(c);
      const base = { name: `Program for ${c.name || c.email}`, note: "", weeks: [{ days: [{ id: newId(), name: "Tribe Build", dow: 1, coachNote: "", exercises: [] }] }] };
      try {
        const row = await api.createProgram({ ...base, owner_id: c.id });
        D.programs.unshift(row);
        const patch = { program_id: row.id, ...(!c.start_date && plan.start ? { start_date: plan.start } : {}) };
        const prof = await api.updateProfile(c.id, patch); D.profiles = D.profiles.map((x) => (x.id === c.id ? prof : x));
        toast(`New program for ${c.name || "them"}. Add sessions below.`);
        go(() => { ui.programId = row.id; ui.week = 0; ui.view = "program"; }); scrollTo(0, 0);
      } catch (err) { fail(err, "Program"); }
      break;
    }
    case "lib-tab": go(() => { ui.libTab = v; ui.libSel = new Set(); ui.drawer = null; ui.demoFile = null; }); break;
    case "lib-sort": { const L = libState(ui.libTab || "programs"); go(() => { if (L.sort === v) L.dir = L.dir === "asc" ? "desc" : "asc"; else { L.sort = v; L.dir = "asc"; } L.page = 0; }); break; }
    case "lib-page": { const L = libState(ui.libTab || "programs"); go(() => (L.page = Math.max(0, L.page + +v))); scrollTo(0, 0); break; }
    case "lib-create": {
      const tab = ui.libTab || "programs";
      if (tab === "programs") { go(() => (ui.newProg = { name: "", weeks: "4" })); document.getElementById("np-name")?.focus(); break; }
      if (tab === "sessions") { openTemplate(null); break; }
      ui.demoFile = null;
      go(() => (ui.drawer = tab === "exercises" ? { kind: "exercise", d: newEx() } : tab === "circuits" ? { kind: "circuit", d: circDraft(null) } : { kind: "prescription", d: rxDraft(null) }));
      document.querySelector(".dr input, .dr select")?.focus(); break;
    }
    case "open-ex": { const x = D.exercises.find((y) => y.id === id); if (!x) return; ui.demoFile = null; go(() => (ui.drawer = { kind: "exercise", d: exDraft(x) })); break; }
    case "open-circ": go(() => (ui.drawer = { kind: "circuit", d: circDraft(libItem(id)) })); break;
    case "open-rx": go(() => (ui.drawer = { kind: "prescription", d: rxDraft(libItem(id)) })); break;
    case "open-tpl": { const it = libItem(id); if (it) openTemplate(it); break; }
    case "prog-settings": go(() => { ui.programId = id; ui.week = 0; ui.view = "program"; ui.pSettings = true; }); scrollTo(0, 0); break;
    case "dr-cancel": ui.demoFile = null; go(() => (ui.drawer = null)); break;
    case "dr-save": await drSave(b); break;
    case "dr-untag": go(() => ui.drawer.d.tags.splice(+b.dataset.i, 1)); break;
    case "dr-unvid": go(() => ui.drawer.d.videos.splice(+b.dataset.i, 1)); break;
    case "lib-del-one":
    case "lib-del": {
      const tab = ui.libTab || "programs", ids = act === "lib-del-one" ? [id] : [...(ui.libSel || [])];
      if (!ids.length) return;
      const noun = { programs: "program", sessions: "session template", exercises: "exercise", circuits: "circuit", prescriptions: "prescription" }[tab];
      if (!confirm(`Delete ${ids.length} ${noun}${ids.length === 1 ? "" : "s"}?${tab === "programs" ? " Athletes and teams on them lose those sessions." : ""} This can't be undone.`)) return;
      try {
        if (tab === "programs") {
          for (const pid of ids) await api.deleteProgram(pid);
          D.programs = D.programs.filter((x) => !ids.includes(x.id));
          D.profiles.forEach((c) => { if (ids.includes(c.program_id)) c.program_id = null; }); D.teams.forEach((t) => { if (ids.includes(t.program_id)) t.program_id = null; });
        } else if (tab === "exercises") {
          const gone = D.exercises.filter((x) => ids.includes(x.id));
          await api.deleteExercises(ids);
          gone.forEach((x) => x.demo_path && api.removeFile(x.demo_path).catch(() => {}));
          D.exercises = D.exercises.filter((x) => !ids.includes(x.id)); pickNames = null;
        } else { await api.deleteLibItems(ids); D.libItems = D.libItems.filter((x) => !ids.includes(x.id)); }
        ids.forEach((x) => ui.libSel?.delete(x)); render(); toast(`Deleted ${ids.length} ${noun}${ids.length === 1 ? "" : "s"}.`);
      } catch (err) { fail(err, "Delete"); }
      break;
    }
    case "card-savetpl": {
      const day = p.weeks[+b.dataset.w].days.find((x) => x.id === id); if (!day) return;
      if (!D.libReady) return toast("Session templates need the library database update first (run-0019-library.sql).");
      try { const copy = freshDay(day); await keepLibItem({ kind: "session", title: (day.name || "").trim().slice(0, 120) || "Untitled session", tags: [], data: copy, created_by: myName() }); toast(`${day.name || "Session"} saved to Library, Sessions.`); }
      catch (err) { fail(err, "Session template"); }
      break;
    }
    case "tpl-pick": go(() => (ui.addTpl = { w: +b.dataset.w, dow: +b.dataset.dow, q: "" })); document.getElementById("tpl-q")?.focus(); break;
    case "tpl-cancel": go(() => (ui.addTpl = null)); break;
    case "tpl-add": {
      const it = libItem(id), a = ui.addTpl; if (!it || !a) return;
      const day = { ...freshDay({ coachNote: "", exercises: [], ...it.data }), dow: a.dow };
      p.weeks[a.w].days.push(day); ui.addTpl = null;
      if (ui.view === "session") { ui.week = a.w; ui.sess = { w: a.w, id: day.id }; }
      render(); saveProgramSoon(); toast(`${it.title} added to week ${a.w + 1} day ${dayNum(a.dow)}.`);
      break;
    }
    case "circ-savelib": {
      const x = wk.days[d].exercises[e];
      if (!D.libReady) return toast("Saved circuits need the library database update first (run-0019-library.sql).");
      try { await keepLibItem({ kind: "circuit", title: (x.name || "Circuit").trim().slice(0, 120), tags: [], data: { instructions: x.note || "", results: resultLabel(x.score), videos: [] }, created_by: myName() }); toast(`${x.name || "Circuit"} saved to Library, Circuits.`); }
      catch (err) { fail(err, "Circuit"); }
      break;
    }
    case "rx-save": {
      const x = wk.days[d].exercises[e], data = { param1: "Reps", param2: paramOf(x.metric), rows: rowsOf(x).map((r) => ({ reps: String(r.reps ?? "").trim(), val: String(r.val ?? "").trim() })) };
      if (libOf("prescription").some((r) => sameRx(r.data || {}, data))) return toast("This prescription is already in the library.");
      try { const row = await keepLibItem({ kind: "prescription", title: rxTitle(data) || "Prescription", tags: ["Uncategorized"], data, created_by: myName() }); render(); toast(`${row.title} saved to Library, Prescriptions.`); }
      catch (err) { fail(err, "Prescription"); }
      break;
    }
    case "demo-yt": {
      const box = b.closest(".demo, .item, .dr-body")?.querySelector(".demo-vid");
      if (box) box.innerHTML = box.innerHTML ? "" : ytFrame(b.dataset.url);
      break;
    }
    case "demo": {
      const box = b.closest(".demo, .item, .dr-body")?.querySelector(".demo-vid");
      if (box) { box.innerHTML = box.innerHTML ? "" : `<div class="vid wide" data-video="${esc(b.dataset.path)}">Loading demo</div>`; hydrateVideos(); }
      break;
    }
    case "max-save": {
      const kg = parseFloat((document.getElementById(b.dataset.in)?.value || "").replace(",", "."));
      const ex = b.dataset.exin ? document.getElementById(b.dataset.exin)?.value.trim() : b.dataset.ex;
      if (!ex) return toast("Type the exercise first.");
      if (!(kg > 0 && kg < 1000)) return toast("Enter the 1RM in kg, e.g. 120.");
      b.disabled = true;
      try { await saveMax(b.dataset.cid, ex, kg); render(); toast(`${ex} 1RM saved: ${kg} kg.`); } catch (err) { fail(err, "1RM"); b.disabled = false; }
      break;
    }
    case "use-e1rm":
      b.disabled = true;
      try { await saveMax(b.dataset.cid, b.dataset.ex, +b.dataset.kg); render(); toast(`${b.dataset.ex} 1RM set to ${b.dataset.kg} kg.`); } catch (err) { fail(err, "1RM"); b.disabled = false; }
      break;
    case "pr-add": {
      const cid = b.dataset.cid, name = document.getElementById(`pr-new-name-${cid}`)?.value.trim(), cat = document.getElementById(`pr-new-cat-${cid}`)?.value;
      const val = document.getElementById(`pr-new-val-${cid}`)?.value.trim();
      if (!name) return toast("Type what the PR is for first.");
      if (!val || val.length > 20) return toast("Enter the PR, up to 20 characters.");
      b.disabled = true;
      try { await savePr(cid, name, cat, val); render(); toast(`${name} PR saved: ${val}.`); } catch (err) { fail(err, "PR"); b.disabled = false; }
      break;
    }
    case "ref-del":
      if (!confirm("Delete this reference rep?")) return;
      try { await api.deleteRef(b.dataset.path); ui.refs = ui.refs.filter((r) => r.path !== b.dataset.path); paintCompare(); }
      catch (err) { fail(err, "Delete"); }
      break;
    case "new-program": go(() => (ui.newProg = { name: "", weeks: "4" })); document.getElementById("np-name")?.focus(); break;
    case "np-cancel": go(() => (ui.newProg = null)); break;
    case "np-create":
    case "example-program":
      try {
        const n = ui.newProg, base = act === "example-program" ? exampleProgram() : { name: n.name.trim(), note: "", weeks: Array.from({ length: Math.min(52, Math.max(1, +n.weeks || 1)) }, () => ({ days: [] })) };
        ui.newProg = null;
        const row = await api.createProgram(base);
        D.programs.unshift(row);
        go(() => { ui.programId = row.id; ui.week = 0; ui.view = "program"; }); scrollTo(0, 0);
      } catch (err) { fail(err, "Program"); }
      break;
    case "open-program": go(() => { ui.programId = id; ui.week = 0; ui.view = "program"; }); scrollTo(0, 0); break;
    case "dup-week": progEdit(() => {
      const wi = +b.dataset.w, copy = structuredClone(p.weeks[wi]);
      copy.days.forEach((dd) => { dd.id = newId(); dd.exercises.forEach((x) => {
        x.id = newId(); if (x.note === W1_LINE) x.note = /%/.test(x.target) ? "" : "Increase load by 2.5-5kg from last week.";
        if (x.rows && x.metric === "% 1RM") applyRows(x, x.rows.map((r) => ({ ...r, val: bumpPct(r.val) }))); else x.target = bumpTarget(x.target);
      }); });
      p.weeks.splice(wi + 1, 0, copy);
      toast(`Copied to week ${wi + 2}. Percentages moved up 2.5% and calibration notes changed to adding load. Check each line.`);
    }); break;
    case "calls": openCalls(); break;
    case "call-month": openCalls(v); break;
    case "call-book": {
      const at = b.dataset.at, month = ui.callMonth, old = D.calls.find((c) => c.client_id === me.id && c.month === month);
      if (!confirm(old ? `Move your check-in call to ${fmtCall(at)}?` : `Book your check-in call for ${fmtCall(at)}?`)) return;
      b.disabled = true;
      try {
        if (old) { await api.cancelCall(old.id); D.calls = D.calls.filter((c) => c !== old); }
        D.calls.push(await api.bookCall(me.id, at));
        go(() => { ui.view = null; ui.tab = "today"; }); scrollTo(0, 0);
        toast("Booked. A calendar invite is on its way to your email.");
      } catch (err) {
        toast(/duplicate|unique|taken/i.test(err.message || "") ? "Someone just took that time. Pick another one." : `That didn't book: ${err.message || err}`);
        openCalls(month);
      }
      break;
    }
    case "call-block":
      try { const row = await api.bookCall(null, b.dataset.at); D.calls.push(row); ui.taken.add(iso(row.starts_at)); render(); }
      catch (err) { fail(err, "Blocking that time"); }
      break;
    case "call-unblock": case "call-cancel": {
      const r = D.calls.find((c) => c.id === id);
      if (!r) return;
      const own = r.client_id === me.id;
      if (own && new Date(r.starts_at) - Date.now() < 12 * 36e5) return toast("It's less than 12 hours away, so it can't be cancelled here. Message your coach.");
      if (act === "call-cancel" && !confirm(own ? `Cancel your check-in call on ${fmtCall(r.starts_at)}? You can book another time after.` : `Cancel ${profile(r.client_id)?.name || "this athlete"}'s call on ${fmtCall(r.starts_at)}? They get an email saying so.`)) return;
      try {
        await api.cancelCall(id); D.calls = D.calls.filter((c) => c !== r); ui.taken?.delete(iso(r.starts_at)); render();
        if (own) toast("Cancelled. A cancellation is on its way to your email.");
      }
      catch (err) { fail(err, "Cancelling"); }
      break;
    }
    case "call-ics": {
      const r = D.calls.find((c) => c.id === id);
      if (!r) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([icsFile(r.starts_at, `Tribe check-in call with ${coachFirst()}`, "Booked in Tribe Coach.", r.id)], { type: "text/calendar" }));
      a.download = "tribe-check-in-call.ics"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
      break;
    }
    case "add-week": progEdit(() => p.weeks.push({ days: [] })); break;
    case "clip-week": {
      const wi = +b.dataset.w;
      clip.set({ kind: "week", label: `Week ${wi + 1} of ${p.name}`, data: p.weeks[wi] }); render();
      toast(`Week ${wi + 1} copied. Open any program and tap Paste after.`); break;
    }
    case "clip-sess": copySessions([{ w: ui.week, day: wk.days[d] }]); break;
    case "clip-block": {
      const exs = wk.days[d].exercises, key = String(exs[e].block || "").trim().toUpperCase();
      const part = key ? exs.filter((x) => String(x.block || "").trim().toUpperCase() === key) : [exs[e]];
      const title = part[0].section || part.map((x) => x.name).filter(Boolean).join(" + ") || "exercise";
      clip.set({ kind: "block", label: `block ${key || ""} ${title}`.replace(/\s+/g, " ").trim(), data: part }); render();
      toast(`Copied ${part.length > 1 ? `${part.length} exercises` : "1 exercise"}. Open any session and tap Paste block.`); break;
    }
    case "clip-clear": clip.set(null); render(); break;
    case "paste-week": {
      const c = clip.get(); if (c?.kind !== "week") return;
      const wi = +b.dataset.w;
      progEdit(() => p.weeks.splice(wi + 1, 0, freshWeek(c.data)));
      toast(`Pasted as week ${wi + 2}.`); break;
    }
    case "paste-sess": {
      const items = clipSessions(); if (!items) return;
      const wi = +b.dataset.w, col = DAY_ORDER.indexOf(+b.dataset.dow); let n = 0, firstDay = null;
      for (const it of items) {
        const tw = wi + it.dw, tc = col + it.dc;
        if (!p.weeks[tw] || tc > 6) continue;
        const day = { ...freshDay(it.day), dow: DAY_ORDER[tc] }; p.weeks[tw].days.push(day); n++; firstDay ||= day;
      }
      ui.ctx = null;
      if (!n) { toast("Nothing pasted: that pattern runs past the end of the program."); render(); return; }
      if (ui.view === "session") go(() => { ui.week = wi; ui.sess = { w: wi, id: firstDay.id }; }); else render();
      saveProgramSoon(); toast(`Pasted ${n} session(s).${n < items.length ? ` ${items.length - n} ran past the end of the program and were left out.` : ""}`); break;
    }
    case "sel-clear": go(() => (ui.sel = null)); break;
    case "sel-copy": copySessions(selected(p)); go(() => (ui.sel = null)); break;
    case "sel-del": {
      const list = selected(p); if (!list.length) return;
      if (!confirm(`Are you sure you want to delete ${list.length} session(s)?`)) return;
      progEdit(() => { for (const it of list) { const ds = p.weeks[it.w].days; ds.splice(ds.indexOf(it.day), 1); } ui.sel = null; });
      toast(`Successfully deleted ${list.length} session(s).`); break;
    }
    case "sel-repeat": {
      const list = selected(p); if (!list.length) return;
      const minW = Math.min(...list.map((x) => x.w)), maxW = Math.max(...list.map((x) => x.w));
      go(() => (ui.repeat = { items: list, span: maxW - minW + 1, maxW })); break;
    }
    case "rp-cancel": go(() => (ui.repeat = null)); break;
    case "rp-apply": {
      const r = ui.repeat; if (!r) return; let n = 0;
      if (r.one) {
        const through = +document.getElementById("rp-through").value, dows = [...document.querySelectorAll("[data-rp-day]")].filter((x) => x.checked).map((x) => +x.dataset.rpDay);
        for (let w = r.one.w; w <= through; w++) for (const dow of dows) { if (w === r.one.w && dow === r.one.day.dow) continue; p.weeks[w].days.push({ ...freshDay(r.one.day), dow }); n++; }
      } else {
        const times = +document.getElementById("rp-times").value;
        for (let k = 1; k <= times; k++) for (const it of r.items) { const tw = it.w + k * r.span; if (p.weeks[tw]) { p.weeks[tw].days.push(freshDay(it.day)); n++; } }
      }
      progEdit(() => { ui.repeat = null; ui.sel = null; }); toast(n ? `Repeated: ${n} session(s) added.` : "Nothing to repeat. Tick at least one day."); break;
    }
    case "ctx-copy": { const k = ui.ctx; copySessions(p.weeks[k.w].days.filter((x) => x.dow === k.dow).map((day) => ({ w: k.w, day }))); go(() => (ui.ctx = null)); break; }
    case "ctx-del": {
      const k = ui.ctx, ds = p.weeks[k.w].days, list = ds.filter((x) => x.dow === k.dow);
      if (!list.length || !confirm(`Are you sure you want to delete ${list.length} session(s)?`)) { go(() => (ui.ctx = null)); return; }
      progEdit(() => { p.weeks[k.w].days = ds.filter((x) => !list.includes(x)); ui.ctx = null; }); toast(`Successfully deleted ${list.length} session(s).`); break;
    }
    case "pv-opts": go(() => (ui.pvOpts = !ui.pvOpts)); break;
    case "pv-ins": go(() => { ui.showIns = !ui.showIns; ui.pvOpts = false; }); break;
    case "pv-titles": go(() => { ui.showTitles = !ui.showTitles; ui.pvOpts = false; }); break;
    case "p-settings": go(() => (ui.pSettings = !ui.pSettings)); break;
    case "link": progEdit(() => {
      const exs = wk.days[d].exercises, joining = !linked(exs, e);
      toggleLink(exs, e);
      // Joined blocks keep the first block's heading, category and result, as in TrainHeroic.
      if (joining) { const [a, z] = groupsOf(exs).find(([a0, z0]) => e >= a0 && e <= z0); for (let i = a + 1; i <= z; i++) { exs[i].section = ""; exs[i].cat = ""; if (!isCircuit(exs[i])) exs[i].score = ""; } }
    }); break;
    case "paste-block": {
      const c = clip.get(); if (c?.kind !== "block") return;
      const exs = wk.days[d].exercises, letter = c.data[0].block ? nextBlock(exs) : "";
      progEdit(() => exs.push(...c.data.map((x) => ({ ...structuredClone(x), id: newId(), block: letter }))));
      toast(letter ? `Pasted as block ${letter}.` : "Pasted."); break;
    }
    case "del-week": {
      const wi = +b.dataset.w;
      if (p.weeks[wi].days.length && !confirm(`Delete week ${wi + 1} and its ${p.weeks[wi].days.length} sessions?`)) return;
      progEdit(() => p.weeks.splice(wi, 1)); break;
    }
    case "card-copy": case "card-dup": case "card-repeat": case "card-del": {
      const wi = +b.dataset.w, days = p.weeks[wi]?.days || [], x = days.find((y) => y.id === id);
      if (!x) return;
      const where = `Day ${dayNum(x.dow)}`;
      if (act === "card-copy") {
        copySessions([{ w: wi, day: x }]);
      } else if (act === "card-dup") {
        progEdit(() => days.splice(days.indexOf(x) + 1, 0, freshDay(x))); toast(`Duplicated on ${where}.`);
      } else if (act === "card-repeat") {
        go(() => (ui.repeat = { one: { w: wi, day: x } }));
      } else {
        if (!confirm("Are you sure you want to delete 1 session(s)?")) return;
        days.splice(days.indexOf(x), 1);
        if (ui.sess?.id === id) go(() => { ui.view = "program"; ui.sess = null; }); else render();
        saveProgramSoon();
      }
      break;
    }
    case "cal-month": {
      const f = parseYmd(ui.calMonth || today().slice(0, 8) + "01");
      go(() => { ui.calMonth = +v ? ymd(new Date(f.getFullYear(), f.getMonth() + +v, 1)) : null; }); break;
    }
    case "cal-pick": {
      const k = { scope: b.dataset.scope, pid: b.dataset.pid, w: +b.dataset.w, id, date: b.dataset.date }, same = ui.calPick?.scope === k.scope && ui.calPick?.w === k.w && ui.calPick?.id === k.id;
      go(() => (ui.calPick = same ? null : k));
      if (!same) document.querySelector(".mc-panel")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      break;
    }
    case "cal-close": go(() => (ui.calPick = null)); break;
    case "cal-edit": {
      const k = ui.calPick; if (!k) return;
      const back = { view: ui.view, teamId: ui.teamId, clientId: ui.clientId, clientTab: "profile", calPick: k };
      go(() => { ui.programId = k.pid; ui.week = k.w; ui.sess = { w: k.w, id: k.id }; ui.view = "session"; ui.calPick = null; ui.calBack = back; }); scrollTo(0, 0); break;
    }
    case "open-sess": go(() => { ui.week = +b.dataset.w; ui.sess = { w: +b.dataset.w, id }; ui.view = "session"; }); scrollTo(0, 0); break;
    case "sess-day": {
      const wi = +b.dataset.w, dw = +b.dataset.dow, first = p.weeks[wi].days.find((x) => x.dow === dw);
      go(() => { ui.week = wi; ui.sess = { w: wi, id: first?.id || null, dow: dw }; }); break;
    }
    case "sess-add": {
      const wi = +b.dataset.w, day = { id: newId(), name: "Tribe Build", dow: +b.dataset.dow, coachNote: "", exercises: [] };
      p.weeks[wi].days.push(day);
      go(() => { ui.week = wi; ui.sess = { w: wi, id: day.id }; ui.view = "session"; }); saveProgramSoon(); scrollTo(0, 0); break;
    }
    case "sess-dup": {
      const copy = structuredClone(wk.days[d]); copy.id = newId(); copy.exercises.forEach((x) => (x.id = newId()));
      wk.days.splice(d + 1, 0, copy);
      go(() => (ui.sess = { w: ui.week, id: copy.id })); saveProgramSoon(); toast("Duplicated. You're editing the copy."); break;
    }
    case "sess-del":
      if (!confirm("Are you sure you want to delete 1 session(s)?")) return;
      wk.days.splice(d, 1); go(() => { ui.view = "program"; ui.sess = null; }); saveProgramSoon(); break;
    case "row-add": progEdit(() => { const x = wk.days[d].exercises[e], rows = rowsOf(x).map((r) => ({ ...r })); rows.push({ ...rows[rows.length - 1] }); applyRows(x, rows); }); break;
    case "row-del": progEdit(() => { const x = wk.days[d].exercises[e], rows = rowsOf(x).map((r) => ({ ...r })); rows.splice(+b.dataset.r, 1); applyRows(x, rows); }); break;
    case "row-pop": progEdit(() => { const x = wk.days[d].exercises[e], rows = rowsOf(x).map((r) => ({ ...r })); if (rows.length > 1) rows.pop(); applyRows(x, rows); }); break;
    case "ex-add": {
      const exs = wk.days[d].exercises, x = { id: newId(), block: "~new", name: "", sets: 3, reps: "", target: "", cue: "", rest: "", note: "", metric: "kg", rows: [{ reps: "", val: "" }, { reps: "", val: "" }, { reps: "", val: "" }] };
      exs.push(x); relabel(exs); ui.focus = `x-name-${x.id}`; ui.pickOpen = true; render(); saveProgramSoon();
      document.getElementById(`ex-${x.id}`)?.scrollIntoView({ block: "center" }); break;
    }
    case "ex-del": progEdit(() => { const exs = wk.days[d].exercises; exs.splice(e, 1); relabel(exs); }); break;
    case "blk-del": {
      const exs = wk.days[d].exercises, [a, z] = groupsOf(exs).find(([a0, z0]) => e >= a0 && e <= z0);
      if (z > a && !confirm(`Delete this block and its ${z - a + 1} exercises?`)) return;
      progEdit(() => { exs.splice(a, z - a + 1); relabel(exs); }); break;
    }
    case "ex-up": case "ex-down": progEdit(() => moveEx(wk.days[d].exercises, e, act === "ex-up" ? -1 : 1)); break;
    case "del-program": go(() => (ui.confirmDelProgram = true)); break;
    case "del-program-no": go(() => (ui.confirmDelProgram = false)); break;
    case "del-program-yes":
      try { await api.deleteProgram(ui.programId); D.programs = D.programs.filter((x) => x.id !== ui.programId); D.profiles.forEach((c) => { if (c.program_id === ui.programId) c.program_id = null; }); D.teams.forEach((t) => { if (t.program_id === ui.programId) t.program_id = null; }); go(() => { ui.view = null; ui.confirmDelProgram = false; }); }
      catch (err) { fail(err, "Delete"); }
      break;
    case "approve": await patchProfile(id, { approved: true }, "Approved."); break;
    case "ath-go": go(() => { ui.clientId = id; ui.view = "client"; ui.clientTab = v; ui.chatRef = null; }); scrollTo(0, 0); break;
    case "bulk-unteam": await setTeams(null); break;
    case "open-client": go(() => { ui.clientId = id; ui.view = "client"; ui.clientTab = unread(id) ? "chat" : "profile"; ui.chatRef = null; }); scrollTo(0, 0); break;
    case "revoke": go(() => (ui.confirmRevoke = ui.clientId)); break;
    case "revoke-no": go(() => (ui.confirmRevoke = null)); break;
    case "revoke-yes": await patchProfile(ui.clientId, { approved: false }, "Access removed."); ui.view = null; ui.confirmRevoke = null; render(); break;
    case "open-log": go(() => { ui.logKey = { w: +b.dataset.w, id }; ui.view = "log"; }); scrollTo(0, 0); break;
    case "checkin": {
      const k = b.dataset.k, v = +b.dataset.v;
      b.closest(".seg").querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      await saveCheckin({ [k]: v });
      // Stays open for a note; it shows as one line next time the page draws.
      const head = b.closest(".checkin")?.querySelector(".row.spread");
      if (head && !head.querySelector(".chip")) head.insertAdjacentHTML("beforeend", '<span class="chip green">Sent to your coach</span>');
      ui.ckEdit = false;
      break;
    }
    case "board-mode": go(() => (ui.boardMode = { ...ui.boardMode, [b.dataset.tid]: v })); break;
    case "pr-all": go(() => { (ui.prAll ||= {})[b.dataset.cid] = !ui.prAll[b.dataset.cid]; }); if (!ui.prAll[b.dataset.cid]) document.querySelector(".prs")?.scrollIntoView(); break;
    case "ck-edit": go(() => (ui.ckEdit = true)); break;
    case "timer": openTimer(); break;
    case "timer-ex": { const e = logFor(ui.logKey)?.day.exercises.find((x) => x.id === b.dataset.ex); if (e) openTimer(presetFor([e.name, e.section, e.score, e.reps, e.note].join(" "))); break; }
    case "add-score": go(() => { (ui.scoreOpen ||= {})[b.dataset.ex] = true; }); document.getElementById(`score-${b.dataset.ex}`)?.focus(); break;
    case "tick": {
      const { l } = logFor(ui.logKey); const s = l.entries.find((x) => x.exId === b.dataset.ex).sets[+b.dataset.s];
      s.done = !s.done; render(); saveLogSoon(l);
      if (s.done) restAfter(b.dataset.ex);
      break;
    }
    case "finish-log": {
      const { l, day } = logFor(ui.logKey); l.done = true;
      const wins = scorePRs(l, day);
      const ok = await saveLogSoon(l, true);
      const prs = newPRs(l, clientLogs(me.id), nameOf, trackName);
      ui.boards = {}; ui.scores = {}; // fresh numbers next time a leaderboard shows
      if (ok === "sent") for (const w of wins) await savePr(me.id, w.name, w.cat, w.value).catch((err) => fail(err, "PR"));
      const said = [...prs.map((x) => x.kind === "heaviest" ? `${x.name} ${x.kg} kg x ${x.reps}` : `${x.name} est. 1RM ${x.e1rm} kg`), ...wins.map((w) => `${w.name} ${w.value}`)];
      go(() => (ui.view = null));
      toast(ok === "queued" ? "Saved on your phone. It sends when you're back online." : said.length ? `Session logged. New PR${said.length > 1 ? "s" : ""}: ${said.join(", ")}.` : "Session logged."); scrollTo(0, 0);
      break;
    }
    case "film": go(() => { ui.filmEx = b.dataset.ex; ui.tab = "videos"; ui.view = null; }); scrollTo(0, 0); break;
    case "upload": doUpload(); break;
    case "cleanup":
      try { const n = await api.cleanupVideos(D.videos); if (n) D = await api.loadAll(); render(); toast(n ? `Cleared ${n} old video file${n > 1 ? "s" : ""}. Feedback is kept.` : "Nothing old enough to clear."); }
      catch (err) { fail(err, "Clean-up"); }
      break;
  }
});

// Search box on the athlete table: hides rows in place so typing keeps focus.
function filterAth() {
  const q = (ui.athQ || "").trim().toLowerCase();
  document.querySelectorAll(".ath-row[data-q]").forEach((r) => (r.hidden = !!q && !r.dataset.q.includes(q)));
}
// Move the selected athletes into a team, or out of every team.
async function setTeams(teamId) {
  const ids = [...ui.athSel];
  try {
    const rows = await Promise.all(ids.map((id) => api.updateProfile(id, { team_id: teamId })));
    D.profiles = D.profiles.map((x) => rows.find((r) => r.id === x.id) || x);
    ui.athSel = new Set(); render();
    toast(teamId ? `${ids.length} added to ${D.teams.find((t) => t.id === teamId)?.name || "the team"}.` : `${ids.length} removed from their teams.`);
  } catch (err) { fail(err, "Teams"); }
}
async function patchProfile(id, patch, msg) {
  try { const row = await api.updateProfile(id, patch); D.profiles = D.profiles.map((x) => (x.id === id ? row : x)); render(); if (msg) toast(msg); }
  catch (e) { fail(e, "Client"); }
}

document.addEventListener("input", (ev) => {
  if (ev.target.id === "jump") return jumpTo(ev.target);
  const t = ev.target, a = t.dataset.input;
  if (t.id === "v-note") { ui.vnote = t.value; return; }
  if (t.id === "v-ex") { ui.filmEx = t.value; return; }
  if (t.id === "chat-body") { ui.chatDraft = t.value; return; }
  if (t.dataset.dr) return drInput(t);
  if (a === "lib-q") {
    const L = libState(ui.libTab || "programs"); L.q = t.value; L.page = 0; ui.libSel = new Set();
    debounce("lib-q", () => { const at = document.getElementById("lib-q")?.selectionStart; render(); const el = document.getElementById("lib-q"); if (el) { el.focus(); el.setSelectionRange(at ?? el.value.length, at ?? el.value.length); } }, 150);
    return;
  }
  if (a === "tpl-q") { ui.addTpl.q = t.value; document.getElementById("tpl-list").innerHTML = tplList(t.value); return; }
  if (!a) return;
  if (t.dataset.count) { const c = document.getElementById(t.dataset.count); if (c) c.textContent = `${t.value.length}/10000`; }
  const p = program(ui.programId), wk = p?.weeks[ui.week], d = +t.dataset.d, e = +t.dataset.e;
  switch (a) {
    case "feedback": ui.drafts[t.dataset.id] = { ...(ui.drafts[t.dataset.id] || { verdict: "" }), feedback: t.value }; return;
    case "np": {
      ui.newProg = { name: document.getElementById("np-name").value, weeks: document.getElementById("np-weeks").value };
      document.getElementById("np-count").textContent = `${ui.newProg.name.length}/75`;
      document.getElementById("np-go").disabled = !(ui.newProg.name.trim() && +ui.newProg.weeks >= 1); return;
    }
    case "p-name": p.name = t.value; break;
    case "p-note": p.note = t.value; break;
    case "d-name": wk.days[d].name = t.value; break;
    case "d-note": wk.days[d].coachNote = t.value; break;
    case "ex": {
      const x = wk.days[d].exercises[e], k = t.dataset.k;
      x[k] = k === "sets" ? Math.max(1, +t.value || 1) : k === "block" ? t.value.trim().toUpperCase() : t.value;
      if (k === "name") { pickList(t); const pv = document.getElementById("pv-" + x.id); if (pv) pv.previousElementSibling.textContent = t.value || "New exercise"; }
      const rx = document.getElementById("rx-" + x.id); if (rx) rx.textContent = rxSummary(x);
      if (k === "block") blockLabels(wk.days[d].exercises).forEach((lb, i) => { const el = document.getElementById("blk-" + wk.days[d].exercises[i].id); if (el) el.textContent = lb; });
      break;
    }
    case "row": {
      const x = wk.days[d].exercises[e], f = t.dataset.f, r = +t.dataset.r, rows = autofill(rowsOf(x).map((y) => ({ ...y })), r, f, t.value);
      applyRows(x, rows);
      rows.forEach((y, i) => { if (i > r) { const el = document.getElementById(`r-${x.id}-${i}-${f}`); if (el) el.value = y[f]; } });
      for (const id of ["rx-", "pv-"]) { const el = document.getElementById(id + x.id); if (el) el.textContent = rxSummary(x); }
      break;
    }
    case "ath-q": ui.athQ = t.value; filterAth(); return;
    case "c-goal": { const c = profile(ui.clientId); c.goal = t.value; debounce("goal", () => api.updateProfile(c.id, { goal: c.goal }).catch((err) => fail(err, "Goal"))); return; }
    case "result": { const { l } = logFor(ui.logKey); l.entries.find((x) => x.exId === t.dataset.ex).result = t.value.trim(); saveLogSoon(l); return; }
    case "set": { const { l } = logFor(ui.logKey); l.entries.find((x) => x.exId === t.dataset.ex).sets[+t.dataset.s][t.dataset.f] = t.value; saveLogSoon(l); return; }
    case "log-note": { const { l } = logFor(ui.logKey); l.note = t.value; saveLogSoon(l); return; }
  }
  saveProgramSoon();
});

document.addEventListener("change", async (ev) => {
  const t = ev.target;
  if (t.id === "vfile") { const f = t.files?.[0]; if (f) setFile(f); return; }
  if (t.id === "xl-file") { const f = t.files?.[0]; t.value = ""; if (f) { const bad = checkVideo(f); if (bad) return toast(bad); ui.demoFile = f; warmUp(); document.getElementById("xl-file-name").textContent = f.name; } return; }
  if (t.dataset.change === "cc") {
    const cfg = callCfg(), q = (id) => document.getElementById(id);
    const next = { ...cfg, on: q("cc-on").checked, start: q("cc-start").value || cfg.start, end: q("cc-end").value || cfg.end,
      window: Math.min(14, Math.max(1, +q("cc-window").value || 7)), days: [...document.querySelectorAll("[data-day]")].filter((x) => x.checked).map((x) => +x.dataset.day) };
    if (next.end <= next.start) { toast("The to time needs to be after the from time."); render(); return; }
    try { await api.saveCallCfg(next); D.callCfg = next; render(); toast("Saved."); } catch (err) { fail(err, "Your hours"); }
    return;
  }
  if (t.id === "quick-file") { const f = t.files?.[0]; t.value = ""; if (f) { if (bd) { bd.destroy(); bd = null; } go(() => { ui.quick = { url: URL.createObjectURL(f), name: f.name }; ui.view = "quick"; }); scrollTo(0, 0); } return; }
  if (t.id === "ref-file") { const f = t.files?.[0]; t.value = ""; if (f) { warmUp(); addRef(f); } return; }
  if (t.dataset.rerender) { drInput(t); render(); return; }
  if (t.id === "dr-tag" || t.id === "dr-vid") { if (t.value.trim() && [...(t.list?.options || [])].some((o) => o.value === t.value)) drAddTag(t, t.id === "dr-vid" ? "videos" : "tags"); return; }
  const a = t.dataset.change; if (!a) return;
  if (a === "lib-tag") { const L = libState(ui.libTab); L.tag = t.value; L.page = 0; ui.libSel = new Set(); render(); return; }
  if (a === "lib-sel") { const sel = (ui.libSel ||= new Set()); t.checked ? sel.add(t.dataset.id) : sel.delete(t.dataset.id); render(); return; }
  if (a === "lib-all") { const sel = (ui.libSel ||= new Set()); document.querySelectorAll('[data-change="lib-sel"]').forEach((x) => (t.checked ? sel.add(x.dataset.id) : sel.delete(x.dataset.id))); render(); return; }
  if (a === "dr-sets") { const d = ui.drawer.d, n = +t.value; d.rows = Array.from({ length: n }, (_, i) => d.rows[i] || { ...(d.rows[d.rows.length - 1] || { reps: "", val: "" }) }); render(); return; }
  if (a === "rx-apply") {
    const it = libItem(t.value), x = program(ui.programId).weeks[ui.week].days[+t.dataset.d].exercises[+t.dataset.e];
    if (!it || !it.data?.rows?.length) return;
    const { rows, metric } = applyRx(x, it.data); x.metric = metric; applyRows(x, rows); render(); saveProgramSoon(); toast(`${it.title} applied.`);
    return;
  }
  if (a === "score-ex") { ui.scoreEx = { ...ui.scoreEx, [t.dataset.tid]: t.value }; document.querySelector(`[data-scores="${t.dataset.tid}"]`).innerHTML = scoresBody(t.dataset.tid); return; }
  if (a === "board-ex") { ui.boardEx = { ...ui.boardEx, [t.dataset.tid]: t.value }; document.querySelector(`[data-board="${t.dataset.tid}"]`).innerHTML = boardBody(t.dataset.tid); return; }
  if (a === "t-stream") {
    // Only one team per stream: taking a stream moves it off the team that had it.
    const v = t.value || null, prev = D.teams.find((o) => o.stream === v && o.id !== ui.teamId);
    try {
      if (v && prev) { const r = await api.saveTeam(prev.id, { stream: null }); D.teams = D.teams.map((x) => (x.id === r.id ? r : x)); }
      const row = await api.saveTeam(ui.teamId, { stream: v }); D.teams = D.teams.map((x) => (x.id === row.id ? row : x));
      render(); toast(v ? `${streamOf(row).name} sign-ups now join ${row.name}.${prev ? ` ${prev.name} no longer takes them.` : ""}` : "This team no longer takes website sign-ups.");
    } catch (err) { fail(err, "Team"); render(); }
    return;
  }
  if (a === "t-board") {
    try { const row = await api.saveTeam(ui.teamId, { leaderboard: t.checked }); D.teams = D.teams.map((x) => (x.id === row.id ? row : x)); toast(t.checked ? "Athletes in this team can see the leaderboard." : "Leaderboard hidden from athletes."); }
    catch (err) { fail(err, "Team"); t.checked = !t.checked; }
    return;
  }
  if (a === "prog-ex") { ui.progEx = { ...ui.progEx, [t.dataset.cid]: t.value }; render(); return; }
  if (a === "ath-group") { ui.athGroup = t.value; ui.athSel = new Set(); render(); return; }
  if (a === "ath-sel") { t.checked ? ui.athSel.add(t.dataset.id) : ui.athSel.delete(t.dataset.id); render(); return; }
  if (a === "ath-all") { document.querySelectorAll('[data-change="ath-sel"]').forEach((x) => { if (!x.closest(".ath-row").hidden) t.checked ? ui.athSel.add(x.dataset.id) : ui.athSel.delete(x.dataset.id); }); render(); return; }
  if (a === "bulk-team") { if (t.value) await setTeams(t.value); return; }
  if (a === "metric") {
    const x = program(ui.programId).weeks[ui.week].days[+t.dataset.d].exercises[+t.dataset.e], rows = rowsOf(x).map((r) => ({ ...r }));
    const was = x.metric; x.metric = t.value;
    // Switching a column on picks up the number from the old target ("7 RPE"); switching it off keeps the summary as text.
    if (x.metric && !rows.some((r) => String(r.val).trim())) { const v = parseVal(x.target, x.metric); rows.forEach((r) => (r.val = v)); }
    if (!x.metric && was) x.target = rows.every((r) => r.val === rows[0].val) ? valText(rows[0].val, was) : "";
    applyRows(x, rows); render(); saveProgramSoon();
  }
  if (a === "cat" || a === "score") { const x = program(ui.programId).weeks[ui.week].days[+t.dataset.d].exercises[+t.dataset.e]; x[a] = t.value; render(); saveProgramSoon(); return; }
  if (a === "d-dow") { program(ui.programId).weeks[ui.week].days[+t.dataset.d].dow = +t.value; render(); saveProgramSoon(); }
  if (a === "c-prog") await patchProfile(ui.clientId, { program_id: t.value || null }, "Program assigned.");
  if (a === "lib-theme") {
    const theme = t.value.trim().slice(0, 40);
    try { const row = await api.setLibrary(t.dataset.id, theme ? { theme, keep: true } : { theme }); D.videos = D.videos.map((y) => (y.id === row.id ? row : y)); render(); }
    catch (err) { fail(err, "Theme"); }
  }
  if (a === "ck-note") { await saveCheckin({ note: t.value.trim().slice(0, 300) }); toast("Sent to your coach."); }
  if (a === "pr-kg") {
    const raw = t.value.trim(), kg = parseFloat(raw.replace(",", "."));
    if (raw && !(kg > 0 && kg < 1000)) return toast("Enter the 1RM in kg, e.g. 120.");
    try { await saveMax(t.dataset.cid, t.dataset.ex, raw ? kg : null); toast(raw ? `${t.dataset.ex} 1RM saved.` : `${t.dataset.ex} removed.`); } catch (err) { fail(err, "1RM"); }
  }
  if (a === "pr-val") {
    const val = t.value.trim(), kind = KINDS[t.dataset.kind] ? t.dataset.kind : "score";
    if (val && !validScore(kind, val)) return toast(`Enter ${KINDS[kind][3]}.`);
    try { await savePr(t.dataset.cid, t.dataset.name, t.dataset.cat, val); toast(val ? `${t.dataset.name} PR saved.` : `${t.dataset.name} removed.`); } catch (err) { fail(err, "PR"); }
  }
  if (a === "c-team") await patchProfile(ui.clientId, { team_id: t.value || null }, t.value ? "Added to team." : "Removed from team.");
  if (a === "t-member") await patchProfile(t.dataset.id, { team_id: t.checked ? ui.teamId : null }, t.checked ? "Added to team." : "Removed from team.");
  if (a === "t-name" || a === "t-prog" || a === "t-start") {
    const k = { "t-name": "name", "t-prog": "program_id", "t-start": "start_date" }[a], val = t.value.trim() || null;
    if (k === "name" && !val) return toast("Give the team a name.");
    try { const row = await api.saveTeam(ui.teamId, { [k]: val }); D.teams = D.teams.map((x) => (x.id === row.id ? row : x)); render(); toast("Team saved."); }
    catch (err) { fail(err, "Team"); }
  }
  if (a === "cmp-date") {
    const val = t.value, ref = t.dataset.ref, vid = t.dataset.vid, x = D.videos.find((y) => y.id === vid);
    const day = val ? fmtFilmed(parseYmd(val)) : x ? fmtFilmed(new Date(x.uploaded_at)) : "";
    bd?.setLabel(+t.dataset.i, ref ? [ref, day].filter(Boolean).join(", ") : day || "This video");
    if (vid && filmedReady()) {
      try { const row = await api.setLibrary(vid, { filmed_on: val || null }); D.videos = D.videos.map((x) => (x.id === row.id ? row : x)); toast(val ? `Saved as filmed ${day}.` : "Back to the upload date."); }
      catch (err) { fail(err, "Date"); }
    }
  }
  if (a === "c-start") await patchProfile(ui.clientId, { start_date: t.value || null }, "Start date saved.");
});

function setFile(f) {
  const bad = checkVideo(f);
  if (bad) return toast(bad);
  ui.file = f; warmUp(); render();
}
document.addEventListener("dragover", (ev) => { const z = ev.target.closest?.("#drop"); if (z) { ev.preventDefault(); z.classList.add("over"); } });
document.addEventListener("dragleave", (ev) => ev.target.closest?.("#drop")?.classList.remove("over"));
document.addEventListener("drop", (ev) => { const z = ev.target.closest?.("#drop"); if (!z) return; ev.preventDefault(); const f = ev.dataTransfer.files?.[0]; if (f) setFile(f); });

async function doUpload() {
  if (!ui.file || ui.busy) return;
  const exercise = document.getElementById("v-ex")?.value.trim(), note = document.getElementById("v-note")?.value.trim() || "";
  if (!exercise) { toast("Type which exercise this is first."); document.getElementById("v-ex")?.focus(); return; }
  ui.busy = true; ui.vnote = note; ui.filmEx = exercise; render();
  const btn = () => document.querySelector('[data-act="upload"]');
  try {
    const f = await prepareVideo(ui.file, (t) => { if (btn()) btn().textContent = t; });
    if (btn()) btn().textContent = "Uploading...";
    const row = await api.uploadVideo(me.id, f, { exercise, note, slot: today() });
    D.videos.unshift(row);
    ui.file = null; ui.vnote = ""; ui.filmEx = null;
    toast(`Sent. You'll get feedback here within ${FEEDBACK_HOURS} hours.`);
  } catch (e) { e.userFacing ? toast(e.message) : fail(e, "Your video"); }
  ui.busy = false; render();
}

if ("serviceWorker" in navigator && import.meta.env.PROD) navigator.serviceWorker.register("sw.js").catch(() => {});
boot();

/* ----- program builder: picker keys, set table keys, calendar selection box, drag to move, right-click ----- */
const pickInput = (el) => el?.closest?.(".xpick")?.querySelector("input[data-pick]");
document.addEventListener("focusin", (ev) => {
  const t = ev.target;
  if (t.matches?.("input[data-pick]")) { ui.pickAt = 0; pickList(t); }
  if (t.matches?.("table.sets.th input")) t.select();
});
document.addEventListener("focusout", (ev) => {
  const t = ev.target;
  if (t.matches?.("input[data-pick]")) setTimeout(() => { if (document.activeElement !== t) closePick(t); }, 120);
});
document.addEventListener("mousedown", (ev) => {
  const b = ev.target.closest?.("[data-pick-name],[data-pick-new],[data-pick-circuit],[data-pick-circ]");
  if (!b) return;
  ev.preventDefault();
  const input = pickInput(b);
  choosePick(input, b.dataset.pickNew ? "new" : b.dataset.pickCircuit ? "circuit" : b.dataset.pickCirc ? { circ: b.dataset.pickCirc } : b.dataset.pickName);
});
document.addEventListener("keydown", (ev) => {
  const t = ev.target;
  if (t.matches?.("input[data-pick]")) {
    const box = t.nextElementSibling, items = box ? [...box.querySelectorAll(".xl-item")] : [];
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault(); if (box.hidden) return pickList(t);
      ui.pickAt = Math.max(0, Math.min(items.length - 1, (ui.pickAt || 0) + (ev.key === "ArrowDown" ? 1 : -1)));
      items.forEach((x, i) => { x.classList.toggle("on", i === ui.pickAt); x.setAttribute("aria-selected", i === ui.pickAt); });
      items[ui.pickAt]?.scrollIntoView({ block: "nearest" });
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      const hit = !box.hidden && items[ui.pickAt || 0];
      choosePick(t, hit ? (hit.dataset.pickCirc ? { circ: hit.dataset.pickCirc } : hit.dataset.pickName) : "new");
    } else if (ev.key === "Escape") closePick(t);
    return;
  }
  // Set table: Enter goes down a row in the same column, like a spreadsheet.
  if (ev.key === "Enter" && t.matches?.("table.sets.th input")) {
    ev.preventDefault();
    const next = document.getElementById(t.id.replace(/-(\d+)-(reps|val)$/, (_, r, f) => `-${+r + 1}-${f}`));
    if (next) next.focus(); else t.blur();
  }
  if (ev.key === "Enter" && (t.id === "dr-tag" || t.id === "dr-vid")) { ev.preventDefault(); drAddTag(t, t.id === "dr-vid" ? "videos" : "tags"); return; }
  if (ev.key === "Escape" && (ui.sel?.size || ui.ctx || ui.repeat || ui.newProg || ui.drawer || ui.addTpl)) { ui.sel = null; ui.ctx = null; ui.repeat = null; ui.newProg = null; ui.drawer = null; ui.addTpl = null; ui.demoFile = null; render(); }
});
// Drag a box over empty calendar space to pick sessions; drag a session card to move it.
let rb = null;
document.addEventListener("pointerdown", (ev) => {
  const grid = ev.target.closest?.("#pgrid");
  if (!grid || ev.button !== 0 || ev.target.closest(".sess-box, button, a, input, select, details")) return;
  rb = { x: ev.clientX, y: ev.clientY, el: null };
});
document.addEventListener("pointermove", (ev) => {
  if (!rb) return;
  const dx = ev.clientX - rb.x, dy = ev.clientY - rb.y;
  if (!rb.el && Math.hypot(dx, dy) < 6) return;
  if (!rb.el) { rb.el = document.createElement("div"); rb.el.className = "th-rb"; document.body.append(rb.el); document.body.classList.add("noselect"); }
  Object.assign(rb.el.style, { left: Math.min(ev.clientX, rb.x) + "px", top: Math.min(ev.clientY, rb.y) + "px", width: Math.abs(dx) + "px", height: Math.abs(dy) + "px" });
});
document.addEventListener("pointerup", () => {
  if (!rb) return;
  const box = rb.el?.getBoundingClientRect(); rb.el?.remove(); document.body.classList.remove("noselect"); rb = null;
  if (!box) return;
  const hit = [...document.querySelectorAll("#pgrid .sess-box")].filter((c) => { const r = c.getBoundingClientRect(); return r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top; });
  ui.sel = new Set(hit.map((c) => `${c.dataset.w}:${c.dataset.id}`)); render();
});
document.addEventListener("dragstart", (ev) => {
  const c = ev.target.closest?.("#pgrid .sess-box"); if (!c) return;
  ui.drag = { w: +c.dataset.w, id: c.dataset.id }; ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", c.dataset.id);
});
document.addEventListener("dragover", (ev) => {
  const cell = ui.drag && ev.target.closest?.("#pgrid .pg-cell"); if (!cell) return;
  ev.preventDefault(); document.querySelectorAll(".pg-cell.over").forEach((x) => x !== cell && x.classList.remove("over")); cell.classList.add("over");
});
document.addEventListener("drop", (ev) => {
  const cell = ui.drag && ev.target.closest?.("#pgrid .pg-cell"); if (!cell) return;
  ev.preventDefault();
  const p = program(ui.programId), { w, id } = ui.drag, from = p.weeks[w].days, day = from.find((x) => x.id === id), tw = +cell.dataset.w, dow = +cell.dataset.dow;
  ui.drag = null;
  if (!day || (tw === w && dow === day.dow)) return render();
  from.splice(from.indexOf(day), 1); day.dow = dow; p.weeks[tw].days.push(day);
  render(); saveProgramSoon(); toast(`Moved to week ${tw + 1} day ${dayNum(dow)}.`);
});
document.addEventListener("dragend", () => { ui.drag = null; document.querySelectorAll(".pg-cell.over").forEach((x) => x.classList.remove("over")); });
document.addEventListener("contextmenu", (ev) => {
  const cell = ev.target.closest?.("#pgrid .pg-cell"); if (!cell) return;
  ev.preventDefault();
  ui.ctx = { w: +cell.dataset.w, dow: +cell.dataset.dow, x: Math.min(ev.clientX, innerWidth - 200), y: Math.min(ev.clientY, innerHeight - 150) }; render();
});
