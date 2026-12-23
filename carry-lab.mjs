import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { session } from "./scripts/lib/instance.mjs";

const [lab, out] = process.argv.slice(2);
const only = (process.env.CARRY_ONLY ?? "").split(",").filter(Boolean);
const PORT = 8123;
const BUNDLE = "com.ardia.browser";
const data = join(homedir(), "Library/Application Support", BUNDLE);
const installed = join(homedir(), "Applications/Ardia.app");
const started = Date.now();
const say = (text) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s] ${text}`);
const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" });

const YEAR = 31536000;
const KEPT = ["li_like_httponly", "liap_like", "bc_like", "js_like", "strict_like", "session_httponly", "session_plain", "big", "__Host-host"];
const signIn = [
  `li_like_httponly=v; Domain=.www.a.localhost; Path=/; Max-Age=${YEAR}; Secure; HttpOnly; SameSite=None`,
  `liap_like=true; Domain=.a.localhost; Path=/; Max-Age=7776000; Secure; SameSite=None`,
  `bc_like="v=2&x"; Domain=.a.localhost; Path=/; Max-Age=${YEAR}; Secure; SameSite=None`,
  `js_like="ajax:1"; Domain=.www.a.localhost; Path=/; Max-Age=7776000; Secure; SameSite=None`,
  `strict_like=v; Path=/; Max-Age=${YEAR}; Secure; HttpOnly; SameSite=Strict`,
  `session_httponly=v; Path=/; Secure; HttpOnly; SameSite=Lax`,
  `session_plain=v; Path=/`,
  `big=${"x".repeat(3900)}; Path=/; Max-Age=${YEAR}; Secure; HttpOnly`,
  `__Host-host=v; Path=/; Max-Age=${YEAR}; Secure; HttpOnly`,
];
const videoSignIn = [`vid_auth=v; Domain=.video.test; Path=/; Max-Age=${YEAR}; HttpOnly`, `vid_flag=1; Domain=.video.test; Path=/; Max-Age=${YEAR}`];

let requests = [];
let late = null;
const names = (cookie) => (cookie ?? "").split(/;\s*/).filter(Boolean).map((c) => c.split("=")[0]);
const engineOf = (ua) => (/Chrome\//.test(ua ?? "") ? "chromium" : "webkit");
const identity = (h) => ["user-agent", "sec-ch-ua", "sec-ch-ua-full-version-list", "sec-ch-ua-platform", "sec-ch-ua-platform-version", "sec-ch-ua-arch", "sec-ch-ua-model", "accept-language", "dnt", "sec-gpc"].map((n) => `${n}: ${h[n] ?? "-"}`).join("\n");

const page = (host) => `<!doctype html><title>${host}</title><h1>${host}</h1>${host.endsWith("a.localhost") ? `<iframe src="http://embed.b.localhost:${PORT}/embed"></iframe>` : ""}
<script>
const open = () => new Promise((ok) => { const r = indexedDB.open("carry", 1); r.onupgradeneeded = () => r.result.createObjectStore("s"); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); });
(async () => {
  const db = await open();
  const get = () => new Promise((ok) => { const r = db.transaction("s").objectStore("s").get("k"); r.onsuccess = () => ok(r.result ?? null); r.onerror = () => ok("error"); });
  const seen = { ls: localStorage.getItem("k"), idb: db ? await get() : "none" };
  await fetch("/report", { method: "POST", body: JSON.stringify(seen) });
  localStorage.setItem("k", "kept");
  if (db) db.transaction("s", "readwrite").objectStore("s").put("kept", "k");
  setInterval(() => fetch("/poll", { cache: "no-store" }).catch(() => {}), 1000);
})();
</script>`;

const server = http.createServer(async (req, res) => {
  const host = (req.headers.host ?? "").split(":")[0];
  const engine = engineOf(req.headers["user-agent"]);
  let body = "";
  for await (const part of req) body += part;
  requests.push({ at: Date.now(), host, engine, path: req.url, cookies: names(req.headers.cookie), identity: identity(req.headers), body });
  const headers = { "Cache-Control": "no-store", "Content-Type": "text/html", "Accept-CH": "Sec-CH-UA-Full-Version-List, Sec-CH-UA-Platform-Version, Sec-CH-UA-Arch, Sec-CH-UA-Model" };
  const path = req.url.split("?")[0];
  requests.at(-1).path = path;
  if (path === "/signin") {
    headers["Set-Cookie"] = host.endsWith("video.test") ? videoSignIn : signIn;
    headers.Location = "/home";
    res.writeHead(302, headers);
    return res.end();
  }
  if (req.url === "/embed" && !names(req.headers.cookie).includes("part")) headers["Set-Cookie"] = `part=v; Path=/; Max-Age=${YEAR}; Secure; HttpOnly; SameSite=None; Partitioned`;
  if (req.url === "/poll" && late && host.endsWith("a.localhost")) { headers["Set-Cookie"] = `${late.name}=v; Path=/; Max-Age=${YEAR}; Secure; HttpOnly`; late.given = Date.now(); late = null; }
  res.writeHead(200, headers);
  res.end(path === "/home" ? page(host) : path === "/embed" ? "embedded" : "ok");
});
await new Promise((done) => server.listen(PORT, done));

const until = async (what, test, limit) => {
  for (const end = Date.now() + limit; Date.now() < end; await sleep(200)) { const value = await test(); if (value) return value; }
  throw new Error(`timed out: ${what}`);
};
const pids = () => run("pgrep", ["-f", `^${installed}/Contents/MacOS/`]).stdout.trim().split("\n").filter(Boolean).map(Number);
const version = () => { try { return execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleShortVersionString", `${installed}/Contents/Info.plist`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return "none"; } };
const shot = (name) => run("screencapture", ["-x", join(out, `${name}.png`)]);
let aside = 0;
const setAside = (path) => { if (existsSync(path)) renameSync(path, join(lab, `aside-${++aside}`)); };
const put = (name) => { setAside(installed); execFileSync("ditto", [join(lab, name, "Ardia.app"), installed]); };
const updates = (on) => { for (const key of ["SUEnableAutomaticChecks", "SUAutomaticallyUpdate"]) run("defaults", ["write", BUNDLE, key, "-bool", on ? "YES" : "NO"]); run("defaults", ["write", BUNDLE, "ACUpdateChannel", "nightly"]); };

function fresh() {
  setAside(data);
  for (const kind of ["WebKit", "HTTPStorages", "Caches"]) setAside(join(homedir(), "Library", kind, BUNDLE));
  mkdirSync(data, { recursive: true });
  const tab = (id, windowId, url) => ({ id, windowId, url, title: id });
  writeFileSync(join(data, "session.json"), JSON.stringify(session({
    windows: [{ frame: [20, 40, 700, 560] }, { frame: [740, 40, 700, 560] }, { frame: [20, 300, 700, 560] }],
    tabs: [tab("site", "w1", `http://www.a.localhost:${PORT}/home?restored`), tab("vidwk", "w2", `http://video.test:${PORT}/home`), tab("vidcr", "w3", `http://www.video.test:${PORT}/signin`)],
    settings: { defaultProfileId: "default", onboardingCompleted: true, restoreSession: true, warnBeforeQuitting: false, warnBeforeClosingWindow: false, engineMode: "automatic", pageEngine: "chromium", protectedVideoInWebKit: true, engineSwitchCarriesSiteData: true, memorySaver: true, websiteEngines: { [`http://video.test:${PORT}`]: "webkit" } },
  })));
  writeFileSync(join(data, "onboarding.json"), JSON.stringify({ version: 1, completedAt: 1, introMusicMuted: true }));
}
const visit = (path) => execFileSync("open", ["-a", installed, `http://www.a.localhost:${PORT}${path}`]);
const start = async (label, path = "/home?opened") => {
  requests = [];
  const log = join(out, `${label}.app.log`);
  execFileSync("open", ["-n", "--stdout", log, "--stderr", log, installed]);
  await until("the app", () => pids().length, 30000);
  await sleep(12000);
  visit(path);
};
async function quit(label) {
  const [pid] = pids();
  if (!pid) return say(`${label}: nothing to quit`);
  const began = Date.now();
  run(join(lab, "quit"), [String(pid)]);
  await until("the quit", () => !pids().includes(pid), 60000).catch(() => { say(`${label}: STILL RUNNING after 60 s`); shot(`${label}-stuck`); });
  say(`${label}: quit took ${Date.now() - began} ms`);
}
async function giveLate(name) {
  late = { name };
  const mine = late;
  await until(`the page took ${name}`, () => mine.given, 20000).catch((e) => say(e.message));
  await sleep(1000);
}
const table = (label) => {
  const dir = join(data, "Chromium");
  for (const profile of existsSync(dir) ? readdirSync(dir) : []) {
    const db = join(dir, profile, "Cookies");
    if (!existsSync(db)) continue;
    const rows = run("sqlite3", ["-readonly", `file:${db}?immutable=1`, "select name||'@'||host_key||(case when is_persistent then '' else ' (session)' end)||(case when top_frame_site_key<>'' then ' (partitioned)' else '' end) from cookies order by name"]).stdout.trim().split("\n").filter(Boolean);
    say(`${label}: on disk in ${profile}: ${rows.length} cookies: ${rows.join(", ")}`);
  }
  const ledger = join(data, "site-data-carry.json");
  if (existsSync(ledger)) say(`${label}: carry record: ${readFileSync(ledger, "utf8").replace(/\s+/g, " ").slice(0, 900)}`);
};
let baseline = null;
async function check(label, wanted, { first = false } = {}) {
  const seen = (host, engine, path) => requests.find((r) => r.host === host && r.engine === engine && r.path === path);
  await until("the site's page", () => seen("www.a.localhost", "chromium", "/home"), 120000).catch((e) => { say(`${label}: ${e.message}; requests ${JSON.stringify(requests.map((r) => `${r.host}${r.path}`).slice(0, 12))}`); shot(`${label}-no-page`); });
  await sleep(6000);
  const verdict = (request, names) => (request ? (names.filter((n) => !request.cookies.includes(n)).join(", ") || "none") : "NO REQUEST");
  const home = first ? requests.findLast((r) => r.host === "www.a.localhost" && r.path === "/home") : seen("www.a.localhost", "chromium", "/home");
  say(`${label}: ${version()}: missing at the first page load: ${verdict(home, wanted)}`);
  const reports = requests.filter((r) => r.path === "/report").map((r) => `${r.host}/${r.engine} ${r.body}`);
  say(`${label}: page storage: ${reports.join(" | ") || "no report"}`);
  if (!first) say(`${label}: partitioned cookie sent: ${requests.some((r) => r.path === "/embed" && r.cookies.includes("part"))}`);
  for (const [host, engine] of [["video.test", "webkit"], ["www.video.test", "chromium"]]) say(`${label}: ${host} in ${engine}: ${verdict(seen(host, engine, "/home"), ["vid_auth", "vid_flag"])} missing`);
  if (home) {
    const now = home.identity;
    if (baseline === null) { baseline = now; say(`${label}: identity:\n${now}`); } else say(`${label}: identity ${now === baseline ? "unchanged" : `CHANGED:\n${now}`}`);
    const kinds = [...new Set(requests.filter((r) => r.host === "www.a.localhost" && r.engine === "chromium").map((r) => r.identity.split("\n").slice(0, 2).join(" ")))];
    if (kinds.length > 1) say(`${label}: ${kinds.length} identities in one run: ${kinds.join(" || ")}`);
    const other = [...new Set(requests.filter((r) => r.host.endsWith("a.localhost") && r.engine !== "chromium").map((r) => `${r.path} ${r.identity.split("\n")[0]}`))];
    if (other.length) say(`${label}: requests to the site from something other than Chromium: ${other.join(" || ")}`);
  }
  await sleep(20000);
  const poll = requests.filter((r) => r.host === "www.a.localhost" && r.path === "/poll").at(-1);
  say(`${label}: missing 25 s later: ${verdict(poll, wanted)}`);
  const videoPoll = ["video.test", "www.video.test"].map((h) => `${h}: ${verdict(requests.filter((r) => r.host === h && r.path === "/poll").at(-1), ["vid_auth"])}`);
  say(`${label}: video site 25 s later, missing: ${videoPoll.join("; ")}`);
  shot(label);
}
async function staged(label) {
  const root = join(homedir(), "Library/Caches", BUNDLE, "org.sparkle-project.Sparkle/Installation");
  await until("the update is downloaded", () => existsSync(root) && run("find", [root, "-maxdepth", "4", "-name", "Ardia.app"]).stdout.trim() && run("pgrep", ["-f", "Autoupdate"]).stdout.trim(), 420000);
  await sleep(30000);
  say(`${label}: the update is downloaded and waiting`);
}

const chains = {
  async quitInstalls() {
    put("n6"); updates(false); fresh();
    await start("A1", "/signin"); await check("A1 sign-in on nightly.6", KEPT, { first: true }); await giveLate("late1"); await quit("A1"); table("A1");
    updates(true);
    await start("A2"); await check("A2 after a normal restart", [...KEPT, "late1"]);
    await staged("A2"); await giveLate("late2"); await quit("A2"); table("A2");
    await until("the installer put nightly.7 in place", () => version() === "0.2.53-nightly.7", 120000).catch((e) => say(e.message));
    updates(false); await sleep(5000);
    if (!pids().length) await start("A3"); else { say("A3: the update opened Ardia by itself"); visit("/home?opened"); }
    await check("A3 after the update installed on quit", [...KEPT, "late1", "late2"]); await giveLate("late3"); await quit("A3"); table("A3");
    await start("A4"); await check("A4 after one more normal restart", [...KEPT, "late1", "late2", "late3"]); await quit("A4");
  },
  async button() {
    put("n6"); updates(true); fresh();
    await start("B1", "/signin"); await check("B1 sign-in on nightly.6", KEPT, { first: true });
    await staged("B1"); await giveLate("late1");
    const [before] = pids();
    requests = [];
    const pressed = run(join(lab, "click"), [String(before), "150", "29"]);
    await sleep(2500);
    shot("B2-pressed");
    say(`B2: ${pressed.stdout.trim().slice(0, 700)} ${pressed.stderr.trim().slice(0, 300)}`);
    await until("a relaunch by the update", () => pids().length && !pids().includes(before), 180000).catch((e) => { say(e.message); shot("B2-stuck"); });
    if (pids().includes(before)) { say("B2: the button didn't work, so this chain says nothing"); await quit("B2"); return; }
    await sleep(12000); visit("/home?opened");
    await check("B2 after Restart to Update", [...KEPT, "late1"]); await quit("B2"); table("B2");
  },
  async versions() {
    put("stable"); updates(false); fresh();
    const wanted = [...KEPT];
    await start("C1", "/signin"); await check("C1 sign-in on 0.2.52", wanted, { first: true }); await giveLate("late1"); wanted.push("late1"); await quit("C1"); table("C1");
    await start("C2"); await check("C2 0.2.52 after a normal restart", wanted); await giveLate("late2"); wanted.push("late2"); await quit("C2"); table("C2");
    for (const [i, name] of ["n5", "n6", "n7"].entries()) {
      put(name); updates(false); await start(`C${i + 3}`);
      await check(`C${i + 3} replaced by ${name}`, wanted); await giveLate(`late${i + 3}`); wanted.push(`late${i + 3}`); await quit(`C${i + 3}`); table(`C${i + 3}`);
    }
  },
};
for (const [name, chain] of Object.entries(chains)) {
  if (only.length && !only.includes(name)) continue;
  say(`===== ${name}`);
  try { await chain(); } catch (error) { say(`${name}: ERROR ${error.stack}`); shot(`${name}-error`); }
  for (const pid of pids()) try { process.kill(pid, "SIGKILL"); } catch {}
  await sleep(3000);
}
process.exit(0);
