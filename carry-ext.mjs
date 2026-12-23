import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { launch, session } from "./scripts/lib/instance.mjs";

const [lab, out] = process.argv.slice(2);
const PORT = 8124;
const folder = join(lab, "extension");
const data = join(lab, "ext-data");
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Carry test", version: "1.0", permissions: ["storage", "unlimitedStorage"], host_permissions: [`http://127.0.0.1:${PORT}/*`], background: { service_worker: "sw.js" } }));
writeFileSync(join(folder, "sw.js"), `
const events = [];
chrome.runtime.onStartup.addListener(() => events.push("startup"));
chrome.runtime.onInstalled.addListener((d) => events.push("installed:" + d.reason));
const open = () => new Promise((ok, no) => { const r = indexedDB.open("carry", 1); r.onupgradeneeded = () => r.result.createObjectStore("s"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const db = await open();
  const idb = await new Promise((ok) => { const r = db.transaction("s").objectStore("s").get("k"); r.onsuccess = () => ok(r.result ?? null); r.onerror = () => ok("error"); });
  const local = (await chrome.storage.local.get("k")).k ?? null;
  const session = (await chrome.storage.session.get("k")).k ?? null;
  await chrome.storage.local.set({ k: "kept" });
  await chrome.storage.session.set({ k: "kept" });
  await new Promise((ok) => { const t = db.transaction("s", "readwrite"); t.objectStore("s").put("kept", "k"); t.oncomplete = ok; });
  await fetch("http://127.0.0.1:${PORT}/ext", { method: "POST", body: JSON.stringify({ id: chrome.runtime.id, events, local, session, idb }) });
})();
`);
let reports = [];
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const part of req) body += part;
  if (req.url === "/ext" && body) reports.push(body);
  res.writeHead(200, { "Access-Control-Allow-Origin": "*", "Content-Type": "text/html" });
  res.end("ok");
});
await new Promise((done) => server.listen(PORT, "127.0.0.1", done));
let seed = session({ tabs: [{ id: "t1", url: `http://127.0.0.1:${PORT}/`, title: "t" }], settings: { defaultProfileId: "default", onboardingCompleted: true, restoreSession: true, warnBeforeQuitting: false } });
for (const [label, app] of [["1 first start, 0.2.52", "stable"], ["2 0.2.52 after a normal restart", "stable"], ["3 replaced by nightly.6", "n6"], ["4 nightly.6 after a normal restart", "n6"], ["5 replaced by nightly.7", "n7"]]) {
  reports = [];
  try {
    const instance = await launch(join(lab, app, "Ardia.app"), { data, js: "none", ready: false, session: seed, onboarded: true, args: [`--load-extension=${folder}`, "--disable-features=DisableLoadExtensionCommandLineSwitch"], log: join(out, `ext-${label[0]}.app.log`) });
    seed = undefined;
    for (let i = 0; i < 60 && !reports.length; i++) await sleep(1000);
    console.log(`extension ${label}: ${reports.join(" ") || "NO REPORT"}`);
    await sleep(8000);
    spawnSync(join(lab, "quit"), [String(instance.pid)]);
    for (let i = 0; i < 60 && !instance.exited; i++) await sleep(500);
    if (!instance.exited) { console.log(`extension ${label}: didn't quit`); instance.kill("SIGKILL"); }
    await sleep(2000);
  } catch (error) { console.log(`extension ${label}: ERROR ${error.message}`); }
}
process.exit(0);
