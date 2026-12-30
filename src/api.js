// Everything that talks to Supabase. The UI never calls supabase directly.
import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const configured = Boolean(url && key);
export const sb = configured ? createClient(url, key) : null;

const BUCKET = "videos";
export const MAX_VIDEO_MB = 200;
export const MAX_REVIEW_MIN = 10; // breakdown recording length; ~12 MB a minute, so well under MAX_VIDEO_MB

function check({ data, error }) {
  if (error) throw error;
  return data;
}

/* ---------- auth ---------- */
export const getSession = async () => (await sb.auth.getSession()).data.session;
export const onAuth = (fn) => sb.auth.onAuthStateChange((event, session) => fn(session, event));
const home = () => location.origin + location.pathname;
export const signIn = (email, password) => sb.auth.signInWithPassword({ email, password }).then(check);
// Returns { session } straight away when Supabase doesn't require email confirmation, otherwise { session: null }.
// `redirect` is where the confirm-email link lands: the app itself by default, also when signing up from /join.
export const signUp = (email, password, name, redirect = location.origin + "/") =>
  sb.auth.signUp({ email, password, options: { emailRedirectTo: redirect, data: name ? { name } : undefined } }).then(check);
export const sendReset = (email) => sb.auth.resetPasswordForEmail(email, { redirectTo: home() }).then(check);
export const setPassword = (password) => sb.auth.updateUser({ password }).then(check);
export const signOut = () => sb.auth.signOut();

/* ---------- payments (Stripe, through worker/stripe.js) ---------- */
async function worker(path, body) {
  const token = (await getSession())?.access_token;
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body || {}) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(out.error || "Something went wrong. Try again in a minute."), { code: out.code, status: r.status });
  return out;
}
// Opens Stripe's checkout for a plan. Signed-in people are known from their session; someone who has just
// signed up (and hasn't confirmed their email yet) is matched by the email they signed up with.
export const startCheckout = (plan, email) => worker("/api/checkout", { plan, email }).then((r) => r.url);
// Stripe's own page for cancelling, changing card and receipts.
export const billingPortal = () => worker("/api/billing-portal").then((r) => r.url);

/* ---------- loading ---------- */
// Supabase returns at most 1,000 rows per request, so big tables are read in pages until a short page comes back.
// make() builds a fresh, fully ordered query each time (ties broken by a unique column so pages don't overlap).
export async function every(make) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const rows = check(await make().range(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}
export async function myProfile(uid) {
  return check(await sb.from("profiles").select("*").eq("id", uid).maybeSingle());
}

// RLS decides what comes back: the coach gets everyone, a client gets their own rows and assigned program.
export async function loadAll() {
  const [profiles, programs, logs, videos, messages, exercises, maxes, teams, social, prs, prHistory, checkins, invites, callSettings, calls, libItems, subs] = await Promise.all([
    every(() => sb.from("profiles").select("*").order("created_at").order("id")),
    every(() => sb.from("programs").select("*").order("created_at", { ascending: false }).order("id")),
    every(() => sb.from("logs").select("*").order("date", { ascending: false }).order("id")),
    every(() => sb.from("videos").select("*").order("uploaded_at", { ascending: false }).order("id")),
    // Chat arrived with migration 0004. Until it's run, the rest of the app keeps working without it.
    every(() => sb.from("messages").select("*").order("created_at").order("id")).catch(() => null),
    // Exercise library and 1RMs arrived with migration 0008.
    every(() => sb.from("exercises").select("*").order("name").order("id")).catch(() => null),
    every(() => sb.from("maxes").select("*").order("exercise").order("client_id")).catch(() => null),
    // Teams arrived with migration 0009.
    sb.from("teams").select("*").order("name").then(check).catch(() => null),
    // Leaderboards and session comments arrived with migration 0010.
    sb.from("messages").select("log_id").limit(1).then(check).then(() => true, () => false),
    // Gymnastics and benchmark PRs arrived with migration 0011.
    every(() => sb.from("prs").select("*").order("name").order("client_id")).catch(() => null),
    every(() => sb.from("pr_history").select("*").order("client_id").order("name").order("scored_on")).catch(() => null),
    // Daily check-ins arrived with migration 0012. The last 4 weeks are plenty.
    sb.from("checkins").select("*").gte("day", new Date(Date.now() - 28 * 864e5).toISOString().slice(0, 10)).order("day", { ascending: false }).then(check).catch(() => null),
    // Team invites by email arrived with migration 0014.
    every(() => sb.from("team_invites").select("*").order("email")).catch(() => null),
    // Monthly check-in calls arrived with migration 0016. A client gets only their own bookings.
    sb.from("settings").select("calls").eq("id", 1).maybeSingle().then(check).catch(() => null),
    sb.from("calls").select("*").order("starts_at").then(check).catch(() => null),
    // Session templates, circuits and prescriptions arrived with migration 0019.
    every(() => sb.from("library_items").select("*").order("title").order("id")).catch(() => null),
    // Paid plans from /join arrived with migration 0021. A client gets only their own row.
    every(() => sb.from("subscriptions").select("*").order("user_id")).catch(() => null),
  ]);
  // Labelled breakdown clips arrived with migration 0006; until it's run, one breakdown per video as before.
  return { profiles, programs, logs, videos, messages: messages || [], chatReady: !!messages, clipsReady: videos.some((v) => "clips" in v),
    exercises: exercises || [], maxes: maxes || [], progReady: !!exercises && !!maxes,
    teams: teams || [], teamsReady: !!teams, socialReady: social, prs: prs || [], prHistory: prHistory || [], prsReady: !!prs && !!prHistory, checkins: checkins || [], checkinsReady: !!checkins, invites: invites || [], invitesReady: !!invites,
    callCfg: callSettings?.calls || null, calls: calls || [], callsReady: !!calls && !!callSettings?.calls,
    subs: subs || [],
    libItems: libItems || [], libReady: !!libItems && (exercises || []).every((x) => "tags" in x) };
}

/* ---------- check-in calls ---------- */
export const bookCall = (client_id, starts_at) => sb.from("calls").insert({ client_id, starts_at }).select().single().then(check);
export const cancelCall = (id) => sb.from("calls").delete().eq("id", id).then(check);
export const takenCalls = (month) => sb.rpc("taken_calls", { for_month: month }).then(check);
export const saveCallCfg = (calls) => sb.from("settings").update({ calls }).eq("id", 1).then(check);

/* ---------- profiles ---------- */
export const updateProfile = (id, patch) => sb.from("profiles").update(patch).eq("id", id).select().single().then(check);

/* ---------- programs ---------- */
export const createProgram = (p) => sb.from("programs").insert(p).select().single().then(check);
export const saveProgram = (p) =>
  sb.from("programs").update({ name: p.name, note: p.note, weeks: p.weeks, updated_at: new Date().toISOString() }).eq("id", p.id).then(check);
export const deleteProgram = (id) => sb.from("programs").delete().eq("id", id).then(check);

/* ---------- teams ---------- */
export const createTeam = (t) => sb.from("teams").insert(t).select().single().then(check);
export const saveTeam = (id, patch) => sb.from("teams").update(patch).eq("id", id).select().single().then(check);
export const deleteTeam = (id) => sb.from("teams").delete().eq("id", id).then(check);
// Emails with an account join the team at once; the rest wait as invites (migration 0014). Returns the fresh lists.
export async function inviteToTeam(team_id, emails) {
  await sb.from("team_invites").upsert(emails.map((email) => ({ email, team_id })), { onConflict: "email" }).then(check);
  const [profiles, invites] = await Promise.all([sb.from("profiles").select("*").order("created_at").then(check), sb.from("team_invites").select("*").order("email").then(check)]);
  return { profiles, invites };
}
export const uninvite = (email) => sb.from("team_invites").delete().eq("email", email).then(check);

/* ---------- logs ---------- */
export const saveLog = (l) =>
  sb.from("logs")
    .upsert({ id: l.id, client_id: l.client_id, program_id: l.program_id, week: l.week, day_id: l.day_id, date: l.date, done: l.done, note: l.note, entries: l.entries, updated_at: new Date().toISOString() })
    .select().single().then(check);

/* ---------- videos ---------- */
export async function uploadVideo(uid, file, meta) {
  const ext = (file.name.split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "") || "mp4";
  const path = `${uid}/${crypto.randomUUID()}.${ext}`;
  const type = file.type || (ext === "mov" ? "video/quicktime" : "video/mp4");
  check(await sb.storage.from(BUCKET).upload(path, file, { contentType: type, upsert: false }));
  try {
    return check(await sb.from("videos").insert({ client_id: uid, exercise: meta.exercise, note: meta.note, slot: meta.slot, storage_path: path }).select().single());
  } catch (e) {
    await sb.storage.from(BUCKET).remove([path]); // don't leave an orphan file behind
    throw e;
  }
}

// Coach's breakdown recording, stored in the client's folder so the client can play it back.
export async function uploadBreakdown(video, blob) {
  const type = (blob.type || "video/mp4").split(";")[0];
  const path = `${video.client_id}/review-${crypto.randomUUID()}.${type === "video/webm" ? "webm" : "mp4"}`;
  check(await sb.storage.from(BUCKET).upload(path, blob, { contentType: type, upsert: false }));
  try {
    const row = check(await sb.from("videos").update({ review_path: path }).eq("id", video.id).select().single());
    if (video.review_path) await sb.storage.from(BUCKET).remove([video.review_path]); // replaced an earlier take
    return row;
  } catch (e) {
    await sb.storage.from(BUCKET).remove([path]);
    throw e;
  }
}

// The breakdown tool draws video frames onto a canvas, so it needs a same-origin copy of the file.
export async function videoBlobUrl(path) {
  return URL.createObjectURL(await videoBlob(path));
}
export async function videoBlob(path) {
  return check(await sb.storage.from(BUCKET).download(path));
}

const urlCache = new Map();
export async function videoUrl(path) {
  const hit = urlCache.get(path);
  if (hit && hit.exp > Date.now()) return hit.url;
  const { signedUrl } = check(await sb.storage.from(BUCKET).createSignedUrl(path, 3600));
  urlCache.set(path, { url: signedUrl, exp: Date.now() + 50 * 60 * 1000 });
  return signedUrl;
}

/* ---------- coach reference clips (for side-by-side compare) ----------
   Kept in the coach's own folder as ref-<label>--<id>.<ext>. The label lives in the file name, so no table is needed. */
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "reference";
const unslug = (s) => s.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
export async function listRefs(coachId) {
  const files = check(await sb.storage.from(BUCKET).list(coachId, { limit: 1000, sortBy: { column: "created_at", order: "desc" } }));
  return files.filter((f) => f.name.startsWith("ref-")).map((f) => ({ path: `${coachId}/${f.name}`, label: unslug(f.name.slice(4).split("--")[0]) }));
}
export async function uploadRef(coachId, file, label) {
  const type = (file.type || "video/mp4").split(";")[0];
  const ext = type === "video/webm" ? "webm" : type === "video/quicktime" ? "mov" : "mp4";
  const path = `${coachId}/ref-${slug(label)}--${crypto.randomUUID().slice(0, 8)}.${ext}`;
  check(await sb.storage.from(BUCKET).upload(path, file, { contentType: type, upsert: false }));
  return { path, label: unslug(slug(label)) };
}
export const deleteRef = async (path) => check(await sb.storage.from(BUCKET).remove([path]));

/* ---------- exercise library and 1RMs ---------- */
// The TrainHeroic-style fields (migration 0019) are sent only when the row has them, so an older database still saves.
const EX_EXTRA = ["param1", "param2", "tags", "swaps", "ref_max", "track_as", "created_by"];
export const saveExercise = (x) => {
  const row = { name: x.name, demo_url: x.demo_url || "", demo_path: x.demo_path || null, cues: x.cues || "" };
  for (const k of EX_EXTRA) if (x[k] !== undefined) row[k] = x[k];
  return (x.id ? sb.from("exercises").update(row).eq("id", x.id) : sb.from("exercises").insert(row)).select().single().then(check);
};
export const deleteExercises = (ids) => sb.from("exercises").delete().in("id", ids).then(check);

/* ---------- library: session templates, circuits, prescriptions ---------- */
export const saveLibItem = (it) => {
  const row = { kind: it.kind, title: it.title, tags: it.tags || [], data: it.data || {}, created_by: it.created_by || "", updated_at: new Date().toISOString() };
  return (it.id ? sb.from("library_items").update(row).eq("id", it.id) : sb.from("library_items").insert(row)).select().single().then(check);
};
export const deleteLibItems = (ids) => sb.from("library_items").delete().in("id", ids).then(check);
export async function deleteExercise(x) {
  check(await sb.from("exercises").delete().eq("id", x.id));
  if (x.demo_path) await sb.storage.from(BUCKET).remove([x.demo_path]);
}
// Uploaded demos live in the coach's folder as demo-...; athletes may read only those files.
export async function uploadDemo(coachId, file, name) {
  const type = (file.type || "video/mp4").split(";")[0];
  const ext = type === "video/webm" ? "webm" : type === "video/quicktime" ? "mov" : "mp4";
  const path = `${coachId}/demo-${slug(name)}--${crypto.randomUUID().slice(0, 8)}.${ext}`;
  check(await sb.storage.from(BUCKET).upload(path, file, { contentType: type, upsert: false }));
  return path;
}
export const removeFile = (path) => sb.storage.from(BUCKET).remove([path]).then(check);
// kg null removes it. Returns the athlete's 1RMs afterwards.
export async function setMax(person, exercise, kg) {
  check(await sb.rpc("set_max", { person, ex: exercise, max_kg: kg }));
  return check(await sb.from("maxes").select("*").eq("client_id", person).order("exercise"));
}

// val "" removes it. Returns the athlete's PRs afterwards.
export async function setPr(person, name, category, val) {
  check(await sb.rpc("set_pr", { person, pr_name: name, cat: category, val }));
  return check(await sb.from("prs").select("*").eq("client_id", person).order("name"));
}

export const prHistory = (person) => sb.from("pr_history").select("*").eq("client_id", person).then(check);

/* ---------- daily check-in ---------- */
export const saveCheckin = (c) =>
  sb.from("checkins").upsert({ client_id: c.client_id, day: c.day, sleep: c.sleep, soreness: c.soreness, energy: c.energy, note: c.note, updated_at: new Date().toISOString() })
    .select().single().then(check);

/* ---------- chat ---------- */
export const loadMessages = () => sb.from("messages").select("*").order("created_at").then(check);
export const sendMessage = (m) =>
  sb.from("messages").insert({ client_id: m.client_id, body: m.body || "", video_id: m.video_id || null, clip_path: m.clip_path || null, ...(m.log_id ? { log_id: m.log_id } : {}) }).select().single().then(check);
// Each team member's best set per lift (migration 0010).
export const teamBoard = (team) => sb.rpc("team_board", { team }).then(check);
export const markRead = (clientId) => sb.rpc("mark_read", { thread: clientId }).then(check);
// Calls fn with each new message this person is allowed to see, as it's posted.
export function onMessage(fn) {
  const ch = sb.channel("messages").on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, (p) => fn(p.new)).subscribe();
  return () => sb.removeChannel(ch);
}
// A breakdown recorded from the library goes to the athlete's chat as a clip in their folder.
export async function uploadChatClip(clientId, blob) {
  const type = (blob.type || "video/mp4").split(";")[0];
  const path = `${clientId}/chat-${crypto.randomUUID()}.${type === "video/webm" ? "webm" : "mp4"}`;
  check(await sb.storage.from(BUCKET).upload(path, blob, { contentType: type, upsert: false }));
  return path;
}

/* ---------- phone notifications ---------- */
export const pushPublicKey = async () => check(await sb.from("settings").select("push_public_key").eq("id", 1).maybeSingle())?.push_public_key || null;
export const setPushKeys = (public_key, private_key) => sb.rpc("set_push_keys", { public_key, private_key }).then(check);
export const savePushSub = (sub_endpoint, sub_p256dh, sub_auth) => sb.rpc("save_push_sub", { sub_endpoint, sub_p256dh, sub_auth }).then(check);
export const deletePushSub = (sub_endpoint) => sb.rpc("delete_push_sub", { sub_endpoint }).then(check);

/* ---------- library ---------- */
// One labelled breakdown clip, added after any already on the video.
export async function addClip(video, blob, label) {
  const type = (blob.type || "video/mp4").split(";")[0];
  const path = `${video.client_id}/review-${crypto.randomUUID()}.${type === "video/webm" ? "webm" : "mp4"}`;
  check(await sb.storage.from(BUCKET).upload(path, blob, { contentType: type, upsert: false }));
  try {
    return check(await sb.from("videos").update({ clips: [...(video.clips || []), { path, label }] }).eq("id", video.id).select().single());
  } catch (e) {
    await sb.storage.from(BUCKET).remove([path]);
    throw e;
  }
}
export async function deleteClip(video, path) {
  const row = path === video.review_path
    ? check(await sb.from("videos").update({ review_path: null }).eq("id", video.id).select().single())
    : check(await sb.from("videos").update({ clips: (video.clips || []).filter((c) => c.path !== path) }).eq("id", video.id).select().single());
  await sb.storage.from(BUCKET).remove([path]);
  return row;
}

export const setLibrary = (id, patch) => sb.from("videos").update(patch).eq("id", id).select().single().then(check);

export const reviewVideo = (id, verdict, feedback) =>
  sb.from("videos").update({ verdict, feedback, status: "reviewed", reviewed_at: new Date().toISOString() }).eq("id", id).select().single().then(check);

// Coach deletes a video for good: its files (client video, breakdowns) and the row. Chat messages keep their text.
export async function deleteVideo(v) {
  const files = [v.storage_path, v.review_path, ...(v.clips || []).map((c) => c.path)].filter(Boolean);
  check(await sb.from("videos").delete().eq("id", v.id));
  if (files.length) await sb.storage.from(BUCKET).remove(files); // row is gone either way; a leftover file is harmless
}

// Free storage space: delete files (client video and breakdown) for videos reviewed more than `days` ago,
// except ones saved to an athlete's library. Written feedback stays.
export async function cleanupVideos(videos, days = 30) {
  const cutoff = Date.now() - days * 864e5;
  const files = (v) => [v.storage_path, v.review_path, ...(v.clips || []).map((c) => c.path)].filter(Boolean);
  const old = videos.filter((v) => v.status === "reviewed" && !v.keep && files(v).length && new Date(v.reviewed_at).getTime() < cutoff);
  if (!old.length) return 0;
  check(await sb.storage.from(BUCKET).remove(old.flatMap(files)));
  const cleared = { storage_path: null, review_path: null, ...(old.some((v) => "clips" in v) ? { clips: [] } : {}) };
  check(await sb.from("videos").update(cleared).in("id", old.map((v) => v.id)));
  return old.length;
}
