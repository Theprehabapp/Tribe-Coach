// In-memory stand-in for src/api.js, used only by the UI smoke test (vite --mode fake).
import { exampleProgram } from "../../src/example.js";
export const configured = true;
export const MAX_VIDEO_MB = 200;
export const MAX_REVIEW_MIN = 10;
const role = new URLSearchParams(location.search).get("as") || "coach";
const coach = { id: "c", email: "coach@x", name: "Coach", role: "coach", approved: true, goal: "" };
const amy = { id: "a", email: "amy@x", name: "Amy", role: "client", approved: true, goal: "", program_id: null, start_date: "2026-09-28" };
const ben = { id: "b", email: "ben@x", name: "Ben", role: "client", approved: false, goal: "" };
const db = { subs: [{ user_id: "a", email: "amy@x", plan: "crossfit-coaching", status: "active", stripe_customer: "cus_x" }], profiles: [coach, amy, ben], programs: [], logs: [], videos: [], messages: [], exercises: [], maxes: [], teams: [{ id: "t1", name: "CrossFit Tribe", program_id: null, start_date: null, leaderboard: true, stream: "crossfit" }, { id: "t2", name: "Muscle Building", program_id: null, start_date: null, leaderboard: true, stream: null }], prs: [], prHistory: [], checkins: [], invites: [], calls: [], libItems: [] };
// ?lib=1: a small library like Alessio's TrainHeroic one (tags, a video, a circuit, a template, a prescription).
if (new URLSearchParams(location.search).get("lib")) {
  const ex = (name, extra = {}) => ({ id: "x-" + name.replace(/\W+/g, ""), name, demo_url: "", demo_path: null, cues: "", param1: "Reps", param2: "Weight (kg)", tags: [], swaps: [], ref_max: "", track_as: "", created_by: "Alessio Angelucci", ...extra });
  db.exercises.push(ex("Front Squat", { tags: ["Primary Lifts", "Squat", "Barbell"], demo_url: "https://youtu.be/x", cues: "Brace, sit between the hips, drive the floor away." }),
    ex("Box Jump", { tags: ["Plyometrics", "Box"], param2: "" }), ex("Paused Back Squat", { tags: ["Squat"], ref_max: "Back Squat", track_as: "" }),
    ex("Row Erg", { param1: "Calories (cal)", param2: "", tags: ["Conditioning"] }), ex("Strict Pull Up", { tags: ["Gymnastics", "Vertical Pulling"], swaps: ["Banded Pull Up", "Ring Row"] }),
    ...Array.from({ length: 120 }, (_, i) => ex(`Accessory ${String(i + 1).padStart(3, "0")}`)));
  db.libItems.push({ id: "li-c1", kind: "circuit", title: "Fran", tags: ["Conditioning"], data: { instructions: "21-15-9\nThrusters 43/30kg\nPull Ups", results: "Time", videos: ["Back Squat"] }, created_by: "Alessio Angelucci", created_at: "2026-03-02T00:00:00Z" },
    { id: "li-s1", kind: "session", title: "Lower Back Rehab W1D2 - Mobility", tags: [], data: { id: "tplday1", name: "Lower Back Rehab W1D2 - Mobility", coachNote: "Easy pace.", exercises: [{ id: "te1", block: "A", name: "Back Squat", sets: 3, reps: "5", target: "", metric: "kg", rows: [{ reps: "5", val: "60" }, { reps: "5", val: "60" }, { reps: "5", val: "60" }], cat: "Strength/Power", section: "Strength" }] }, created_by: "Alessio Angelucci", created_at: "2026-05-11T00:00:00Z" },
    { id: "li-r1", kind: "prescription", title: "5 x 3 @ 80%", tags: ["Strength"], data: { param1: "Reps", param2: "Weight (%)", rows: Array.from({ length: 5 }, () => ({ reps: "3", val: "80" })) }, created_by: "Alessio Angelucci", created_at: "2026-01-01T00:00:00Z" });
}
if (new URLSearchParams(location.search).get("seed")) {
  db.programs.push({ id: "p-seed", ...exampleProgram() }); amy.program_id = "p-seed";
  db.logs.push({ id: "l-seed", client_id: "a", program_id: "p-seed", week: 0, day_id: db.programs[0].weeks[0].days[0].id, date: "2026-09-28", done: true, note: "", entries: [] });
  db.exercises.push({ id: "x1", name: "Back Squat", demo_url: "", demo_path: "c/demo-back-squat--1.webm", cues: "Brace, sit between your heels." });
  db.maxes.push({ client_id: "a", exercise: "Back Squat", kg: 120, tested_on: "2026-10-01" });
  db.prs.push({ client_id: "a", name: "Fran", category: "benchmark", value: "2:41", scored_on: "2026-09-12" });
  db.prHistory.push({ client_id: "a", name: "Fran", category: "benchmark", value: "3:05", scored_on: "2026-06-01" }, { client_id: "a", name: "Fran", category: "benchmark", value: "2:41", scored_on: "2026-09-12" },
    { client_id: "a", name: "Back Squat", category: "lift", value: "120", scored_on: "2026-10-01" }, { client_id: "a", name: "Back Squat", category: "lift", value: "112.5", scored_on: "2026-07-01" });
  db.videos.push({ id: "v-seed2", client_id: "a", exercise: "Deadlift", note: "", slot: "2026-01-02", status: "waiting", verdict: "", feedback: "", uploaded_at: "2026-01-02T09:00:00Z", storage_path: "a/y.webm", review_path: null, clips: [] });
  db.videos.push({ id: "v-old", client_id: "a", exercise: "Back Squat", note: "", slot: "2025-12-01", status: "reviewed", verdict: "tweak", feedback: "Knees out.", uploaded_at: "2025-12-01T09:00:00Z", reviewed_at: "2025-12-02T09:00:00Z", storage_path: "a/z.webm", review_path: null, clips: [{ path: "a/r1.webm", label: "Bar path" }, { path: "a/r2.webm", label: "Bracing" }] });
  db.messages.push({ id: "m-seed", client_id: "a", sender_id: "a", body: "Should I go lighter next week?", video_id: "v-old", clip_path: null, created_at: "2025-12-03T09:00:00Z", read_at: null });
  db.videos.push({ id: "v-seed", client_id: "a", exercise: "Back Squat", note: "Set 3, does my back round?", slot: "2026-01-01", status: "waiting", verdict: "", feedback: "", uploaded_at: "2026-01-01T09:00:00Z", storage_path: "a/x.webm", review_path: null, clips: [] });
}
db.videos.forEach((v) => { v.filmed_on ??= null; });
// ?team=1: Amy follows the seeded program through a team instead of having it assigned directly.
if (new URLSearchParams(location.search).get("team") && db.programs.length) { db.teams.push({ id: "t-seed", name: "Morning Crew", program_id: "p-seed", start_date: "2026-09-28" }); amy.program_id = null; amy.start_date = null; amy.team_id = "t-seed"; }
// ?rows=1: this week's Back Squat is prescribed set by set off a %.
if (new URLSearchParams(location.search).get("rows") && db.programs.length) Object.assign(db.programs[0].weeks[2].days[0].exercises[0], { metric: "% 1RM", sets: 4, reps: "5,3,2,1", target: "", rows: [{ reps: "5", val: "80" }, { reps: "3", val: "85" }, { reps: "2", val: "90" }, { reps: "1", val: "95" }] });
// ?bench=1: every week's first session ends with Fran, a watts test and a max set of toes to bar.
if (new URLSearchParams(location.search).get("bench") && db.programs.length) db.programs[0].weeks.forEach((w, i) => w.days[0].exercises.push(
  { id: "fran" + i, block: "D", name: "Fran", sets: "1", reps: "21-15-9", target: "", cue: "", rest: "", note: "Thrusters 43 kg, pull ups" },
  { id: "row" + i, block: "E", name: "Row", sets: "3", reps: "1:00", target: "", cue: "", rest: "", note: "", score: "(FOR WATTS)", metric: "Watts", rows: [{ reps: "1:00", val: "300" }, { reps: "1:00", val: "300" }, { reps: "1:00", val: "300" }] },
  { id: "t2b" + i, block: "F", name: "Toes to Bar", sets: "1", reps: "Max unbroken", target: "", cue: "", rest: "", note: "" }));
// ?checkin=1: Amy checked in today (a bad night) and yesterday.
if (new URLSearchParams(location.search).get("checkin")) { const d = (n) => { const x = new Date(Date.now() - n * 864e5); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
  db.checkins.push({ client_id: "a", day: d(0), sleep: 2, soreness: 4, energy: 3, note: "Up with the baby" }, { client_id: "a", day: d(1), sleep: 4, soreness: 3, energy: 4, note: "" }); }
// ?hist=1: four weeks of Amy's squats and deadlifts, for the progress chart and PRs.
if (new URLSearchParams(location.search).get("hist")) [["2026-09-14", 100, 140], ["2026-09-21", 105, 145], ["2026-09-28", 102.5, 150], ["2026-10-05", 110, 150]].forEach(([date, sq, dl], i) =>
  db.logs.push({ id: "h" + i, client_id: "a", program_id: "gone", week: i, day_id: "x", date, done: true, note: "", entries: [
    { exId: "s", name: "Back Squat", sets: [{ reps: "5", kg: String(sq), rpe: "", done: true }, { reps: "5", kg: String(sq), rpe: "", done: true }] },
    { exId: "d", name: "Deadlift", sets: [{ reps: "3", kg: String(dl), rpe: "", done: true }] }] }));
// Check-in calls: Sydney hours on weekdays. ?calls=1 seeds two taken slots on the coming Thursday of the call week.
const callCfg = { on: true, days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00", tz: "Australia/Sydney", window: 7 };
if (new URLSearchParams(location.search).get("calls")) {
  const { callMonth, slotsFor } = await import("../../src/calls.js");
  const m = callMonth(callCfg), open = slotsFor(m, callCfg).filter((x) => new Date(x.at) > new Date());
  const day = open[Math.min(open.length - 1, 20)]?.ymd, pick = open.filter((x) => x.ymd === day);
  if (pick.length > 3) db.calls.push({ id: "k1", client_id: "z", starts_at: pick[2].at, month: m }, { id: "k2", client_id: null, starts_at: pick[3].at, month: m });
}
const meRow = role === "coach" ? coach : amy;
export const getSession = async () => (role === "none" ? null : { user: { id: meRow.id } });
export const onAuth = () => {};
export const signIn = async () => {};
export const signUp = async () => ({ session: null });
export const sendReset = async () => {};
export const setPassword = async () => {};
export const signOut = async () => {};
export const myProfile = async () => { if (window.__offline) throw new TypeError("Failed to fetch"); return meRow; };
export const loadAll = async () => ({ ...structuredClone(db), chatReady: true, clipsReady: !new URLSearchParams(location.search).get("noclips"), progReady: true, teamsReady: true, socialReady: true, prsReady: !new URLSearchParams(location.search).get("noprs"), checkinsReady: true, invitesReady: true, libReady: !new URLSearchParams(location.search).get("nolib"),
  callCfg: structuredClone(callCfg), callsReady: true, calls: structuredClone(role === "coach" ? db.calls : db.calls.filter((c) => c.client_id === meRow.id)) });
const listeners = [];
export const onMessage = (fn) => { listeners.push(fn); return () => {}; };
window.__incoming = (body, video_id = null) => { const m = { id: "m" + Math.random(), client_id: "a", sender_id: role === "coach" ? "a" : "c", body, video_id, clip_path: null, created_at: new Date().toISOString(), read_at: null }; db.messages.push(m); listeners.forEach((f) => f(structuredClone(m))); };
export const sendMessage = async (m) => { const row = { id: "m" + Math.random(), client_id: role === "coach" ? m.client_id : "a", sender_id: meRow.id, body: m.body || "", video_id: m.video_id || null, clip_path: m.clip_path || null, log_id: m.log_id || null, created_at: new Date().toISOString(), read_at: null }; db.messages.push(row); window.__sent = row; return structuredClone(row); };
export const markRead = async (cid) => { db.messages.forEach((m) => { if (m.client_id === cid && m.sender_id !== meRow.id) m.read_at ||= new Date().toISOString(); }); };
export const uploadChatClip = async (cid, blob) => { window.__clip = blob; return `${cid}/chat-1.webm`; };
export const setLibrary = async (id, patch) => { const v = db.videos.find((x) => x.id === id); Object.assign(v, patch); return structuredClone(v); };
export const updateProfile = async (id, patch) => Object.assign(db.profiles.find((p) => p.id === id), patch) && structuredClone(db.profiles.find((p) => p.id === id));
export const createProgram = async (p) => { const row = { id: "p" + db.programs.length, ...structuredClone(p) }; db.programs.push(row); return structuredClone(row); };
export const saveProgram = async () => {};
export const deleteProgram = async () => {};
export const saveLog = async (l) => { if (window.__offline) throw new TypeError("Failed to fetch"); (window.__saved ||= []).push(structuredClone(l)); return l; };
export const uploadVideo = async (uid, file, meta) => (window.__upload = file, { id: "v" + Date.now(), client_id: uid, exercise: meta.exercise, note: meta.note, slot: meta.slot, status: "waiting", verdict: "", feedback: "", uploaded_at: new Date().toISOString(), storage_path: "a/x.mp4" });
export const videoUrl = async () => "data:video/mp4;base64,";
export const reviewVideo = async (id, verdict, feedback) => { const v = db.videos.find((x) => x.id === id) || { id, client_id: "a", exercise: "Back Squat", uploaded_at: new Date().toISOString(), storage_path: "a/x.mp4" }; Object.assign(v, { status: "reviewed", verdict, feedback, reviewed_at: new Date().toISOString() }); return structuredClone(v); };
const refs = [];
export const listRefs = async () => structuredClone(refs);
export const uploadRef = async (cid, file, label) => { const r = { path: `c/ref-${refs.length}`, label }; refs.unshift(r); window.__ref = file; return r; };
export const deleteRef = async (path) => { refs.splice(refs.findIndex((r) => r.path === path), 1); };
export const cleanupVideos = async () => 0;
export const videoBlob = async () => (await fetch(new URL("./sample.webm", import.meta.url))).blob();
export const videoBlobUrl = async () => URL.createObjectURL(await (await fetch(new URL("./sample.webm", import.meta.url))).blob());
export const uploadBreakdown = async (v, blob) => { window.__breakdown = blob; return { ...v, review_path: "a/review.webm" }; };
export const addClip = async (v, blob, label) => { window.__breakdown = blob; const row = db.videos.find((x) => x.id === v.id); row.clips = [...(v.clips || []), { path: `a/review-${row.clips.length}.webm`, label }]; return structuredClone(row); };
export const deleteClip = async (v, path) => { const row = db.videos.find((x) => x.id === v.id); row.clips = row.clips.filter((c) => c.path !== path); return structuredClone(row); };
let pushKey = null;
export const pushPublicKey = async () => pushKey;
export const setPushKeys = async (pub, priv) => { pushKey = pub; window.__pushKeys = { pub, priv }; };
export const savePushSub = async (e, p, a) => { window.__pushSub = { e, p, a }; };
export const deletePushSub = async () => { window.__pushSub = null; };
export const loadMessages = async () => structuredClone(db.messages);
export const saveExercise = async (x) => { const row = { demo_url: "", demo_path: null, cues: "", ...structuredClone(x), id: x.id || "x" + Math.random() }; db.exercises = [...db.exercises.filter((y) => y.id !== row.id), row]; window.__exercise = row; return structuredClone(row); };
export const deleteExercises = async (ids) => { db.exercises = db.exercises.filter((y) => !ids.includes(y.id)); };
export const saveLibItem = async (it) => { const row = { tags: [], data: {}, created_by: "", ...structuredClone(it), id: it.id || "li" + Math.random(), created_at: db.libItems.find((y) => y.id === it.id)?.created_at || new Date().toISOString() }; db.libItems = [...db.libItems.filter((y) => y.id !== row.id), row]; window.__lib = row; return structuredClone(row); };
export const deleteLibItems = async (ids) => { db.libItems = db.libItems.filter((y) => !ids.includes(y.id)); };
export const deleteExercise = async (x) => { db.exercises = db.exercises.filter((y) => y.id !== x.id); };
export const uploadDemo = async (cid, file, name) => { window.__demo = file; return `${cid}/demo-${name}--1.webm`; };
export const removeFile = async () => {};
const TODAY = "2026-10-20";
const notePr = (person, name, category, val) => { db.prHistory = db.prHistory.filter((x) => !(x.client_id === person && x.name.toLowerCase() === name.toLowerCase() && x.scored_on === TODAY)); if (val != null) db.prHistory.push({ client_id: person, name, category, value: String(val), scored_on: TODAY }); };
export const prHistory = async (person) => structuredClone(db.prHistory.filter((x) => x.client_id === person));
export const saveCheckin = async (c) => { db.checkins = db.checkins.filter((x) => !(x.client_id === c.client_id && x.day === c.day)); db.checkins.unshift(structuredClone(c)); window.__checkin = structuredClone(c); return structuredClone(c); };
export const setPr = async (person, name, category, val) => { db.prs = db.prs.filter((r) => !(r.client_id === person && r.name.toLowerCase() === name.toLowerCase())); if (val) db.prs.push({ client_id: person, name, category, value: val, scored_on: TODAY }); notePr(person, name, category, val || null); window.__pr = { person, name, category, val }; return structuredClone(db.prs.filter((r) => r.client_id === person)); };
export const setMax = async (person, ex, kg) => { db.maxes = db.maxes.filter((m) => !(m.client_id === person && m.exercise.toLowerCase() === ex.toLowerCase())); if (kg != null) db.maxes.push({ client_id: person, exercise: ex, kg, tested_on: "2026-10-16" }); notePr(person, ex, "lift", kg); window.__max = { person, ex, kg }; return structuredClone(db.maxes.filter((m) => m.client_id === person)); };
export const createTeam = async (t) => { const row = { id: "t" + db.teams.length, program_id: null, start_date: null, ...structuredClone(t) }; db.teams.push(row); return structuredClone(row); };
export const saveTeam = async (id, patch) => { const row = db.teams.find((t) => t.id === id); Object.assign(row, patch); window.__team = structuredClone(row); return structuredClone(row); };
export const deleteTeam = async (id) => { db.teams = db.teams.filter((t) => t.id !== id); db.invites = db.invites.filter((i) => i.team_id !== id); };
export const inviteToTeam = async (team_id, emails) => {
  for (const email of emails) {
    const p = db.profiles.find((x) => x.role === "client" && x.email.toLowerCase() === email);
    if (p) { p.team_id = team_id; p.approved = true; continue; }
    db.invites = db.invites.filter((i) => i.email !== email).concat({ email, team_id });
  }
  return structuredClone({ profiles: db.profiles, invites: db.invites });
};
export const uninvite = async (email) => { db.invites = db.invites.filter((i) => i.email !== email); };
// Same shape as team_board(): best set per athlete per lift, from the fake logs plus two teammates.
export const teamBoard = async (team) => {
  const mates = [{ client_id: "m1", athlete: "Jack", exercise: "Back Squat", e1rm: 140, kg: 120, reps: 5, day: "2026-10-04" }, { client_id: "m2", athlete: "Issy", exercise: "Back Squat", e1rm: 100, kg: 90, reps: 3, day: "2026-10-03" }, { client_id: "m1", athlete: "Jack", exercise: "Deadlift", e1rm: 190, kg: 180, reps: 2, day: "2026-10-04" }];
  const amyBest = {}; db.logs.filter((l) => l.client_id === "a" && l.done).forEach((l) => l.entries.forEach((en) => en.sets.forEach((st) => { const kg = +st.kg, r = +st.reps; if (!(kg > 0 && r > 0 && r <= 12)) return; const e = r === 1 ? kg : Math.round(kg * (1 + r / 30) * 10) / 10; if (!amyBest[en.name] || e > amyBest[en.name].e1rm) amyBest[en.name] = { client_id: "a", athlete: "Amy", exercise: en.name, e1rm: e, kg, reps: r, day: l.date }; })));
  window.__board = team; return [...mates, ...Object.values(amyBest)];
};

// Same shape as team_scores(): every scored block of the team. ?noscores=1 acts like 0020 isn't run yet.
export const teamScores = async (team) => {
  if (new URLSearchParams(location.search).get("noscores")) throw new Error("Could not find the function public.team_scores(team) in the schema cache");
  window.__scores = team;
  return [{ client_id: "m1", athlete: "Jack", workout: "Fran", score: "(FOR TIME)", result: "3:12", day: "2026-11-04" }, { client_id: "m2", athlete: "Issy", workout: "Fran", score: "(FOR TIME)", result: "2:58", day: "2026-11-04" },
    { client_id: "a", athlete: "Amy", workout: "Fran", score: "(FOR TIME)", result: "4:05", day: "2026-11-04" }, { client_id: "m3", athlete: "Tom", workout: "Fran", score: "(FOR TIME)", result: "3:12", day: "2026-11-04" },
    { client_id: "m1", athlete: "Jack", workout: "12 Minute AMRAP", score: "(FOR ROUNDS + REPS)", result: "6+4", day: "2026-11-06" }, { client_id: "a", athlete: "Amy", workout: "12 Minute AMRAP", score: "(FOR ROUNDS + REPS)", result: "7+1", day: "2026-11-06" },
    { client_id: "m2", athlete: "Issy", workout: "Row Erg", score: "(FOR CALORIES)", result: "42", day: "2026-11-02" }];
};
export const bookCall = async (client_id, starts_at) => { if (db.calls.some((c) => c.starts_at === starts_at)) throw new Error("taken");
  const { monthOf } = await import("../../src/calls.js"); const row = { id: "k" + Date.now(), client_id, starts_at, month: monthOf(starts_at, callCfg) }; db.calls.push(row); return structuredClone(row); };
export const cancelCall = async (id) => { db.calls = db.calls.filter((c) => c.id !== id); };
export const takenCalls = async (month) => db.calls.filter((c) => c.month === month).map((c) => c.starts_at);
export const saveCallCfg = async (cfg) => { Object.assign(callCfg, cfg); window.__callCfg = structuredClone(cfg); };
// Payments: the fake never leaves the page.
export const startCheckout = async () => "/join?paid=1";
export const billingPortal = async () => "/";
