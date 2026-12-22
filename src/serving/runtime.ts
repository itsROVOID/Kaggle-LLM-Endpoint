import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const API_KEY = process.env.KAGGLE_API_KEY || "";
const TUNNEL_TOKEN = process.env.KAGGLE_TUNNEL_TOKEN || "";
const IDLE_LIMIT = Number(process.env.KAGGLE_IDLE_SECONDS || 1800);
const MODEL_URL =
  "https://huggingface.co/Kujirachan/Loyal-6GB-CHiPS-Abliterated-GGUF/resolve/main/loyal-6gb-CHiPS-Abliterated-Q8_0-edits.gguf";
const CLOUDFLARED_URL =
  "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64";

if (!API_KEY || !TUNNEL_TOKEN) {
  console.error("Missing KAGGLE_API_KEY or KAGGLE_TUNNEL_TOKEN");
  process.exit(1);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findFiles(root: string, basename: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === basename) found.push(full);
    }
  };
  walk(root);
  return found;
}

async function download(url: string, dest: string): Promise<void> {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`download failed (${res.status}): ${url}`);
  if (!res.body) {
    fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  } else {
    await pipeline(Readable.fromWeb(res.body as any), fs.createWriteStream(dest));
  }
}

function tail(file: string, maxBytes: number): string {
  try {
    const text = fs.readFileSync(file, "utf8");
    return text.slice(-maxBytes);
  } catch {
    return "";
  }
}

function linkSharedLibraries(dir: string): void {
  for (const name of fs.readdirSync(dir)) {
    if (!/\.so(\.\d+){3,}$/.test(name)) continue;
    const base = name.replace(/\.so\..*$/, ".so");
    const major = name.replace(/^(.*\.so\.\d+).*$/, "$1");
    for (const link of new Set([base, major])) {
      const target = path.join(dir, link);
      try {
        fs.rmSync(target, { force: true });
      } catch {}
      fs.symlinkSync(name, target);
    }
  }
}

function findLibCuda(): string {
  const r = spawnSync(
    "sh",
    ["-c", "find /usr -name 'libcuda.so.1' 2>/dev/null | head -1"],
    { encoding: "utf8" },
  );
  return (r.stdout || "").trim();
}

process.chdir("/kaggle/working");
const t0 = Date.now();

// Cached prebuilt llama-server from the attached dataset.
const candidates = findFiles("/kaggle/input", "llama-server");
console.log("cache candidates", candidates);
if (!candidates.length) {
  console.log("NO CACHE DATASET");
  process.exit(1);
}

const src = path.dirname(candidates[0]);
console.log("+ copying cached binaries from", src);
fs.mkdirSync("bin", { recursive: true });
fs.cpSync(src, "bin", { recursive: true, force: true });
fs.chmodSync(path.join("bin", "llama-server"), 0o755);
linkSharedLibraries("bin");
console.log("binaries ready");

console.log("+ downloading model");
await download(MODEL_URL, "model.gguf");
console.log("model ready");

console.log("+ downloading cloudflared");
await download(CLOUDFLARED_URL, "cloudflared");
fs.chmodSync("cloudflared", 0o755);

const libcuda = findLibCuda();
console.log("libcuda at", libcuda);
const libraryPath =
  "/kaggle/working/bin" + (libcuda ? ":" + path.dirname(libcuda) : "");

const serverLogFd = fs.openSync("llama-server.log", "w");
const srv = spawn(
  "/kaggle/working/bin/llama-server",
  [
    "-m",
    "/kaggle/working/model.gguf",
    "--host",
    "127.0.0.1",
    "--port",
    "8080",
    "-ngl",
    "99",
    "-fa",
    "on",
    "--jinja",
    "-c",
    "262144",
    "--parallel",
    "1",
    "--batch-size",
    "4096",
    "--ubatch-size",
    "1024",
    "--cache-type-k",
    "q8_0",
    "--cache-type-v",
    "q8_0",
    "--threads",
    "4",
    "--split-mode",
    "layer",
    "--tensor-split",
    "1,1",
    "--ctx-checkpoints",
    "0",
    "--temp",
    "1.0",
    "--top-p",
    "0.95",
    "--top-k",
    "20",
    "--min-p",
    "0",
    "--presence-penalty",
    "1.5",
    "--api-key",
    API_KEY,
    "--alias",
    "loyal-6gb-chips-abliterated",
    "--slots",
    "--metrics",
  ],
  {
    env: { ...process.env, LD_LIBRARY_PATH: libraryPath },
    stdio: ["ignore", serverLogFd, serverLogFd],
  },
);
fs.closeSync(serverLogFd);
console.log("llama-server pid", srv.pid);

let healthy = false;
for (let i = 0; i < 60; i++) {
  await sleep(5000);
  try {
    const resp = await fetch("http://127.0.0.1:8080/health", {
      signal: AbortSignal.timeout(5000),
    });
    if (resp.status === 200) {
      console.log(
        "health",
        resp.status,
        "after",
        Math.floor((Date.now() - t0) / 1000),
        "s",
      );
      healthy = true;
      break;
    }
  } catch {}
  if (srv.exitCode !== null) {
    console.log("SERVER DIED", srv.exitCode);
    console.log(tail("llama-server.log", 4000));
    process.exit(1);
  }
}
if (!healthy) {
  console.log("HEALTH TIMEOUT");
  console.log(tail("llama-server.log", 4000));
  process.exit(1);
}

const tunnelLogFd = fs.openSync("cloudflared.log", "w");
const tun = spawn(
  "/kaggle/working/cloudflared",
  ["tunnel", "--no-autoupdate", "run", "--token", TUNNEL_TOKEN],
  { stdio: ["ignore", tunnelLogFd, tunnelLogFd] },
);
fs.closeSync(tunnelLogFd);
console.log("READY cold_start_s=", Math.floor((Date.now() - t0) / 1000));

let lastActive = Date.now();
let lastLogSize = 0;

for (;;) {
  await sleep(30000);
  let busy = false;
  try {
    const resp = await fetch("http://127.0.0.1:8080/slots", {
      headers: { Authorization: `Bearer ${API_KEY}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const slots = (await resp.json()) as Array<Record<string, any>>;
    busy = Array.isArray(slots) && slots.some((s) => s.is_processing);
    const nPast = Math.max(
      0,
      ...(Array.isArray(slots) ? slots.map((s) => s.n_past || 0) : []),
    );
    if (nPast !== lastLogSize) {
      busy = true;
      lastLogSize = nPast;
    }
  } catch (e) {
    console.log("slots check failed", e);
  }
  if (busy) lastActive = Date.now();
  const idle = Math.floor((Date.now() - lastActive) / 1000);
  if (idle % 300 < 30) {
    console.log("idle_s", idle, "busy", busy);
  }
  if (srv.exitCode !== null || tun.exitCode !== null) {
    console.log("PROCESS DIED srv", srv.exitCode, "tun", tun.exitCode);
    console.log(tail("llama-server.log", 3000));
    process.exit(1);
  }
  if (idle >= IDLE_LIMIT) {
    console.log("IDLE SHUTDOWN after", idle, "s");
    srv.kill("SIGTERM");
    tun.kill("SIGTERM");
    process.exit(0);
  }
}
