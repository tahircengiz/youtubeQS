// Headless browser runner for tools/smoke/smoke-test.html.
// Starts a temporary local HTTP server on an ephemeral port, launches Chrome
// or Chromium with --headless --dump-dom --virtual-time-budget, and exits 0
// iff every smoke check passes. Zero npm dependencies (Node 22 built-ins only).
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function findChromeBinary() {
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) {
    return process.env.CHROME_BIN;
  }
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      let rel = decodeURIComponent(urlPath).replace(/^\/+/, "");
      if (!rel) rel = "tools/smoke/smoke-test.html";
      const filePath = path.resolve(ROOT, rel);
      if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
        res.end(data);
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function runChrome(bin, url, userDataDir) {
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-extensions",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${userDataDir}`,
    "--virtual-time-budget=90000",
    "--dump-dom",
    url,
  ];
  return new Promise((resolve, reject) => {
    execFile(bin, args, { maxBuffer: 20 * 1024 * 1024, timeout: 120_000 }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = stderr;
        reject(err);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

async function main() {
  const chrome = findChromeBinary();
  if (!chrome) {
    console.error("[smoke] Chrome/Chromium binary not found. Set CHROME_BIN to its path.");
    process.exit(1);
  }

  const { server, port } = await startServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "yqs-smoke-"));
  const url = `http://127.0.0.1:${port}/tools/smoke/smoke-test.html`;

  try {
    const { stdout } = await runChrome(chrome, url, userDataDir);
    const failLines = [...stdout.matchAll(/<span class="fail">([\s\S]*?)<\/span>/g)].map((m) => m[1]);
    const summaryMatch = stdout.match(/SUMMARY:\s*(\d+)\s+passed,\s*(\d+)\s+failed/);
    if (!summaryMatch) {
      console.error("[smoke] SUMMARY line not found in dumped DOM.");
      process.exit(1);
    }
    const passed = Number(summaryMatch[1]);
    const failed = Number(summaryMatch[2]);
    if (failLines.length > 0) {
      console.error("[smoke] Failures:");
      for (const line of failLines) console.error("  " + line);
    }
    console.log(`[smoke] SUMMARY: ${passed} passed, ${failed} failed`);
    if (failed > 0 || passed === 0) process.exit(1);
  } finally {
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[smoke] runner failed:", err.message || err);
  if (err.stderr) console.error(err.stderr.slice(0, 1000));
  process.exit(1);
});
