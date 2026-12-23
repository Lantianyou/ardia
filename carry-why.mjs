import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, openSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { launch, session } from "./scripts/lib/instance.mjs";

const [lab, out] = process.argv.slice(2);
const PORT = 8127;
const app = join(lab, "stable", "Ardia.app");
const data = join(lab, "why-data");
const ROUNDS = Number(process.env.WHY_ROUNDS ?? 45);
let seen = {}, wrote = {}, order = "";
const page = `<!doctype html><title>why</title><script>(async () => {
  sessionStorage.setItem("s", "x");
  await fetch("/first", { method: "POST", body: JSON.stringify({ ls: localStorage.getItem("a") }) });
  for (;;) { const o = await (await fetch("/order", { cache: "no-store" })).text().catch(() => ""); if (o && o !== localStorage.getItem("a")) { localStorage.setItem("a", o); await fetch("/wrote", { method: "POST", body: o }); } await new Promise((r) => setTimeout(r, 300)); }
})();</script>why`;
const server = http.createServer(async (req, res) => {
  const host = (req.headers.host ?? "").split(".")[0];
  let body = ""; for await (const part of req) body += part;
  res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
  if (req.url === "/first") seen[host] ??= JSON.parse(body).ls;
  if (req.url === "/wrote") wrote[host] = body;
  res.end(req.url === "/" ? page : req.url === "/order" ? order : "ok");
});
await new Promise((done) => server.listen(PORT, done));
const hosts = ["w0", "w1", "w2"];
let seed = session({ windows: hosts.map((_, i) => ({ frame: [20 + i * 60, 40 + i * 40, 600, 500] })), tabs: hosts.map((h, i) => ({ id: h, windowId: `w${i + 1}`, url: `http://${h}.localhost:${PORT}/`, title: h })), settings: { defaultProfileId: "default", onboardingCompleted: true, restoreSession: true, warnBeforeQuitting: false, warnBeforeClosingWindow: false } });
const until = async (what, test, limit) => { for (const end = Date.now() + limit; Date.now() < end; await sleep(50)) { const v = await test(); if (v) return v; } throw new Error(`timed out: ${what}`); };
let lost = 0, checked = 0, explained = 0, expected = null;
for (let round = 1; round <= ROUNDS; round++) {
  seen = {}; wrote = {}; order = "";
  const trace = join(lab, "fs-usage.txt");
  const usage = spawn("sudo", ["fs_usage", "-w", "-f", "filesys", "-t", "9", "Ardia"], { stdio: ["ignore", openSync(trace, "w"), "ignore"] });
  await sleep(700);
  try {
    const instance = await launch(app, { data, js: "none", ready: false, session: seed, onboarded: true, env: { ARDIA_BACKGROUND: null }, log: join(out, `why-${round}.app.log`) });
    seed = undefined;
    await until("pages", () => ["w1", "w2"].some((h) => h in seen), 40000);
    await sleep(1500);
    const gone = expected ? ["w0", "w1", "w2"].filter((h) => expected[h] && h in seen && seen[h] !== expected[h]) : [];
    if (expected) checked++;
    if (gone.length || round === 3) {
      const browser = await instance.browser();
      const stats = [];
      for (const query of ["Storage.LocalStorage", "LevelDB", "Storage.SessionStorage"]) {
        const reply = await browser.send("Browser.getHistograms", { query }).catch((e) => ({ histograms: [], error: e.message }));
        for (const h of reply.histograms ?? []) stats.push(`${h.name} n=${h.count} ${h.buckets.map((b) => `[${b.low}]x${b.count}`).join(" ")}`);
        if (reply.error) stats.push(reply.error);
      }
      browser.close();
      const files = spawnSync("lsof", ["-n", "-p", String(instance.pid)], { encoding: "utf8", maxBuffer: 1 << 26 }).stdout.split("\n");
      await until("the trace", () => usage.exitCode !== null, 15000).catch(() => {});
      const lines = readFileSync(trace, "utf8").split("\n").filter((l) => /Local Storage|Session Storage/.test(l));
      writeFileSync(join(out, `why-${gone.length ? "lost" : "good"}-${round}.txt`), `${stats.join("\n")}\n\nopen files ${files.length}\n\n${lines.join("\n")}\n`);
      if (gone.length) { lost++; explained++; console.log(`restart ${round - 1}: LOST ${gone.join(", ")}; open files ${files.length}\n${stats.filter((s) => /Open|Destroy|Recover|IOError|Lock/.test(s)).join("\n")}\n${lines.filter((l) => /\[\s*\d+\]/.test(l)).slice(0, 25).join("\n")}`); }
    }
    order = `MARK-r${round}`;
    await until("writes", () => Object.keys(wrote).length >= 2, 15000);
    await sleep(4000);
    expected = { ...wrote };
    spawnSync(join(lab, "quit"), [String(instance.pid)]);
    await until("quit", () => instance.exited, 30000);
  } catch (error) { console.log(`round ${round}: ERROR ${error.message}`); spawnSync("pkill", ["-KILL", "-f", `^${app}/Contents/MacOS/`]); expected = null; await sleep(2000); }
  spawnSync("sudo", ["pkill", "fs_usage"]);
  if (explained >= 3) break;
}
console.log(`0.2.52 in a test instance: lost ${lost} of ${checked}`);
process.exit(0);
