import http from "node:http";
import { writeFileSync } from "node:fs";
import { session } from "./scripts/lib/instance.mjs";
const PORT = 8129, hosts = ["w0", "w1", "w2"];
writeFileSync(process.argv[2], JSON.stringify(session({ windows: hosts.map((_, i) => ({ frame: [20 + i * 60, 40 + i * 40, 600, 500] })), tabs: hosts.map((h, i) => ({ id: h, windowId: `w${i + 1}`, url: `http://${h}.localhost:${PORT}/`, title: h })), settings: { defaultProfileId: "default", onboardingCompleted: true, restoreSession: true, warnBeforeQuitting: false, warnBeforeClosingWindow: false } })));
http.createServer((req, res) => {
  if (req.url.startsWith("/first")) console.log(`${new Date().toISOString()} ${req.headers.host} ${decodeURIComponent(req.url.slice(7))}`);
  if (req.url === "/sw.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); return res.end("self.addEventListener('install', () => self.skipWaiting());"); }
  res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
  res.end(`<title>p</title><script>fetch("/first?" + encodeURIComponent("found " + localStorage.getItem("a"))); localStorage.setItem("a", "kept"); navigator.serviceWorker.register("/sw.js");</script>p`);
}).listen(PORT);
