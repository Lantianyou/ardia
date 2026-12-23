import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { session } from "./scripts/lib/instance.mjs";

const [lab, out] = process.argv.slice(2);
const PORT = 8126;
const BUNDLE = "com.ardia.browser";
const data = join(homedir(), "Library/Application Support", BUNDLE);
const installed = join(homedir(), "Applications/Ardia.app");
const store = join(data, "Chromium/Default/Local Storage");
const TRACE = process.env.WIPE_TRACE === "1";
const STOP = Number(process.env.WIPE_STOP ?? 99);
const ROUNDS = Number(process.env.WIPE_ROUNDS ?? 30);
const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" });
let seen = {};
let wrote = {};
let order = "";
let aside = 0;
const setAside = (path) => { if (existsSync(path)) renameSync(path, join(lab, `wipe-aside-${++aside}`)); };
const pids = () => run("pgrep", ["-f", `^${installed}/Contents/MacOS/`]).stdout.trim().split("\n").filter(Boolean).map(Number);
const until = async (what, test, limit) => { for (const end = Date.now() + limit; Date.now() < end; await sleep(50)) { const v = await test(); if (v) return v; } throw new Error(`timed out: ${what}`); };
const files = (dir, base = dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name), base) : [join(dir, f.name)])) : []);
const holds = (dir, text) => files(dir).filter((f) => { try { return readFileSync(f).includes(text); } catch { return false; } }).map((f) => f.slice(dir.length + 1));
const listing = (dir) => files(dir).map((f) => `${f.slice(dir.length + 1)}:${statSync(f).size}`).join(" ");

async function explain(label, trace, log, show) {
  await sleep(1500);
  const lines = readFileSync(trace, "utf8").split("\n");
  writeFileSync(join(out, `${label}-trace.txt`), lines.join("\n"));
  const who = [...new Set(lines.map((l) => l.trim().split(/\s+/).at(-1)))];
  const url = /DevTools listening on (ws:\S+)/.exec(readFileSync(log, "utf8"))?.[1];
  let stats = [];
  try {
    const socket = new WebSocket(url);
    await new Promise((ok, no) => { socket.onopen = ok; socket.onerror = () => no(new Error("refused")); setTimeout(() => no(new Error("no answer")), 4000); });
    for (const [id, query] of ["Storage.LocalStorage", "LevelDB", "Storage.SessionStorage", "ServiceWorker.Database"].entries()) {
      const answer = new Promise((ok) => { const on = ({ data }) => { const m = JSON.parse(data); if (m.id === id + 1) { socket.removeEventListener("message", on); ok(m); } }; socket.addEventListener("message", on); });
      socket.send(JSON.stringify({ id: id + 1, method: "Browser.getHistograms", params: { query } }));
      const reply = await answer;
      for (const h of reply.result?.histograms ?? []) stats.push(`${h.name} n=${h.count} ${h.buckets.map((b) => `[${b.low}]x${b.count}`).join(" ")}`);
    }
    socket.close();
  } catch (error) { stats = [`statistics: ${error.message}`]; }
  writeFileSync(join(out, `${label}-statistics.txt`), stats.join("\n"));
  console.log(`   ${label}: processes that touched the files: ${who.join(", ")}`);
  if (show) console.log(`${stats.filter((s) => /Open|Destroy|Recover|IOError|Lock|statistics/.test(s)).join("\n")}\n${lines.filter((l) => /\[\s*\d+\]/.test(l)).slice(0, 30).join("\n")}`);
}

const page = `<!doctype html><title>wipe</title><script>
const db = new Promise((ok) => { const r = indexedDB.open("w", 1); r.onupgradeneeded = () => r.result.createObjectStore("s"); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); });
(async () => {
  const d = await db;
  const idb = d ? await new Promise((ok) => { const r = d.transaction("s").objectStore("s").get("a"); r.onsuccess = () => ok(r.result ?? null); r.onerror = () => ok("error"); }) : "none";
  await fetch("/first", { method: "POST", body: JSON.stringify({ ls: localStorage.getItem("a"), old: localStorage.getItem("first"), ss: sessionStorage.getItem("a"), sw: (await navigator.serviceWorker.getRegistrations()).length ? "kept" : null, idb }) });
  await navigator.serviceWorker.register("/sw.js").catch(() => {});
  for (;;) {
    const o = await (await fetch("/order", { cache: "no-store" })).text().catch(() => "");
    if (o && o !== localStorage.getItem("a")) {
      if (!localStorage.getItem("first")) localStorage.setItem("first", o);
      localStorage.setItem("a", o);
      sessionStorage.setItem("a", o);
      if (d) await new Promise((ok) => { const t = d.transaction("s", "readwrite"); t.objectStore("s").put(o, "a"); t.oncomplete = ok; t.onerror = ok; });
      await fetch("/wrote", { method: "POST", body: o });
    }
    await new Promise((r) => setTimeout(r, 300));
  }
})();
</script>wipe`;
const server = http.createServer(async (req, res) => {
  const host = (req.headers.host ?? "").split(".")[0];
  let body = "";
  for await (const part of req) body += part;
  res.writeHead(200, { "Content-Type": req.url === "/sw.js" ? "text/javascript" : "text/html", "Cache-Control": "no-store" });
  if (req.url === "/first") seen[host] ??= JSON.parse(body);
  if (req.url === "/wrote") wrote[host] = body;
  res.end(req.url === "/sw.js" ? "self.addEventListener('install', () => self.skipWaiting());" : req.url === "/" ? page : req.url === "/order" ? order : "ok");
});
await new Promise((done) => server.listen(PORT, done));

for (const name of (process.env.WIPE_APPS ?? "stable,n7").split(",")) {
  setAside(installed); execFileSync("ditto", [join(lab, name, "Ardia.app"), installed]);
  setAside(data); mkdirSync(data, { recursive: true });
  for (const key of ["SUEnableAutomaticChecks", "SUAutomaticallyUpdate"]) run("defaults", ["write", BUNDLE, key, "-bool", "NO"]);
  const hosts = ["w0", "w1", "w2"];
  writeFileSync(join(data, "session.json"), JSON.stringify(session({ windows: hosts.map((_, i) => ({ frame: [20 + i * 60, 40 + i * 40, 600, 500] })), tabs: hosts.map((h, i) => ({ id: h, windowId: `w${i + 1}`, url: `http://${h}.localhost:${PORT}/`, title: h })), settings: { defaultProfileId: "default", onboardingCompleted: true, restoreSession: true, warnBeforeQuitting: false, warnBeforeClosingWindow: false } })));
  writeFileSync(join(data, "onboarding.json"), JSON.stringify({ version: 1, completedAt: 1, introMusicMuted: true }));
  const tally = { restarts: 0, lost: 0, lostNow: 0, lostPause: 0, brokenByQuit: 0, idbLost: 0, sessionLost: 0, workersLost: 0 };
  let expected = null; let after = ""; let quitNote = "";
  for (let round = 1; round <= ROUNDS + 1; round++) {
    seen = {}; wrote = {}; order = "";
    const pause = round % 2 ? 4000 : 0;
    if (round > 1) await sleep(pause);
    const log = join(out, `wipe-${name}-${round}.app.log`);
    const trace = join(lab, "trace.txt");
    spawnSync("sudo", ["pkill", "fs_usage"]);
    if (TRACE) { spawn("bash", ["-c", `sudo fs_usage -w -f filesys 2>/dev/null | grep --line-buffered -E "Local Storage|Session Storage|Service Worker/Database" > '${trace}'`], { stdio: "ignore" }); await sleep(600); }
    execFileSync("open", ["-n", "--stdout", log, "--stderr", log, installed]);
    try {
      await until("the app", () => pids().length, 30000);
      await until("two pages", () => ["w1", "w2"].every((h) => h in seen), 40000);
      if (round > 1) {
        const lost = ["w1", "w2"].filter((h) => expected[h] && seen[h].ls !== expected[h]);
        const idb = ["w1", "w2"].filter((h) => expected[h] && seen[h].idb !== expected[h]);
        tally.restarts++; tally.idbLost += idb.length ? 1 : 0;
        const session = ["w1", "w2"].filter((h) => expected[h] && seen[h].ss !== expected[h]);
        const workers = ["w1", "w2"].filter((h) => expected[h] && !seen[h].sw);
        tally.sessionLost += session.length ? 1 : 0; tally.workersLost += workers.length ? 1 : 0;
        if ((session.length || workers.length || idb.length) && !lost.length) console.log(`${name} restart ${round - 1}: other storage missing: ${JSON.stringify(seen)}`);
        if (lost.length) {
          tally.lost++; tally[pause ? "lostPause" : "lostNow"]++; if (!after) tally.brokenByQuit++;
          console.log(`${name} restart ${round - 1} after a ${pause} ms pause: LOST ${lost.map((h) => `${h} has ${JSON.stringify(seen[h])}, wrote ${expected[h]}`).join("; ")}\n   on disk after the quit, value found in: ${after || "NO FILE"}\n   ${quitNote}\n   files now: ${listing(store)}`);
          cpSync(join(lab, "snap"), join(out, `${name}-${round}-after-quit`), { recursive: true });
          cpSync(store, join(out, `${name}-${round}-after-start`), { recursive: true });
          console.log(`   other storage at that start: ${JSON.stringify(seen)}`);
          if (TRACE) await explain(`${name}-${round}-lost`, trace, log, true);
        }
      }
      if (TRACE && round === 3) await explain(`${name}-${round}-good`, trace, log, false);
      if (tally.lost >= STOP) { spawnSync(join(lab, "quit"), [String(pids()[0])]); await until("the quit", () => !pids().length, 30000); break; }
      order = `MARK-${name}-r${round}`;
      await until("the values are written", () => ["w1", "w2"].every((h) => wrote[h] === order), 15000);
      await sleep(round % 3 ? 2500 : 700);
      expected = { ...wrote };
      const pid = pids()[0]; const began = Date.now();
      run(join(lab, "quit"), [String(pid)]);
      await until("the quit", () => !pids().includes(pid), 30000);
      const took = Date.now() - began;
      const left = run("pgrep", ["-fl", "Applications/Ardia.app"]).stdout.trim().split("\n").filter(Boolean).length;
      setAside(join(lab, "snap")); cpSync(store, join(lab, "snap"), { recursive: true });
      after = holds(join(lab, "snap"), order).join(", ");
      quitNote = `quit in ${took} ms, helpers still alive: ${left}; files after the quit: ${listing(join(lab, "snap"))}`;
      if (round === 1) console.log(`${name}: ${quitNote}`);
    } catch (error) { console.log(`${name} round ${round}: ERROR ${error.message}`); run("screencapture", ["-x", join(out, `wipe-${name}-${round}.png`)]); for (const pid of pids()) try { process.kill(pid, "SIGKILL"); } catch {} await sleep(2000); expected = {}; }
  }
  console.log(`${name}: ${JSON.stringify(tally)}`);
  for (const pid of pids()) try { process.kill(pid, "SIGKILL"); } catch {}
  await sleep(2000);
}
process.exit(0);
