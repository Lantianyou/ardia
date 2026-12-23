import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { launch, session } from "./scripts/lib/instance.mjs";
import { resolveAppLayout, tryConnectUnix } from "./scripts/linux/smoke-gpui.mjs";

const [label, app, out, quitTool] = process.argv.slice(2);
const HOLD_MS = Number(process.env.HOLD_MS ?? 1500);
const BRIEF = Number(process.env.HOLD_ROUNDS ?? 3);
const os = { darwin: "mac", linux: "linux", win32: "windows" }[process.platform];
mkdirSync(out, { recursive: true });
const root = mkdtempSync(join(os === "mac" ? homedir() : tmpdir(), "hold-"));
const data = join(root, "data");
mkdirSync(data);
const until = async (what, test, limit, every = 100) => { for (const end = Date.now() + limit; Date.now() < end; await sleep(every)) { const v = await test(); if (v) return v; } throw new Error(`timed out: ${what}`); };

let first = null, wrote = null, order = "";
const page = `<!doctype html><title>keep</title><script>(async () => {
  await fetch("/first", { method: "POST", body: JSON.stringify(localStorage.getItem("a")) });
  for (;;) { const o = await (await fetch("/order", { cache: "no-store" })).text().catch(() => ""); if (o && o !== localStorage.getItem("a")) { localStorage.setItem("a", o); await fetch("/wrote", { method: "POST", body: o }); } await new Promise((r) => setTimeout(r, 300)); }
})();</script>keep`;
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const part of req) body += part;
  if (req.url === "/first") first ??= { value: JSON.parse(body), at: Date.now() };
  if (req.url === "/wrote") wrote = body;
  res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
  res.end(req.url === "/" ? page : req.url === "/order" ? order : "ok");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}/`;
writeFileSync(join(data, "session.json"), JSON.stringify(session({ windows: [{ frame: [20, 40, 1000, 640] }], tabs: [{ id: "keep", url, title: "keep" }], settings: { defaultProfileId: "default", onboardingCompleted: true, restoreSession: true, warnBeforeQuitting: false, warnBeforeClosingWindow: false } })));
writeFileSync(join(data, "onboarding.json"), JSON.stringify({ version: 1, completedAt: 1, introMusicMuted: true }));

let display;
if (os === "linux") {
  const x = spawn("Xvfb", ["-displayfd", "1", "-screen", "0", "1200x760x24", "-nolisten", "tcp"], { stdio: ["ignore", "pipe", "ignore"] });
  display = `:${await new Promise((done) => x.stdout.once("data", (d) => done(String(d).trim())))}`;
}
const alive = () => (os === "windows" ? /Ardia\.exe/i.test(spawnSync("tasklist", ["/FI", "IMAGENAME eq Ardia.exe"], { encoding: "utf8" }).stdout) : false);
async function control() {
  if (os !== "windows") return tryConnectUnix(join(data, "ArdiaControl.sock"));
  const slot = readFileSync(join(data, "ardia.pipes"), "utf8").split(/\r?\n/).map((l) => l.trim()).find((l) => l.length === 32);
  const name = readdirSync("\\\\.\\pipe\\").find((n) => n.startsWith("ardia-control-") && n.endsWith(`-${slot}`));
  if (!name) throw new Error("no pipe yet");
  return tryConnectUnix(`\\\\.\\pipe\\${name}`);
}
async function start(log) {
  if (os === "mac") {
    const instance = await launch(app, { data, js: "none", ready: false, onboarded: true, log });
    return { gone: () => instance.exited, quit: () => spawnSync(quitTool, [String(instance.pid)]) };
  }
  const layout = os === "linux" ? resolveAppLayout(app) : { launcher: join(app, "Ardia.exe"), runtime: app };
  const args = os === "linux" ? ["--no-onboarding", "--no-sandbox", "--ozone-platform=x11", "--password-store=basic"] : ["--no-onboarding"];
  const env = { ...process.env, ARDIA_BACKGROUND: "1", ARDIA_DATA_DIR: data };
  if (os === "linux") Object.assign(env, { DISPLAY: display, XDG_SESSION_TYPE: "x11", HOME: root, XDG_CONFIG_HOME: join(root, "c"), XDG_DATA_HOME: join(root, "d"), XDG_CACHE_HOME: join(root, "k") });
  const file = openSync(log, "w");
  const child = spawn(layout.launcher, args, { cwd: layout.runtime, detached: os === "linux", stdio: ["ignore", file, file], env });
  let ended = false;
  child.on("exit", () => { ended = true; });
  return {
    gone: () => ended && !alive(),
    quit: async () => {
      const client = await until("the control connection", () => control().catch(() => null), 30000);
      await client.request(1, "hello", { protocol: 4 });
      await until("the start", async () => (await client.request(2, "status", {}).catch(() => ({}))).started, 30000);
      client.request(3, "quit", {}).catch(() => {});
    },
  };
}
const find = (dir) => {
  if (!existsSync(dir)) return null;
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    if (!f.isDirectory()) continue;
    const path = join(dir, f.name);
    if (f.name === "leveldb" && /Local Storage$/.test(dir)) return path;
    const deeper = find(path);
    if (deeper) return deeper;
  }
  return null;
};
const PY = `import fcntl, sys
f = open(sys.argv[1], "r+b")
fcntl.lockf(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
print("held", flush=True)
sys.stdin.readline()
f.close()
print("free", flush=True)`;
const PS = `$f = [System.IO.File]::Open($env:HOLD_FILE, 'Open', 'ReadWrite', 'None'); [Console]::Out.WriteLine('held'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Dispose(); [Console]::Out.WriteLine('free'); [Console]::Out.Flush()`;
async function hold(folder) {
  const lock = join(folder, "LOCK");
  const child = os === "windows"
    ? spawn("powershell", ["-NoProfile", "-Command", PS], { env: { ...process.env, HOLD_FILE: lock }, stdio: ["pipe", "pipe", "inherit"] })
    : spawn("python3", ["-I", "-c", PY, lock], { stdio: ["pipe", "pipe", "inherit"] });
  let said = "";
  child.stdout.on("data", (d) => { said += d; });
  await until("the hold", () => said.includes("held"), 20000, 20);
  const log = join(folder, "LOG");
  const stamp = () => { try { const s = statSync(log); return `${s.ino}|${s.mtimeMs}|${s.size}`; } catch { return "none"; } };
  const before = stamp();
  let asked = null, freed = null;
  const done = (async (ms) => {
    await until("the opening", () => stamp() !== before, 60000, 5);
    asked = Date.now();
    await sleep(ms);
    child.stdin.write("\n");
    await until("the release", () => said.includes("free"), 10000, 10);
    freed = Date.now();
  });
  return { release: done, times: () => (asked ? `held for ${freed - asked} ms after the opening began` : "the opening was never seen") };
}

const results = [];
let expected = null;
async function round(kind, ms = 0) {
  first = null; wrote = null; order = "";
  const n = results.length;
  const log = join(out, `${label}-${n}-${kind}.app.log`);
  const holder = ms ? await hold(find(data)) : null;
  const running = await start(log);
  const released = holder?.release(ms).catch((e) => { results.holdError = e.message; });
  await until("the page", () => first, 60000);
  await released;
  const kept = expected === null ? null : first.value === expected;
  const text = existsSync(log) ? readFileSync(log, "utf8") : "";
  const lines = text.split(/\r?\n/).filter((l) => /Page storage/.test(l)).map((l) => l.replace(/^.*?(Page storage)/, "$1"));
  results.push({ kind, kept });
  console.log(`${label} on ${os}, start ${n} (${kind}${holder ? `, ${holder.times()}` : ""}): ${kept === null ? "first start" : kept ? "KEPT" : `LOST (has ${JSON.stringify(first.value)})`}${lines.length ? `; log: ${lines.join(" / ")}` : ""}`);
  order = `MARK-${label}-${n}`;
  await until("the value is written", () => wrote === order, 20000);
  expected = order;
  await sleep(6500);
  await running.quit();
  await until("the quit", () => running.gone(), 40000);
  await sleep(1000);
}
let status = 0;
try {
  await round("first");
  await round("healthy");
  for (let i = 0; i < BRIEF; i++) {
    if (!find(data)) { results.noFolder = (results.noFolder ?? 0) + 1; await round("no folder left, normal start"); }
    await round("held briefly", HOLD_MS);
  }
  if (!find(data)) await round("no folder left, normal start");
  await round("held for good", 9000);
  await round("first start after it");
  await round("healthy after it");
  const brief = results.filter((r) => r.kind === "held briefly");
  console.log(`${label} on ${os}: healthy ${results[1].kept ? "kept" : "LOST"}; held briefly: kept ${brief.filter((r) => r.kept).length} of ${brief.length}; held for good: ${results.at(-3).kept ? "kept" : "started empty"}; works afterwards: ${results.at(-1).kept ? "yes" : "NO"}${results.noFolder ? `; ran without a folder ${results.noFolder} times` : ""}`);
} catch (error) {
  status = 1;
  console.log(`${label} on ${os}: ERROR in start ${results.length}: ${error.message}${results.holdError ? `; hold: ${results.holdError}` : ""}; store: ${find(data) ? dirname(find(data)).slice(root.length) : "none"}`);
}
process.exit(status);
