import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { session } from "./scripts/lib/instance.mjs";
const [work, out] = process.argv.slice(2);
const PORT = 8131, BUNDLE = "com.ardia.browser";
const data = join(homedir(), "Library/Application Support", BUNDLE), installed = join(homedir(), "Applications/Ardia.app");
mkdirSync(join(homedir(), "Applications"), { recursive: true });
const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" });
const pids = () => run("pgrep", ["-f", `^${installed}/Contents/MacOS/`]).stdout.trim().split("\n").filter(Boolean).map(Number);
const until = async (what, test, limit) => { for (const end = Date.now() + limit; Date.now() < end; await sleep(50)) { const v = await test(); if (v) return v; } throw new Error(`timed out: ${what}`); };
const openedTwice = (dir, since) => {
  const born = (f) => { try { return statSync(join(dir, f)).birthtimeMs; } catch { return 0; } };
  if (!born("LOG")) return "no database";
  return born("LOG") < since ? "not opened" : born("LOG.old") >= since ? "twice" : "once";
};
let seen = [], roll = 0, given = {}, aside = 0;
const setAside = (path) => { if (existsSync(path)) renameSync(path, join(work, `aside-${++aside}`)); };
http.createServer((req, res) => {
  const host = req.headers.host.split(".")[0], jar = Object.fromEntries((req.headers.cookie ?? "").split(/;\s*/).filter(Boolean).map((c) => c.split("=")));
  const headers = { "Content-Type": req.url === "/sw.js" ? "text/javascript" : "text/html", "Cache-Control": "no-store" };
  if (req.url === "/") {
    seen.push({ host, login: jar.login ?? null, roll: jar.roll ?? null, expected: given[host] ?? null });
    given[host] = String(++roll);
    headers["Set-Cookie"] = [...(jar.login ? [] : ["login=v; Path=/; Max-Age=31536000; Secure; HttpOnly; SameSite=None"]), `roll=${given[host]}; Path=/; Max-Age=31536000; Secure; HttpOnly`];
  }
  if (req.url.startsWith("/kept")) { const last = seen.findLast((r) => r.host === host); if (last) last.kept = req.url.endsWith("yes"); }
  if (req.url === "/tick") { given[host] = String(++roll); headers["Set-Cookie"] = `roll=${given[host]}; Path=/; Max-Age=31536000; Secure; HttpOnly`; }
  res.writeHead(200, headers); res.end(req.url === "/sw.js" ? "self.addEventListener('install', () => self.skipWaiting());" : `<title>p</title><script>fetch("/kept?" + (localStorage.getItem("a") ? "yes" : "no")); localStorage.setItem("a", "x"); navigator.serviceWorker.register("/sw.js"); setInterval(() => fetch("/tick"), 700)</script>p`);
}).listen(PORT);
const plan = process.env.PROOF_PLAN.split(",").map((p) => p.split(":"));
for (const [name, count, enough] of plan) {
  const ROUNDS = Number(count) + 1, unloads = {}, quits = [], said = {};
  setAside(installed); execFileSync("ditto", [join(work, name, "Ardia.app"), installed]);
  setAside(data); mkdirSync(data, { recursive: true }); given = {};
  for (const key of ["SUEnableAutomaticChecks", "SUAutomaticallyUpdate"]) run("defaults", ["write", BUNDLE, key, "-bool", "NO"]);
  const hosts = ["c0", "c1", "c2"];
  writeFileSync(join(data, "session.json"), JSON.stringify(session({ windows: hosts.map((_, i) => ({ frame: [20 + i * 60, 40 + i * 40, 600, 500] })), tabs: hosts.map((h, i) => ({ id: h, windowId: `w${i + 1}`, url: `http://${h}.localhost:${PORT}/`, title: h })), settings: { defaultProfileId: "default", onboardingCompleted: true, restoreSession: true, warnBeforeQuitting: false, warnBeforeClosingWindow: false } })));
  writeFileSync(join(data, "onboarding.json"), JSON.stringify({ version: 1, completedAt: 1, introMusicMuted: true }));
  const loads = {}; let restarts = 0, lost = 0, stores = 0, signedOut = 0, stale = 0, checked = 0;
  let doubles = 0;
  for (let n = 1; n <= ROUNDS; n++) {
    if (enough && doubles >= Number(enough)) { console.log(`${name}: seen ${doubles} unloads, that is enough`); break; }
    seen = [];
    const began = Date.now();
    const log = join(out, `${name}-${n}.app.log`);
    execFileSync("open", ["-n", "--stdout", log, "--stderr", log, installed, "--args", "--enable-logging=stderr", "--vmodule=profile_manager=1"]);
    try {
      await until("the app", () => pids().length, 30000);
      await until("two pages", () => new Set(seen.map((s) => s.host)).size >= 2, 40000);
      await sleep(Number(process.env.PROOF_SETTLE ?? 2500));
      const twice = openedTwice(join(data, "Chromium/Default/Service Worker/Database"), began), storeTwice = openedTwice(join(data, "Chromium/Default/Local Storage/leveldb"), began) === "twice";
      const text = readFileSync(log, "utf8");
      if (n === 1) console.log(`${name}: Chromium's profile log ${/AddKeepAlive\(/.test(text) ? "is on" : "IS MISSING, so unloads aren't counted"}`);
      const gone = (text.match(/Unloading profile /g) ?? []).length;
      unloads[gone] = (unloads[gone] ?? 0) + 1;
      if (gone) doubles++;
      const storage = text.split("\n").filter((l) => l.includes("Page storage")).map((l) => l.replace(/^.*?(Page storage)/, "$1").replace(/again: .*/, "again").trim());
      for (const line of storage) said[line] = (said[line] ?? 0) + 1;
      if (gone || storage.length) console.log(`${name} start ${n}: Chromium unloaded a profile ${gone} times${storage.length ? `; ${storage.join(" / ")}` : ""}`);
      const lostNow = n > 1 && seen.some((r) => r.kept === false);
      loads[twice] = (loads[twice] ?? 0) + 1;
      if (n > 1) { restarts++; lost += lostNow ? 1 : 0; if (storeTwice) stores++; }
      if (lostNow || storeTwice) console.log(`${name} start ${n}: profile ${twice}, page storage opened ${storeTwice ? "twice" : "once"}${lostNow ? ", PAGE STORAGE LOST" : ""}`);
      if (n > 1) {
        const firsts = [...new Map(seen.toReversed().map((s) => [s.host, s])).values()].filter((s) => s.expected);
        const out1 = firsts.filter((s) => !s.login), old = firsts.filter((s) => s.login && s.roll !== s.expected);
        checked += firsts.length; signedOut += out1.length; stale += old.length;
        if (out1.length || old.length) console.log(`${name} start ${n}: ${JSON.stringify(firsts)}`);
      }
      const [pid] = pids(), asked = Date.now(); run(join(work, "quit"), [String(pid)]);
      await until("the quit", () => !pids().includes(pid), 30000);
      quits.push(Date.now() - asked);
    } catch (error) { console.log(`${name} start ${n}: ERROR ${error.message}`); for (const pid of pids()) try { process.kill(pid, "SIGKILL"); } catch {} await sleep(2000); }
  }
  quits.sort((a, b) => a - b);
  console.log(`${name}: unloads per start by Chromium's log: ${JSON.stringify(unloads)}; storage log lines: ${JSON.stringify(said)}; quit took ${quits[quits.length >> 1]} ms in the middle, ${quits.at(-1)} at most, ${quits.length} quits`);
  console.log(`${name}: profile loaded per start: ${JSON.stringify(loads)}; restarts ${restarts}, page storage opened twice ${stores}, page storage lost ${lost}; first page loads checked ${checked}: login cookie missing ${signedOut}, last changed cookie out of date ${stale}`);
}
setAside(installed); setAside(data);
process.exit(0);
