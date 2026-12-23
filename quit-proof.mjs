import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { session } from "./scripts/lib/instance.mjs";
const [work, out] = process.argv.slice(2);
const PORT = 8132, BUNDLE = "com.ardia.browser";
const data = join(homedir(), "Library/Application Support", BUNDLE), installed = join(homedir(), "Applications/Ardia.app");
mkdirSync(join(homedir(), "Applications"), { recursive: true });
const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" });
const pids = () => run("pgrep", ["-f", `^${installed}/Contents/MacOS/`]).stdout.trim().split("\n").filter(Boolean).map(Number);
const all = () => run("pgrep", ["-f", installed]).stdout.trim().split("\n").filter(Boolean).map(Number);
const until = async (what, test, limit) => { for (const end = Date.now() + limit; Date.now() < end; await sleep(25)) { const v = await test(); if (v) return v; } throw new Error(`timed out: ${what}`); };
let first = {}, aside = 0;
const setAside = (path) => { if (existsSync(path)) renameSync(path, join(work, `quit-aside-${++aside}`)); };
http.createServer((req, res) => {
  const host = req.headers.host.split(".")[0];
  if (req.url.startsWith("/kept")) first[host] ??= req.url.endsWith("yes");
  res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
  res.end(`<title>q</title><script>fetch("/kept?" + (localStorage.getItem("a") ? "yes" : "no")); localStorage.setItem("a", "x");</script>q`);
}).listen(PORT);
const hosts = ["q0", "q1", "q2"];
const saved = JSON.stringify(session({ windows: hosts.map((_, i) => ({ frame: [20 + i * 60, 40 + i * 40, 600, 500] })), tabs: hosts.map((h, i) => ({ id: h, windowId: `w${i + 1}`, url: `http://${h}.localhost:${PORT}/`, title: h })), settings: { defaultProfileId: "default", onboardingCompleted: true, restoreSession: true, warnBeforeQuitting: false, warnBeforeClosingWindow: false } }));
const kinds = process.env.QUIT_KINDS.split(",").map((k) => k.split(":"));
for (const name of process.env.QUIT_APPS.split(",")) {
  setAside(installed); execFileSync("ditto", [join(work, name, "Ardia.app"), installed]);
  setAside(data); mkdirSync(data, { recursive: true });
  for (const key of ["SUEnableAutomaticChecks", "SUAutomaticallyUpdate"]) run("defaults", ["write", BUNDLE, key, "-bool", "NO"]);
  writeFileSync(join(data, "onboarding.json"), JSON.stringify({ version: 1, completedAt: 1, introMusicMuted: true }));
  let starts = 0;
  const start = async () => {
    writeFileSync(join(data, "session.json"), saved);
    first = {};
    const log = join(out, `quit-${name}-${++starts}.app.log`);
    execFileSync("open", ["-n", "--stdout", log, "--stderr", log, installed, "--args", "--enable-logging=stderr", "--vmodule=profile_manager=1"]);
    return { pid: await until("the app", () => pids()[0], 30000), log };
  };
  const pages = () => until("the pages", () => Object.keys(first).length >= 2, 40000);
  const quit = async (pid) => {
    const asked = Date.now();
    await until("the quit request", () => run(join(work, "quit"), [String(pid)]).stdout.includes("sent"), 15000);
    await until("the quit", () => !pids().includes(pid), 30000);
    return Date.now() - asked;
  };
  const exitType = () => { try { return JSON.parse(readFileSync(join(data, "Chromium/Default/Preferences"), "utf8")).profile.exit_type; } catch (error) { return error.code ?? "unreadable"; } };
  try { const { pid } = await start(); await pages(); await sleep(6000); await quit(pid); } catch (error) { console.log(`${name}: ERROR in the first start: ${error.message}`); }
  const footprint = () => {
    let kb = 0;
    const each = all();
    for (const p of each) kb += Number(run("ps", ["-o", "rss=", "-p", String(p)]).stdout.trim() || 0);
    const report = run("footprint", ["--skip", ...each.flatMap((p) => ["-p", String(p)])]).stdout;
    return { processes: each.length, rss: Math.round(kb / 1024), footprint: (report.match(/^\s*Total(?: Footprint)?:?.*$/im) ?? report.match(/Footprint:.*$/m) ?? ["?"])[0].trim() };
  };
  const memory = async () => {
    const seen = [];
    for (let n = 1; n <= Number(process.env.QUIT_MEMORY ?? 0); n++) {
      try {
        const one = await start();
        await pages(); await sleep(4000);
        const before = footprint();
        const [, left] = run(join(work, "closeall"), [String(one.pid)]).stdout.trim().split(" ").map(Number);
        await sleep(20000);
        const after = footprint();
        seen.push(after.rss);
        console.log(`${name} memory ${n}: with windows ${JSON.stringify(before)}; ${left} windows left, 20 s later ${JSON.stringify(after)}; profiles unloaded so far ${(readFileSync(one.log, "utf8").match(/Unloading profile /g) ?? []).length}`);
        await quit(one.pid);
      } catch (error) { console.log(`${name} memory ${n}: ERROR ${error.message}`); for (const p of pids()) try { process.kill(p, "SIGKILL"); } catch {} await sleep(2000); }
    }
    if (seen.length) { seen.sort((a, b) => a - b); console.log(`${name} memory without windows: ${seen[seen.length >> 1]} MB in the middle of ${seen.length}`); }
  };
  for (const [kind, count] of kinds) {
    const times = [], tally = { cycles: 0, errors: 0, killed: 0, helpersLeft: 0, lostNext: 0, stillOpen: 0 }, types = {};
    for (let n = 1; n <= Number(count); n++) {
      try {
        const one = await start();
        if (kind === "early") await sleep(150 + (n % 10) * 200);
        else { await pages(); await sleep(1200); }
        if (kind === "empty") { const [, left] = run(join(work, "closeall"), [String(one.pid)]).stdout.trim().split(" ").map(Number); if (left !== 0) { tally.stillOpen++; console.log(`${name} ${kind} ${n}: ${left === undefined ? "no answer from closeall" : `${left} windows still open`}`); } await sleep(1500); }
        times.push(await quit(one.pid));
        const type = exitType(); types[type] = (types[type] ?? 0) + 1;
        const next = start();
        const two = await next;
        if (all().some((p) => p !== two.pid && run("ps", ["-o", "etime=", "-p", String(p)]).stdout.trim() > "00:03")) tally.helpersLeft++;
        await pages();
        if (Object.values(first).includes(false)) { tally.lostNext++; console.log(`${name} ${kind} ${n}: PAGE STORAGE LOST at the next start`); }
        await sleep(800);
        await quit(two.pid);
        tally.cycles++;
      } catch (error) {
        tally.errors++; console.log(`${name} ${kind} ${n}: ERROR ${error.message}`);
        for (const p of pids()) { tally.killed++; try { process.kill(p, "SIGKILL"); } catch {} }
        await sleep(2000);
      }
    }
    times.sort((a, b) => a - b);
    console.log(`${name} quit ${kind}: ${JSON.stringify(tally)}; took ${times[times.length >> 1]} ms in the middle, ${times.at(-1)} at most; how Chromium says it ended: ${JSON.stringify(types)}`);
  }
  await memory();
}
setAside(installed); setAside(data);
process.exit(0);
