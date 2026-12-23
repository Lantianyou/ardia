import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { session } from "./scripts/lib/instance.mjs";

const [lab, out] = process.argv.slice(2);
const PORT = 8125;
const BUNDLE = "com.ardia.browser";
const data = join(homedir(), "Library/Application Support", BUNDLE);
const installed = join(homedir(), "Applications/Ardia.app");
const AGES = { h60: 60, h30: 30, h10: 10, h3: 3, h1: 1 };
const HOSTS = [...Object.keys(AGES), "busy"];
const ROUNDS = Number(process.env.STORE_ROUNDS ?? 5);
const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" });
const seen = {};
const orders = {};
const wrote = {};
let aside = 0;
const setAside = (path) => { if (existsSync(path)) renameSync(path, join(lab, `store-aside-${++aside}`)); };
const pids = () => run("pgrep", ["-f", `^${installed}/Contents/MacOS/`]).stdout.trim().split("\n").filter(Boolean).map(Number);
const until = async (what, test, limit) => { for (const end = Date.now() + limit; Date.now() < end; await sleep(100)) { const v = await test(); if (v) return v; } throw new Error(`timed out: ${what}`); };

const page = `<!doctype html><title>store</title><script>
const first = { a: localStorage.getItem("a"), b: localStorage.getItem("b") };
fetch("/first", { method: "POST", body: JSON.stringify(first) });
setInterval(async () => {
  const order = await (await fetch("/order", { cache: "no-store" })).text();
  if (!order) return;
  localStorage.setItem("a", order);
  fetch("/wrote", { method: "POST", body: order });
}, 400);
</script>store`;
const server = http.createServer(async (req, res) => {
  const host = (req.headers.host ?? "").split(".")[0];
  let body = "";
  for await (const part of req) body += part;
  res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
  if (req.url === "/first") seen[host] ??= JSON.parse(body).a;
  if (req.url === "/wrote") wrote[host] = body;
  if (req.url === "/order") { const order = orders[host] ?? ""; if (host !== "busy") delete orders[host]; return res.end(typeof order === "function" ? order() : order); }
  res.end(req.url === "/" ? page : "ok");
});
await new Promise((done) => server.listen(PORT, done));

for (const name of ["stable", "n5", "n7"]) {
  setAside(installed); execFileSync("ditto", [join(lab, name, "Ardia.app"), installed]);
  setAside(data); mkdirSync(data, { recursive: true });
  for (const key of ["SUEnableAutomaticChecks", "SUAutomaticallyUpdate"]) run("defaults", ["write", BUNDLE, key, "-bool", "NO"]);
  const windows = HOSTS.map((_, i) => ({ frame: [20 + i * 40, 40 + i * 30, 600, 500] }));
  writeFileSync(join(data, "session.json"), JSON.stringify(session({ windows, tabs: HOSTS.map((h, i) => ({ id: h, windowId: `w${i + 1}`, url: `http://${h}.localhost:${PORT}/`, title: h })), settings: { defaultProfileId: "default", onboardingCompleted: true, restoreSession: true, warnBeforeQuitting: false, warnBeforeClosingWindow: false } })));
  writeFileSync(join(data, "onboarding.json"), JSON.stringify({ version: 1, completedAt: 1, introMusicMuted: true }));
  let expected = null;
  for (let round = 1; round <= ROUNDS + 1; round++) {
    for (const h of HOSTS) { delete seen[h]; delete wrote[h]; delete orders[h]; }
    const log = join(out, `store-${name}-${round}.app.log`);
    execFileSync("open", ["-n", "--stdout", log, "--stderr", log, installed]);
    try {
      await until("the app", () => pids().length, 30000);
      await until("the pages", () => HOSTS.filter((h) => h in seen).length >= HOSTS.length - 1, 40000).catch(() => {});
      await sleep(1500);
      if (round > 1) console.log(`${name} restart ${round - 1}: ${HOSTS.map((h) => `${h}: ${!(h in seen) ? "not loaded" : !expected[h] ? "wasn't written" : seen[h] === expected[h] ? "kept" : `LOST (has ${seen[h]}, wrote ${expected[h]})`}`).join(" | ")}`);
      if (round > ROUNDS) { run(join(lab, "quit"), [String(pids()[0])]); await until("the quit", () => !pids().length, 30000); break; }
      const zero = Date.now();
      orders.busy = () => `r${round}-${Math.floor((Date.now() - zero) / 1000)}`;
      for (const [h, age] of Object.entries(AGES)) setTimeout(() => { orders[h] = `r${round}`; }, (62 - age) * 1000);
      await sleep(62000);
      expected = { ...wrote };
      const [pid] = pids(); const began = Date.now();
      run(join(lab, "quit"), [String(pid)]);
      await until("the quit", () => !pids().includes(pid), 30000);
      console.log(`${name} round ${round}: quit in ${Date.now() - began} ms`);
    } catch (error) { console.log(`${name} round ${round}: ERROR ${error.message}`); run("screencapture", ["-x", join(out, `store-${name}-${round}.png`)]); break; }
  }
  for (const pid of pids()) try { process.kill(pid, "SIGKILL"); } catch {}
  await sleep(2000);
}
process.exit(0);
