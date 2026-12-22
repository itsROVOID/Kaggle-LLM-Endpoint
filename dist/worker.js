// src/lib/chat.ts
async function aggregateChat(resp) {
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let id = null;
  let model = null;
  let created = null;
  let finish = null;
  let usage = null;
  let content = "";
  let reasoning = "";
  const toolCalls = /* @__PURE__ */ new Map();
  for (; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      let chunk;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      id = chunk.id ?? id;
      model = chunk.model ?? model;
      created = chunk.created ?? created;
      if (chunk.usage) usage = chunk.usage;
      const ch = chunk.choices && chunk.choices[0];
      if (!ch) continue;
      if (ch.finish_reason) finish = ch.finish_reason;
      const d = ch.delta || {};
      if (d.content) content += d.content;
      if (d.reasoning_content) reasoning += d.reasoning_content;
      for (const tc of d.tool_calls || []) {
        const cur = toolCalls.get(tc.index) || {
          id: tc.id || "",
          type: "function",
          function: { name: "", arguments: "" }
        };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.function.name += tc.function.name;
        if (tc.function?.arguments)
          cur.function.arguments += tc.function.arguments;
        toolCalls.set(tc.index, cur);
      }
    }
  }
  const message = { role: "assistant", content: content || null };
  if (reasoning) message.reasoning_content = reasoning;
  if (toolCalls.size) message.tool_calls = [...toolCalls.values()];
  return {
    id: id || "chatcmpl-aggregated",
    object: "chat.completion",
    created: created || Math.floor(Date.now() / 1e3),
    model,
    choices: [{ index: 0, message, finish_reason: finish || "stop" }],
    usage
  };
}
function keepaliveJson(promise) {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const timer = setInterval(() => {
        try {
          controller.enqueue(enc.encode(" "));
        } catch {
        }
      }, 15e3);
      try {
        const obj = await promise;
        clearInterval(timer);
        controller.enqueue(enc.encode(JSON.stringify(obj)));
      } catch (e) {
        clearInterval(timer);
        controller.enqueue(
          enc.encode(
            JSON.stringify({
              error: { message: String(e), type: "proxy_error" }
            })
          )
        );
      }
      controller.close();
    }
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/json" }
  });
}

// src/lib/http.ts
async function jget(url, headers = {}, timeout = 12e3) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(timeout)
    });
    const text = await r.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    return { status: r.status, body, ms: Date.now() - t0 };
  } catch (e) {
    return { status: 0, body: null, ms: Date.now() - t0, error: String(e) };
  }
}
function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" }
  });
}
function htmlResponse(body) {
  return new Response(body, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}

// src/lib/kernel-status.ts
var STOPPED_STATUSES = /* @__PURE__ */ new Set(["cancelacknowledged", "cancelled", "canceled"]);
var STOPPING_STATUSES = /* @__PURE__ */ new Set(["cancelrequested", "cancelling", "canceling"]);
function statusKey(value) {
  return String(value ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "");
}
function normalizeKernelStatus(value) {
  if (typeof value !== "string") return "unknown";
  const raw = value.trim();
  const key = statusKey(raw);
  if (!key) return "unknown";
  if (STOPPED_STATUSES.has(key)) return "stopped";
  if (STOPPING_STATUSES.has(key)) return "stopping";
  return raw;
}

// virtual:serving-runtime
var serving_runtime_default = '// src/serving/runtime.ts\nimport { spawn, spawnSync } from "node:child_process";\nimport fs from "node:fs";\nimport path from "node:path";\nimport { Readable } from "node:stream";\nimport { pipeline } from "node:stream/promises";\nvar API_KEY = process.env.KAGGLE_API_KEY || "";\nvar TUNNEL_TOKEN = process.env.KAGGLE_TUNNEL_TOKEN || "";\nvar IDLE_LIMIT = Number(process.env.KAGGLE_IDLE_SECONDS || 1800);\nvar MODEL_URL = "https://huggingface.co/Kujirachan/Loyal-6GB-CHiPS-Abliterated-GGUF/resolve/main/loyal-6gb-CHiPS-Abliterated-Q8_0-edits.gguf";\nvar CLOUDFLARED_URL = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64";\nif (!API_KEY || !TUNNEL_TOKEN) {\n  console.error("Missing KAGGLE_API_KEY or KAGGLE_TUNNEL_TOKEN");\n  process.exit(1);\n}\nfunction sleep(ms) {\n  return new Promise((resolve) => setTimeout(resolve, ms));\n}\nfunction findFiles(root, basename) {\n  const found = [];\n  const walk = (dir) => {\n    let entries;\n    try {\n      entries = fs.readdirSync(dir, { withFileTypes: true });\n    } catch {\n      return;\n    }\n    for (const entry of entries) {\n      const full = path.join(dir, entry.name);\n      if (entry.isDirectory()) walk(full);\n      else if (entry.name === basename) found.push(full);\n    }\n  };\n  walk(root);\n  return found;\n}\nasync function download(url, dest) {\n  const res = await fetch(url, { redirect: "follow" });\n  if (!res.ok) throw new Error(`download failed (${res.status}): ${url}`);\n  if (!res.body) {\n    fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));\n  } else {\n    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest));\n  }\n}\nfunction tail(file, maxBytes) {\n  try {\n    const text = fs.readFileSync(file, "utf8");\n    return text.slice(-maxBytes);\n  } catch {\n    return "";\n  }\n}\nfunction linkSharedLibraries(dir) {\n  for (const name of fs.readdirSync(dir)) {\n    if (!/\\.so(\\.\\d+){3,}$/.test(name)) continue;\n    const base = name.replace(/\\.so\\..*$/, ".so");\n    const major = name.replace(/^(.*\\.so\\.\\d+).*$/, "$1");\n    for (const link of /* @__PURE__ */ new Set([base, major])) {\n      const target = path.join(dir, link);\n      try {\n        fs.rmSync(target, { force: true });\n      } catch {\n      }\n      fs.symlinkSync(name, target);\n    }\n  }\n}\nfunction findLibCuda() {\n  const r = spawnSync(\n    "sh",\n    ["-c", "find /usr -name \'libcuda.so.1\' 2>/dev/null | head -1"],\n    { encoding: "utf8" }\n  );\n  return (r.stdout || "").trim();\n}\nprocess.chdir("/kaggle/working");\nvar t0 = Date.now();\nvar candidates = findFiles("/kaggle/input", "llama-server");\nconsole.log("cache candidates", candidates);\nif (!candidates.length) {\n  console.log("NO CACHE DATASET");\n  process.exit(1);\n}\nvar src = path.dirname(candidates[0]);\nconsole.log("+ copying cached binaries from", src);\nfs.mkdirSync("bin", { recursive: true });\nfs.cpSync(src, "bin", { recursive: true, force: true });\nfs.chmodSync(path.join("bin", "llama-server"), 493);\nlinkSharedLibraries("bin");\nconsole.log("binaries ready");\nconsole.log("+ downloading model");\nawait download(MODEL_URL, "model.gguf");\nconsole.log("model ready");\nconsole.log("+ downloading cloudflared");\nawait download(CLOUDFLARED_URL, "cloudflared");\nfs.chmodSync("cloudflared", 493);\nvar libcuda = findLibCuda();\nconsole.log("libcuda at", libcuda);\nvar libraryPath = "/kaggle/working/bin" + (libcuda ? ":" + path.dirname(libcuda) : "");\nvar serverLogFd = fs.openSync("llama-server.log", "w");\nvar srv = spawn(\n  "/kaggle/working/bin/llama-server",\n  [\n    "-m",\n    "/kaggle/working/model.gguf",\n    "--host",\n    "127.0.0.1",\n    "--port",\n    "8080",\n    "-ngl",\n    "99",\n    "-fa",\n    "on",\n    "--jinja",\n    "-c",\n    "262144",\n    "--parallel",\n    "1",\n    "--batch-size",\n    "4096",\n    "--ubatch-size",\n    "1024",\n    "--cache-type-k",\n    "q8_0",\n    "--cache-type-v",\n    "q8_0",\n    "--threads",\n    "4",\n    "--split-mode",\n    "layer",\n    "--tensor-split",\n    "1,1",\n    "--ctx-checkpoints",\n    "0",\n    "--temp",\n    "1.0",\n    "--top-p",\n    "0.95",\n    "--top-k",\n    "20",\n    "--min-p",\n    "0",\n    "--presence-penalty",\n    "1.5",\n    "--api-key",\n    API_KEY,\n    "--alias",\n    "loyal-6gb-chips-abliterated",\n    "--slots",\n    "--metrics"\n  ],\n  {\n    env: { ...process.env, LD_LIBRARY_PATH: libraryPath },\n    stdio: ["ignore", serverLogFd, serverLogFd]\n  }\n);\nfs.closeSync(serverLogFd);\nconsole.log("llama-server pid", srv.pid);\nvar healthy = false;\nfor (let i = 0; i < 60; i++) {\n  await sleep(5e3);\n  try {\n    const resp = await fetch("http://127.0.0.1:8080/health", {\n      signal: AbortSignal.timeout(5e3)\n    });\n    if (resp.status === 200) {\n      console.log(\n        "health",\n        resp.status,\n        "after",\n        Math.floor((Date.now() - t0) / 1e3),\n        "s"\n      );\n      healthy = true;\n      break;\n    }\n  } catch {\n  }\n  if (srv.exitCode !== null) {\n    console.log("SERVER DIED", srv.exitCode);\n    console.log(tail("llama-server.log", 4e3));\n    process.exit(1);\n  }\n}\nif (!healthy) {\n  console.log("HEALTH TIMEOUT");\n  console.log(tail("llama-server.log", 4e3));\n  process.exit(1);\n}\nvar tunnelLogFd = fs.openSync("cloudflared.log", "w");\nvar tun = spawn(\n  "/kaggle/working/cloudflared",\n  ["tunnel", "--no-autoupdate", "run", "--token", TUNNEL_TOKEN],\n  { stdio: ["ignore", tunnelLogFd, tunnelLogFd] }\n);\nfs.closeSync(tunnelLogFd);\nconsole.log("READY cold_start_s=", Math.floor((Date.now() - t0) / 1e3));\nvar lastActive = Date.now();\nvar lastLogSize = 0;\nfor (; ; ) {\n  await sleep(3e4);\n  let busy = false;\n  try {\n    const resp = await fetch("http://127.0.0.1:8080/slots", {\n      headers: { Authorization: `Bearer ${API_KEY}` },\n      signal: AbortSignal.timeout(5e3)\n    });\n    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);\n    const slots = await resp.json();\n    busy = Array.isArray(slots) && slots.some((s) => s.is_processing);\n    const nPast = Math.max(\n      0,\n      ...Array.isArray(slots) ? slots.map((s) => s.n_past || 0) : []\n    );\n    if (nPast !== lastLogSize) {\n      busy = true;\n      lastLogSize = nPast;\n    }\n  } catch (e) {\n    console.log("slots check failed", e);\n  }\n  if (busy) lastActive = Date.now();\n  const idle = Math.floor((Date.now() - lastActive) / 1e3);\n  if (idle % 300 < 30) {\n    console.log("idle_s", idle, "busy", busy);\n  }\n  if (srv.exitCode !== null || tun.exitCode !== null) {\n    console.log("PROCESS DIED srv", srv.exitCode, "tun", tun.exitCode);\n    console.log(tail("llama-server.log", 3e3));\n    process.exit(1);\n  }\n  if (idle >= IDLE_LIMIT) {\n    console.log("IDLE SHUTDOWN after", idle, "s");\n    srv.kill("SIGTERM");\n    tun.kill("SIGTERM");\n    process.exit(0);\n  }\n}\n';

// src/kaggle/python-shim.ts
function base64Utf8(text) {
  const bytes = new TextEncoder().encode(text);
  const chunkSize = 32768;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}
function pyString(value) {
  return JSON.stringify(value);
}
function wrapRuntimeForKaggle(runtimeJs, options) {
  const encoded = base64Utf8(runtimeJs);
  const lines = [
    "import base64, os, pathlib, shutil, subprocess, sys",
    `RUNTIME = base64.b64decode(${pyString(encoded)}).decode("utf-8")`,
    `runtime_path = pathlib.Path("/kaggle/working/${options.filename}")`,
    "runtime_path.write_text(RUNTIME, encoding='utf-8')",
    "node = shutil.which('node') or shutil.which('nodejs')",
    "if not node:",
    "    print('NO NODE RUNTIME FOUND', flush=True); sys.exit(1)",
    "env = dict(os.environ)"
  ];
  for (const [key, value] of Object.entries(options.env || {})) {
    lines.push(`env[${pyString(key)}] = ${pyString(value)}`);
  }
  lines.push("sys.exit(subprocess.call([node, str(runtime_path)], env=env))");
  return `${lines.join("\n")}
`;
}

// src/serving/kernel.ts
function buildServingScript(options) {
  return wrapRuntimeForKaggle(serving_runtime_default, {
    filename: "serving-runtime.mjs",
    env: {
      KAGGLE_API_KEY: options.apiKey,
      KAGGLE_TUNNEL_TOKEN: options.tunnelToken,
      KAGGLE_IDLE_SECONDS: String(options.idleSeconds)
    }
  });
}

// src/lib/script.ts
function renderServingScript(env) {
  return buildServingScript({
    apiKey: env.API_KEY || "",
    tunnelToken: env.TUNNEL_TOKEN || "",
    idleSeconds: 1800
  });
}

// src/lib/kaggle.ts
var KAGGLE = "https://www.kaggle.com/api/v1";
var KERNEL_SLUG = "loyal-6gb-server";
var BUILD_KERNEL_SLUG = "loyal-build-cache";
function fetchKernelStatus(env, slug = KERNEL_SLUG, timeout = 12e3) {
  return jget(
    `${KAGGLE}/kernels/status?userName=${encodeURIComponent(env.KAGGLE_USERNAME)}&kernelSlug=${encodeURIComponent(slug)}`,
    { Authorization: `Bearer ${env.KAGGLE_TOKEN}` },
    timeout
  );
}
async function pushKernel(env) {
  if (!env.TUNNEL_TOKEN) {
    return {
      ok: false,
      status: 500,
      message: "Start/restart needs TUNNEL_TOKEN on the Worker. Redeploy with scripts/setup.ts."
    };
  }
  try {
    const script = renderServingScript(env);
    const r = await fetch(`${KAGGLE}/kernels/push`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.KAGGLE_TOKEN}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        slug: `${env.KAGGLE_USERNAME}/${KERNEL_SLUG}`,
        newTitle: KERNEL_SLUG,
        text: script,
        language: "python",
        kernelType: "script",
        isPrivate: true,
        enableGpu: true,
        enableInternet: true,
        machineShape: "NvidiaTeslaT4",
        datasetDataSources: [`${env.KAGGLE_USERNAME}/loyal-cache`]
      }),
      signal: AbortSignal.timeout(3e4)
    });
    const text = await r.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
    }
    if (r.ok) {
      const st = normalizeKernelStatus(
        body?.status || body?.kernel?.status || "pushed"
      );
      return {
        ok: true,
        status: 200,
        message: `Start requested (${st}). The kernel is booting.`
      };
    }
    const detail = body?.message || body?.error || text.slice(0, 300) || `HTTP ${r.status}`;
    return {
      ok: false,
      status: r.status,
      message: `Kaggle rejected start: ${detail}`
    };
  } catch (e) {
    return { ok: false, status: 502, message: `Start failed: ${e}` };
  }
}
async function deleteKernel(env) {
  try {
    const r = await fetch(
      `${KAGGLE}/kernels/${encodeURIComponent(env.KAGGLE_USERNAME)}/${KERNEL_SLUG}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${env.KAGGLE_TOKEN}` },
        signal: AbortSignal.timeout(3e4)
      }
    );
    const text = await r.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
    }
    if (r.ok) {
      return {
        ok: true,
        status: 200,
        message: "Stop requested. Kernel session deleted."
      };
    }
    const detail = body?.message || body?.error || text.slice(0, 300) || `HTTP ${r.status}`;
    return {
      ok: false,
      status: r.status,
      message: `Kaggle rejected stop: ${detail}`
    };
  } catch (e) {
    return { ok: false, status: 502, message: `Stop failed: ${e}` };
  }
}
async function kernelStatusText(env) {
  const r = await fetchKernelStatus(env);
  return normalizeKernelStatus(r.body?.status);
}
async function restartKernel(env) {
  const stop = await deleteKernel(env);
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 2e3));
    const st = await kernelStatusText(env);
    if (!/RUNNING|QUEUED|PENDING|STARTING/i.test(st)) break;
  }
  const start = await pushKernel(env);
  return {
    ok: start.ok,
    status: start.ok ? 200 : start.status,
    message: start.ok ? `${stop.ok ? "Old session stopped. " : ""}${start.message}` : start.message
  };
}

// src/lib/logs.ts
function logRequest(env, ctx, entry) {
  if (!env.LOGS) return;
  const key = "req:" + String(Date.now()).padStart(14, "0") + ":" + Math.random().toString(36).slice(2, 8);
  ctx.waitUntil(
    env.LOGS.put(key, JSON.stringify(entry), { expirationTtl: 604800 }).catch(
      () => {
      }
    )
  );
}

// src/lib/paths.ts
function normalizePrefix(value) {
  const trimmed = (value || "").replace(/^\/+|\/+$/g, "");
  return trimmed ? `/${trimmed}` : "";
}
function matchesPrefix(pathname, prefix) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}
function stripPrefix(pathname, prefix) {
  if (!prefix) return pathname;
  return pathname.slice(prefix.length) || "/";
}

// virtual:favicon-svg
var favicon_svg_default = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-labelledby="kle-icon-title">\n  <title id="kle-icon-title">KLE \u2014 Kaggle LLM Endpoint</title>\n  <rect width="512" height="512" fill="#06070B"/>\n  <g fill="#EAEAE8" transform="translate(96 96) scale(0.9411764706)">\n    <path d="M0 0h136v68l68-68h136v68l-102 102 102 102v68H204v-68l-68 68H0v-136l34-34-34-34Z"/>\n    <path fill-rule="evenodd" d="M356.68 12.86a12.97 12.97 0 1 0 25.94 0a12.97 12.97 0 1 0-25.94 0ZM358.79 12.86a10.86 10.86 0 1 1 21.72 0a10.86 10.86 0 1 1-21.72 0Z"/>\n    <path d="M376.68 10.8H372.49Q372.44 10.28 372.26 9.85Q372.07 9.43 371.73 9.12Q371.4 8.81 370.94 8.64Q370.47 8.48 369.87 8.48Q368.83 8.48 368.11 8.98Q367.4 9.49 367.03 10.43Q366.66 11.38 366.66 12.7Q366.66 14.1 367.04 15.04Q367.41 15.98 368.13 16.45Q368.84 16.92 369.84 16.92Q370.42 16.92 370.87 16.78Q371.32 16.63 371.66 16.36Q371.99 16.08 372.2 15.69Q372.41 15.3 372.49 14.81L376.68 14.84Q376.61 15.81 376.14 16.81Q375.67 17.81 374.81 18.65Q373.95 19.49 372.69 20.01Q371.43 20.52 369.75 20.52Q367.66 20.52 366 19.62Q364.33 18.72 363.37 16.97Q362.41 15.23 362.41 12.7Q362.41 10.16 363.39 8.41Q364.37 6.67 366.04 5.77Q367.7 4.88 369.75 4.88Q371.2 4.88 372.41 5.27Q373.62 5.67 374.53 6.42Q375.45 7.18 376.01 8.28Q376.56 9.38 376.68 10.8Z"/>\n  </g>\n</svg>\n';

// virtual:favicon-ico-b64
var favicon_ico_b64_default = "AAABAAMAEBAAAAEAIAD7AAAANgAAACAgAAABACAATgEAADEBAAAwMAAAAQAgAMwBAAB/AgAAiVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAsElEQVR4nMxSuw6CMBRFaXDwF3Ry0slRfkpjJxdGEqcaXXywu/At+AdO8AcNkHbiJiSXUp7dOENz78k5Pc3tJc5iaZlgbhnC2ECwSuI/1qv1hp6PlJ6Q2e72QggpJWm9RlMDOOd6Qs1QVzN2b3lSF56vgN0e2No2cbBx3UNT7ftXlRlIyLNMY6qEMPw2DZCZpnkU/cYmADzvAuf7E5Rt58epkyk9fQZQq5NRMZve8hUAAAD//73ceL4AAAAGSURBVAMAe5wxA6EBW28AAAAASUVORK5CYIKJUE5HDQoaCgAAAA1JSERSAAAAIAAAACAIAgAAAPwY7aMAAAEDSURBVHic7JY9DoIwGIarEBy8gk5eQhITzmD0HBqZXBhJnDC6+MPuwkHUATTESSIOijcAVpuQEBNKobSNC89AaPnyPmlT2opSqw140gScqQX/F4jZrvfrgSztdHvJizqbqOo0r2Y8GjqXq+8/cwV4MOkJrnsLgk/aJBMUpkPunvfbJBCUSc9CIihKN4wVlQDPZmsayzUvAUzX9QXyEwMBJh0iCKKU7ZXlPmCRjhYcT+eSjsJ0QDlFcRQV1iBGUH69w1GGYWzbDpnAsg6gNIoywDsYrCJNm8Pnbm/yEuAdzP7kPEeVAwe556QOWgFMR+45eZBNEWk6maBCOqRR3+xqATVfAAAA//9WNLaJAAAABklEQVQDAHCOXmvIrjVyAAAAAElFTkSuQmCCiVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAABgUlEQVR4nOzYvUrDUBTA8aMJFesr6OSSXQULQneHvoW6KQaHLB0LThFd/OgjuOgbVCqohbhWaDrpC1hMOtl4IYtYuOfk5njIcP9bkxv4kab33satLa1AlVqEimVBWBaEZUFYlQO5mnMf72PAWl1b//3RPz70/SPKVZ7ntVq7g0HU6z1QQUU72N+jaPJms+/J5yRNvv4cZwMpTbsd0MePRrHjOHE8/hdQUY0qy7Lh8G3+OAPIQKOpLIhXA+VBBpowPNec5fyVUbq86oZnF5oBoiCl6XRO9WPkQBQNiIGIGpAB0TUqx3FrmtONxjYIahDQ0/PLcr2+tbkBUhpA71C//2hsMtAA5RmapikYZXYhcofUyhAEJ2CUev6SZBpFr4Wu0oHKr1PN5k5Rkw50f3cLpStqkpiH8tt8fdOlDBaaqekmubWMaBJd7Skm6f0QamL+o6jfDebppxJOELobpMT2lZmtXPPxgLg0wAJi1EB5EK9GtWBfCyNZEJYFYVkQVuVAPwAAAP//ICyIqQAAAAZJREFUAwCX4ZWuA434VAAAAABJRU5ErkJggg==";

// src/ui/favicon.ts
function decodeBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
var faviconIco = decodeBase64(favicon_ico_b64_default);
var CACHE_CONTROL = "public, max-age=86400";
function faviconResponse(path) {
  if (path === "/favicon.svg") {
    return new Response(favicon_svg_default, {
      headers: {
        "content-type": "image/svg+xml; charset=utf-8",
        "cache-control": CACHE_CONTROL
      }
    });
  }
  if (path === "/favicon.ico") {
    return new Response(faviconIco, {
      headers: {
        "content-type": "image/x-icon",
        "cache-control": CACHE_CONTROL
      }
    });
  }
  return null;
}

// src/endpoint/proxy.ts
var SERVABLE_API_PATH_RE = /^\/(v1\/|completion|chat|embeddings|tokenize|health|props|slots|metrics)/;
var LOGGED_API_PATH_RE = /^\/(v1\/|completion|chat|embeddings|tokenize)/;
var NOT_RUNNING_RE = /RUNNING|QUEUED/i;
var lastTrigger = 0;
async function handleEndpoint(request, env, ctx) {
  const t0 = Date.now();
  const url = new URL(request.url);
  const prefix = normalizePrefix(env.PUBLIC_PATH);
  const prefixed = prefix !== "" && matchesPrefix(url.pathname, prefix);
  const path = prefixed ? stripPrefix(url.pathname, prefix) : url.pathname;
  const favicon = faviconResponse(path);
  if (favicon) return favicon;
  if (prefix && !prefixed) {
    return new Response("Not found", { status: 404 });
  }
  const auth = request.headers.get("Authorization") || "";
  const authed = auth === `Bearer ${env.API_KEY}`;
  try {
    const isApi = SERVABLE_API_PATH_RE.test(path);
    if (!isApi && env.WEBUI_ENABLED === "false") {
      return new Response("Not found", { status: 404 });
    }
    let aggregate = false;
    let originReq = null;
    if (request.method === "POST" && path === "/v1/chat/completions") {
      try {
        const body = await request.clone().json();
        if (!body.stream) {
          aggregate = true;
          body.stream = true;
          body.stream_options = {
            ...body.stream_options || {},
            include_usage: true
          };
          originReq = new Request(
            `https://${env.ORIGIN_HOST}${path}${url.search}`,
            {
              method: "POST",
              headers: request.headers,
              body: JSON.stringify(body)
            }
          );
        }
      } catch {
      }
    }
    if (aggregate && originReq) {
      const aggregatedOriginReq = originReq;
      let warm = false;
      try {
        const h = await fetch(`https://${env.ORIGIN_HOST}/health`, {
          signal: AbortSignal.timeout(5e3)
        });
        warm = h.status !== 530 && h.status !== 502;
      } catch {
      }
      if (warm) {
        logRequest(env, ctx, {
          t: (/* @__PURE__ */ new Date()).toISOString(),
          method: request.method,
          path,
          status: 200,
          ms: Date.now() - t0,
          authed,
          event: "aggregated"
        });
        return keepaliveJson(
          (async () => {
            for (let i = 0; i < 150; i++) {
              try {
                const sr = await fetch(`https://${env.ORIGIN_HOST}/slots`, {
                  headers: { Authorization: `Bearer ${env.API_KEY}` },
                  signal: AbortSignal.timeout(1e4)
                });
                const slots = await sr.json().catch(() => []);
                if (!slots.some((x) => x.is_processing)) break;
              } catch {
                break;
              }
              await new Promise((r2) => setTimeout(r2, 1e4));
            }
            const r = await fetch(aggregatedOriginReq);
            if (!r.ok) {
              const t = await r.text().catch(() => "");
              return {
                error: {
                  message: t.slice(0, 500) || `origin HTTP ${r.status}`,
                  type: "origin_error",
                  status: r.status
                }
              };
            }
            return aggregateChat(r);
          })()
        );
      }
      originReq = new Request(
        `https://${env.ORIGIN_HOST}${path}${url.search}`,
        request
      );
    }
    if (!originReq) {
      originReq = new Request(
        `https://${env.ORIGIN_HOST}${path}${url.search}`,
        request
      );
    }
    const resp = await fetch(originReq);
    if (resp.status !== 530 && resp.status !== 502) {
      if (LOGGED_API_PATH_RE.test(path)) {
        logRequest(env, ctx, {
          t: (/* @__PURE__ */ new Date()).toISOString(),
          method: request.method,
          path,
          status: resp.status,
          ms: Date.now() - t0,
          authed
        });
      }
      return resp;
    }
    if (!authed) return resp;
  } catch (e) {
    if (!authed) {
      return new Response(JSON.stringify({ error: "unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" }
      });
    }
  }
  const now = Date.now();
  let status = "unknown";
  if (now - lastTrigger > 12e4) {
    status = await kernelStatusText(env);
    if (!NOT_RUNNING_RE.test(status)) {
      lastTrigger = now;
      ctx.waitUntil(pushKernel(env));
      status = "starting";
    }
  } else {
    status = "starting";
  }
  logRequest(env, ctx, {
    t: (/* @__PURE__ */ new Date()).toISOString(),
    method: request.method,
    path,
    status: 503,
    ms: Date.now() - t0,
    authed,
    event: "cold_start",
    kernel_status: status
  });
  return new Response(
    JSON.stringify({
      error: {
        message: "Model server is starting on Kaggle. Retry in 60 seconds.",
        type: "server_starting",
        kernel_status: status
      }
    }),
    {
      status: 503,
      headers: { "Content-Type": "application/json", "Retry-After": "60" }
    }
  );
}

// src/monitor/status.ts
async function statusJson(env) {
  const [quota, kernel, buildKernel, health] = await Promise.all([
    jget(`${KAGGLE}/kernels/quota`, {
      Authorization: `Bearer ${env.KAGGLE_TOKEN}`
    }),
    fetchKernelStatus(env),
    fetchKernelStatus(env, BUILD_KERNEL_SLUG),
    jget(`https://${env.ORIGIN_HOST}/health`)
  ]);
  let models = null;
  let slots = null;
  let metrics = null;
  let props = null;
  if (health.status === 200) {
    const ah = { Authorization: `Bearer ${env.API_KEY}` };
    const [m, s, met, pr] = await Promise.all([
      jget(`https://${env.ORIGIN_HOST}/v1/models`, ah),
      jget(`https://${env.ORIGIN_HOST}/slots`, ah),
      jget(`https://${env.ORIGIN_HOST}/metrics`, ah),
      jget(`https://${env.ORIGIN_HOST}/props`, ah)
    ]);
    if (met.status === 200 && typeof met.body === "string") {
      metrics = {};
      for (const line of met.body.split("\n")) {
        const mm = line.match(/^llamacpp:([a-z_]+)\s+([0-9.eE+-]+)/);
        if (mm) metrics[mm[1]] = parseFloat(mm[2]);
      }
    } else if (met.status === 501) {
      metrics = {
        unavailable: "server started without --metrics; enabled from next cold start"
      };
    }
    if (pr.status === 200 && pr.body) {
      props = {
        total_slots: pr.body.total_slots,
        model_path: pr.body.model_path,
        chat_template: (pr.body.chat_template || "").slice(0, 120),
        build_info: pr.body.build_info
      };
    }
    if (m.status === 200 && m.body?.data?.[0]) {
      const d = m.body.data[0];
      models = { id: d.id, meta: d.meta };
    }
    if (s.status === 200 && Array.isArray(s.body)) {
      slots = s.body.map((x) => ({
        is_processing: !!x.is_processing,
        id_task: x.id_task ?? null,
        n_ctx: x.n_ctx ?? null,
        n_prompt_tokens: x.n_prompt_tokens ?? null,
        n_prompt_tokens_processed: x.n_prompt_tokens_processed ?? null,
        n_prompt_tokens_cache: x.n_prompt_tokens_cache ?? null,
        n_decoded: x.next_token?.[0]?.n_decoded ?? null
      }));
    }
  }
  const g = quota.body?.gpuQuota;
  const used = g ? g.timeUsed?.seconds || 0 : null;
  const total = g ? g.totalTimeAllowed?.seconds || 0 : null;
  const out = {
    checked_at: (/* @__PURE__ */ new Date()).toISOString(),
    endpoint: {
      url: env.PUBLIC_URL || "",
      origin_health_status: health.status,
      origin_latency_ms: health.ms,
      up: health.status === 200
    },
    kernel: {
      slug: `${env.KAGGLE_USERNAME}/${KERNEL_SLUG}`,
      status: normalizeKernelStatus(kernel.body?.status),
      failure_message: kernel.body?.failureMessage || ""
    },
    build_kernel: {
      slug: `${env.KAGGLE_USERNAME}/${BUILD_KERNEL_SLUG}`,
      status: normalizeKernelStatus(buildKernel.body?.status)
    },
    gpu_quota: g ? {
      used_seconds: used,
      total_seconds: total,
      remaining_seconds: total - used,
      used_hours: +(used / 3600).toFixed(2),
      total_hours: +(total / 3600).toFixed(2),
      remaining_hours: +((total - used) / 3600).toFixed(2),
      refresh_time: quota.body.quotaRefreshTime
    } : null,
    model: models,
    slots,
    metrics,
    props,
    recent_requests: null,
    api_key: env.MONITOR_PATH ? env.API_KEY : null,
    model_id: "loyal-6gb-chips-abliterated",
    idle_shutdown_minutes: 30,
    session_cap_hours: 12
  };
  if (env.LOGS) {
    try {
      const list = await env.LOGS.list({ prefix: "req:", limit: 1e3 });
      const keys = list.keys.map((k) => k.name).sort().slice(-50).reverse();
      const vals = await Promise.all(keys.map((k) => env.LOGS.get(k, "json")));
      out.recent_requests = vals.filter(Boolean);
    } catch {
    }
  }
  return out;
}

// virtual:ui-page
var ui_page_default = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Kaggle Monitor</title>
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600;9..40,700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
:root{
  color-scheme:dark;
  --bg:#0a0a0a; --panel:#0f0f0f; --panel-2:#151515; --card:#121212;
  --hover:#1c1c1c; --active:#1f1f1f;
  --text:#fafafa; --muted:#b2b2b6; --faint:#87878c;
  --border:#202020; --border-2:#2d2d2d; --focus:#55555b;
  --red:#f05252;
  --inverse:#fafafa; --inverse-text:#0a0a0a;
  --selection-bg:#d8d8dc; --selection-text:#090909;
  --shadow:0 14px 40px rgba(0,0,0,.55);
  --ease:cubic-bezier(.22,1,.36,1);
  --dur:.28s;
}
html[data-theme="light"]{
  color-scheme:light;
  --bg:#f6f6f7; --panel:#ffffff; --panel-2:#f1f1f3; --card:#ffffff;
  --hover:#ededf0; --active:#e6e6ea;
  --text:#18181b; --muted:#5f5f67; --faint:#85858d;
  --border:#e2e2e6; --border-2:#d2d2d8; --focus:#9a9aa3;
  --red:#dc2626;
  --inverse:#18181b; --inverse-text:#fafafa;
  --selection-bg:#18181b; --selection-text:#fafafa;
  --shadow:0 14px 40px rgba(0,0,0,.16);
}
*{box-sizing:border-box}
html,body{height:100%}
html{scrollbar-color:var(--border-2) transparent}
body{
  font-family:"DM Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  font-size:13.5px;font-weight:450;
  background:var(--bg);color:var(--text);margin:0;
  letter-spacing:-.005em;text-rendering:optimizeLegibility;
  transition:background-color .25s var(--ease),color .25s var(--ease);
}
body.no-scroll{overflow:hidden}
::selection{background:var(--selection-bg);color:var(--selection-text)}
button,select,input{font:inherit}
.app{
  display:grid;grid-template-columns:248px minmax(0,1fr);min-height:100vh;
  transition:grid-template-columns var(--dur) var(--ease);
}
/* sidebar */
aside{
  background:var(--panel);border-right:1px solid var(--border);
  padding:18px 14px;display:flex;flex-direction:column;gap:4px;position:sticky;
  top:0;height:100vh;overflow:visible;z-index:40;width:248px;
  transition:width var(--dur) var(--ease),padding var(--dur) var(--ease),transform .3s var(--ease),background-color .25s var(--ease),border-color .25s var(--ease);
}
.brand{display:flex;align-items:center;justify-content:space-between;gap:8px;
  padding:4px 4px 18px 8px}
.brand b{
  font-size:14.5px;font-weight:600;letter-spacing:-.015em;white-space:nowrap;
  max-width:160px;overflow:hidden;
  transition:opacity .18s var(--ease),max-width var(--dur) var(--ease);
}
.icon-btn.side-toggle{
  width:32px;height:32px;flex:none;background:transparent;border:none;
  color:var(--muted);border-radius:8px;
}
.icon-btn.side-toggle:hover{background:transparent;color:var(--text)}
.side-toggle svg{width:17px;height:17px}
.icon-btn.sidebar-close{display:none}
.navlabel{
  color:var(--faint);font-size:11px;font-weight:500;padding:12px 10px 6px;
  letter-spacing:.03em;overflow:hidden;white-space:nowrap;
  transition:opacity .18s var(--ease),height var(--dur) var(--ease),padding var(--dur) var(--ease);
}
.navitem{
  display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:9px;
  color:var(--muted);cursor:pointer;font-weight:500;border:1px solid transparent;
  background:none;font-size:13px;text-align:left;width:100%;
  transition:background .16s var(--ease),color .16s var(--ease),border-color .16s var(--ease),padding var(--dur) var(--ease),gap var(--dur) var(--ease);
}
.navitem span{
  white-space:nowrap;display:inline-block;overflow:hidden;
  transition:opacity .16s var(--ease),width var(--dur) var(--ease);
}
.navitem svg{width:17px;height:17px;flex:none}
.navitem:hover{background:var(--hover);color:var(--text)}
.navitem.active{background:var(--active);color:var(--text);border-color:var(--border-2)}
.sidebar-foot{
  margin-top:auto;padding:12px 2px 2px;border-top:1px solid var(--border);
  display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;
  transition:padding var(--dur) var(--ease),border-color .25s var(--ease);
}
.github-link{width:35px;height:35px;text-decoration:none;border-radius:9px}
.github-link svg{width:16px;height:16px}
.scrim{display:none}
.mobilebar{display:none}
/* collapsed sidebar (desktop only) */
@media (min-width:901px){
  .app.collapsed{grid-template-columns:64px minmax(0,1fr)}
  .app.collapsed aside{width:64px;padding:16px 10px;align-items:center}
  .app.collapsed .brand{justify-content:center;gap:0;padding:4px 0 18px;width:100%}
  .app.collapsed .brand b{opacity:0;max-width:0;width:0}
  .app.collapsed .navlabel{opacity:0;height:0;padding:0}
  .app.collapsed .navitem{width:40px;height:40px;justify-content:center;padding:0;gap:0;border-radius:11px;flex:none}
  .app.collapsed .navitem span{opacity:0;width:0}
  .app.collapsed .navitem svg{width:18px;height:18px}
  .app.collapsed .sidebar-foot{flex-direction:column;align-items:center;gap:6px;padding:12px 0 0}
  .app.collapsed .theme-controls{justify-content:center}
  .app.collapsed .theme-switch{display:none}
  .app.collapsed .theme-collapsed{display:block}
  .app.collapsed .github-link{width:36px;height:36px}
}
/* main */
main{padding:24px 28px 44px;min-width:0}
.headrow{display:flex;align-items:center;justify-content:space-between;gap:14px;
  flex-wrap:wrap;margin-bottom:22px}
h1{font-size:23px;font-weight:600;letter-spacing:-.02em;margin:0;line-height:1.2}
.sub{color:var(--muted);font-size:12.5px;margin-top:3px}
.checked,.count{color:var(--muted);font-size:12px;white-space:nowrap;margin-left:auto}
.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:12px}
.card{background:var(--card);border:1px solid var(--border);border-radius:15px;padding:16px;min-width:0}
.section-card{margin-bottom:12px}
.label{color:var(--muted);font-size:12.5px;font-weight:500;display:flex;align-items:center;gap:7px}
.label svg{width:14px;height:14px;flex:none}
.big{
  font-size:24px;font-weight:600;letter-spacing:-.02em;margin:8px 0 0;
  display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 9px;
  overflow-wrap:anywhere;line-height:1.15;
}
.bigmeta{
  color:var(--muted);font-size:12px;font-weight:450;letter-spacing:0;
  line-height:1.4;overflow-wrap:anywhere;
}
.detail{color:var(--muted);font-size:12.5px;line-height:1.55;overflow-wrap:anywhere}
.detail b{color:var(--text);font-weight:600}
.dot{width:9px;height:9px;border-radius:50%;flex:none}
.up{background:var(--inverse);box-shadow:0 0 0 3px rgba(250,250,250,.14)}
.down{background:var(--red);box-shadow:0 0 0 3px rgba(240,82,82,.16)}
.bar{height:6px;background:var(--border-2);border-radius:999px;overflow:hidden;margin-top:12px}
.bar>div{height:100%;background:var(--inverse);border-radius:999px;transition:width .6s var(--ease)}
code{background:var(--panel-2);border:1px solid var(--border-2);padding:1px 7px;
  border-radius:7px;font-size:12px;overflow-wrap:anywhere}
/* connection section */
.conn-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px}
.field{min-width:0}
.keyrow{display:flex;align-items:center;gap:7px;margin-top:10px;min-width:0}
.key{
  font-family:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;
  font-size:11.5px;font-weight:400;
  background:var(--panel-2);border:1px solid var(--border-2);border-radius:10px;
  padding:8px 10px;overflow-wrap:anywhere;flex:1;min-width:0;line-height:1.5;min-height:35px;
  display:flex;align-items:center;
}
button{font:inherit}
.btn{
  font-size:12px;font-weight:550;cursor:pointer;background:var(--inverse);color:var(--inverse-text);
  border:1px solid var(--inverse);border-radius:9px;padding:7px 12px;display:inline-flex;
  align-items:center;gap:6px;
  transition:background .16s var(--ease),border-color .16s var(--ease),opacity .16s var(--ease),transform .12s var(--ease);
}
.btn[hidden]{display:none}
.btn svg{width:13px;height:13px;flex:none}
.btn:hover{opacity:.9}
.btn:active{transform:scale(.98)}
.btn.ghost{background:var(--panel-2);color:var(--text);border-color:var(--border-2)}
.btn.ghost:hover{background:var(--hover);opacity:1}
.btn:disabled{opacity:.4;cursor:not-allowed}
.btn.ghost:disabled:hover{background:var(--panel-2)}
.icon-btn{
  width:35px;height:35px;flex:none;padding:0;display:inline-flex;align-items:center;
  justify-content:center;cursor:pointer;background:var(--panel-2);color:var(--text);
  border:1px solid var(--border-2);border-radius:9px;
  transition:background .16s var(--ease),color .16s var(--ease),border-color .16s var(--ease),opacity .16s var(--ease);
}
.icon-btn svg{width:15px;height:15px}
.icon-btn:hover{background:var(--hover)}
.icon-btn.copied{color:var(--text);background:var(--active)}
button:focus-visible,select:focus-visible,input:focus-visible,a:focus-visible,[tabindex]:focus-visible,.dropdown-option:focus-visible{
  outline:1px solid var(--focus);outline-offset:2px;
}
/* kernel actions */
.actions{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:12px}
.action-msg{margin-top:9px;font-size:11.5px;line-height:1.5;color:var(--muted);min-height:0;overflow-wrap:anywhere}
.action-msg:empty{display:none}
.action-msg.ok{color:var(--text)}
.action-msg.err{color:var(--red)}
/* metrics + props */
.server-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-bottom:12px}
.panel{padding:0;overflow:hidden;display:flex;flex-direction:column;transition:border-color .22s var(--ease)}
.panel-head{padding:13px 16px;border-bottom:1px solid var(--border);color:var(--muted);transition:color .2s var(--ease)}
.data-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;background:var(--border);flex:1;grid-auto-rows:minmax(0,1fr)}
#props-detail{grid-template-columns:repeat(2,minmax(0,1fr))}
.metric-tile,.fact{background:var(--card);padding:13px 16px;min-width:0;display:flex;flex-direction:column;justify-content:center;transition:background-color .2s var(--ease)}
@media (hover:hover){
  .panel:hover{border-color:var(--border-2)}
  .panel:hover .panel-head{color:var(--text)}
  .panel:hover .metric-tile,.panel:hover .fact{background:var(--panel-2)}
}
.mk{color:var(--muted);font-size:11px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mv{font-size:17px;font-weight:600;letter-spacing:-.015em;margin-top:4px;
  overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.fact .mv{font-size:11.5px;font-weight:500;line-height:1.5;letter-spacing:0}
.fact .mv.mono{font-family:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
.empty{color:var(--muted);font-size:12.5px;line-height:1.6;grid-column:1/-1;background:var(--card);padding:24px 16px}
/* logs */
.log-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.log-search{display:flex;align-items:center;gap:8px;background:var(--panel-2);
  border:1px solid var(--border-2);border-radius:9px;padding:0 10px;height:35px;
  flex:1 1 200px;min-width:160px;color:var(--muted);
  transition:border-color .16s var(--ease),background-color .16s var(--ease)}
.log-search:focus-within{border-color:var(--focus)}
.log-search svg{width:14px;height:14px;flex:none}
.log-search input{background:none;border:none;outline:none;color:var(--text);
  font:inherit;font-size:12px;width:100%;height:100%;min-width:0}
.log-search input::placeholder{color:var(--faint)}
/* custom dropdowns */
.dropdown{position:relative;display:inline-block;min-width:0}
.dropdown-trigger{
  height:35px;display:inline-flex;align-items:center;justify-content:space-between;gap:10px;
  background:var(--panel-2);color:var(--text);border:1px solid var(--border-2);border-radius:9px;
  font-size:12px;font-weight:450;padding:0 10px 0 11px;cursor:pointer;min-width:150px;
  transition:border-color .16s var(--ease),background-color .16s var(--ease),color .16s var(--ease);
}
.dropdown-trigger:hover{background:var(--hover)}
.dropdown.open .dropdown-trigger{border-color:var(--focus);background:var(--hover)}
.dropdown .chevron{width:12px;height:12px;flex:none;color:var(--muted);transition:transform .2s var(--ease)}
.dropdown.open .chevron{transform:rotate(180deg)}
.dropdown-value{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dropdown-menu{
  position:absolute;top:calc(100% + 6px);left:0;min-width:100%;width:max-content;max-width:260px;
  padding:6px;background:var(--panel);border:1px solid var(--border-2);border-radius:12px;
  box-shadow:var(--shadow);opacity:0;visibility:hidden;pointer-events:none;
  transform:translateY(-4px) scale(.98);transform-origin:top left;
  transition:opacity .16s var(--ease),transform .22s var(--ease),visibility .16s;z-index:60;
}
.dropdown.open .dropdown-menu{opacity:1;visibility:visible;pointer-events:auto;transform:translateY(0) scale(1)}
.dropdown-menu-up{top:auto;bottom:calc(100% + 8px);transform:translateY(4px) scale(.98);transform-origin:bottom left}
.dropdown.open .dropdown-menu-up{transform:translateY(0) scale(1)}
.dropdown-option{
  width:100%;display:flex;align-items:center;justify-content:space-between;gap:14px;
  background:transparent;border:none;border-radius:8px;color:var(--muted);
  font-size:12px;font-weight:450;padding:8px 10px;text-align:left;cursor:pointer;
  transition:background-color .14s var(--ease),color .14s var(--ease);
}
.dropdown-option:hover,.dropdown-option:focus-visible{background:var(--hover);color:var(--text);outline:none}
.dropdown-option.selected{background:var(--active);color:var(--text);font-weight:550}
.dropdown-option.selected::after{content:"";width:5px;height:5px;border-radius:50%;background:currentColor;flex:none;opacity:.75}
.theme-controls{display:flex;align-items:center;min-width:0}
.theme-switch{display:flex;align-items:center;gap:7px;min-width:0;flex:none}
.theme-collapsed{display:none}
.theme-button{
  width:36px;height:36px;min-width:0;padding:0;justify-content:center;gap:0;
  background:var(--panel-2);border-color:var(--border-2);color:var(--muted);
}
.theme-button:hover{background:var(--hover);color:var(--text)}
.theme-mark{width:16px;height:16px;display:inline-flex;align-items:center;justify-content:center;flex:none}
.theme-mark svg{width:16px;height:16px}
.theme-collapsed .dropdown-menu{width:132px;max-width:none}
.theme-icon{width:15px;height:15px;display:inline-flex;align-items:center;justify-content:center;flex:none;color:var(--faint);transition:color .2s var(--ease)}
.theme-icon svg{width:15px;height:15px}
html[data-theme="dark"] .theme-moon,
html:not([data-theme]) .theme-moon{color:var(--text)}
html[data-theme="light"] .theme-sun{color:var(--text)}
.theme-toggle{
  position:relative;width:38px;height:22px;flex:none;padding:0;border:none;border-radius:7px;
  background:var(--border-2);cursor:pointer;
  transition:background-color .22s var(--ease);
}
.theme-toggle[aria-checked="true"]{background:var(--inverse)}
.theme-knob{
  position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:5px;
  background:var(--inverse-text);box-shadow:0 1px 4px rgba(0,0,0,.28);
  transition:transform .24s var(--ease);
}
.theme-toggle[aria-checked="true"] .theme-knob{transform:translateX(16px)}
.toolbar-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-left:auto}
.table-wrap{overflow-x:auto;border:1px solid var(--border);border-radius:12px}
.logtable{width:100%;min-width:680px;border-collapse:collapse}
.logtable th{text-align:left;font-size:10.5px;font-weight:600;text-transform:uppercase;
  letter-spacing:.05em;color:var(--faint);background:var(--panel-2);
  padding:9px 11px;border-bottom:1px solid var(--border);white-space:nowrap}
.logtable td{padding:9px 11px;border-bottom:1px solid var(--border);
  font-size:12px;vertical-align:top}
.logtable tbody tr:last-child td{border-bottom:none}
.logtable tbody tr{transition:background .14s var(--ease)}
.logtable tbody tr:hover{background:var(--hover)}
.mono{font-family:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
.muted{color:var(--muted)}
.pathcell{overflow-wrap:anywhere;min-width:180px}
.statuspill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;
  font-weight:600;border:1px solid var(--border-2);background:var(--panel-2);color:var(--text);
  font-variant-numeric:tabular-nums}
.statuspill.ok{color:var(--text);background:var(--panel-2);border-color:var(--border-2)}
.statuspill.warn{color:var(--text);background:var(--panel-2);border-color:var(--border-2)}
.statuspill.err{color:var(--red);background:var(--panel-2);border-color:var(--border-2)}
.logtable td.empty{text-align:center;color:var(--muted);padding:24px 12px}
.view{display:none;opacity:0}
.view.active{display:block;opacity:1;animation:viewIn .28s var(--ease)}
@keyframes viewIn{
  from{opacity:0;transform:translateY(5px)}
  to{opacity:1;transform:translateY(0)}
}
@media (max-width:1100px){
  .stats{grid-template-columns:repeat(3,minmax(0,1fr))}
}
@media (max-width:900px){
  .app{display:block}
  aside{
    position:fixed;top:0;left:0;bottom:0;width:264px;height:100vh;
    transform:translateX(-100%);transition:transform .3s var(--ease),box-shadow .3s var(--ease);
    padding:18px 14px;
  }
  .app.drawer-open aside{transform:translateX(0);box-shadow:0 0 40px rgba(0,0,0,.6)}
  .side-toggle,.icon-btn.side-toggle{display:none}
  .icon-btn.sidebar-close{
    display:inline-flex;width:32px;height:32px;flex:none;background:transparent;border:none;
    color:var(--muted);border-radius:8px;
  }
  .icon-btn.sidebar-close:hover{background:transparent;color:var(--text)}
  .icon-btn.sidebar-close svg{width:16px;height:16px}
  .scrim{
    display:block;position:fixed;inset:0;background:rgba(0,0,0,.55);
    opacity:0;pointer-events:none;transition:opacity .24s var(--ease);z-index:35;
  }
  .app.drawer-open .scrim{opacity:1;pointer-events:auto}
  .mobilebar{display:flex;align-items:center;gap:10px;margin-bottom:14px}
  .mobilebar b{font-size:13.5px;font-weight:600;letter-spacing:-.015em}
  .mobilebar .icon-btn{width:33px;height:33px}
  main{padding:15px 15px 40px}
  .view .headrow h1{display:none}
  .headrow{margin-bottom:18px}
  .stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .stats > .card:last-child{grid-column:1/-1}
  .server-grid{grid-template-columns:minmax(0,1fr);gap:10px}
  .toolbar-actions{margin-left:0}
}
@media (max-width:640px){
  body{font-size:13px}
  h1{font-size:19px}
  .sub{font-size:12px}
  .checked,.count{font-size:11px}
  .card{padding:13px;border-radius:13px}
  .panel{padding:0}
  .panel-head{padding:12px 13px}
  .label{font-size:12px}
  .label svg{width:13px;height:13px}
  .big{font-size:20px;margin:6px 0 0;gap:3px 7px}
  .bigmeta{font-size:11.5px}
  .detail{font-size:11.5px}
  .stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin-bottom:10px}
  .stats > .card:last-child{grid-column:1/-1}
  .server-grid{gap:9px;margin-bottom:10px}
  .section-card{margin-bottom:10px}
  .actions{gap:6px;margin-top:10px}
  .actions .btn{padding:6px 9px;font-size:11px;gap:4px}
  .btn svg{width:12px;height:12px}
  .key{font-size:10.5px;padding:7px 8px;min-height:33px}
  .icon-btn{width:33px;height:33px}
  .icon-btn svg{width:14px;height:14px}
  .conn-grid{grid-template-columns:minmax(0,1fr);gap:13px}
  .data-grid,#props-detail{grid-template-columns:repeat(2,minmax(0,1fr))}
  .metric-tile,.fact{padding:11px 12px}
  .mv{font-size:15px}
  .dropdown{flex:1 1 120px}
  .dropdown-trigger{width:100%;min-width:0;font-size:11.5px}
  .toolbar-actions{width:100%}
  .toolbar-actions .btn{flex:1 1 auto;justify-content:center}
}
@media (max-width:380px){
  .big{font-size:18px}
  .stats{gap:7px}
  .card{padding:11px}
  .panel{padding:0}
  .label{font-size:11px;gap:5px}
  .detail{font-size:11px}
}
@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{
    animation-duration:.01ms!important;
    transition-duration:.01ms!important;
    scroll-behavior:auto!important;
  }
}

</style>
</head>
<body>
<div class="app" id="app">
  <div class="scrim" id="scrim"></div>
  <aside id="sidebar">
    <div class="brand">
      <b>Kaggle Monitor</b>
      <button class="icon-btn side-toggle" id="side-toggle" type="button" title="Collapse sidebar" aria-label="Collapse sidebar">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="4"/>
          <path d="M9 4v16"/>
          <path d="M4 8a4 4 0 0 1 4-4h1v16H8a4 4 0 0 1-4-4V8z" fill="currentColor" stroke="none"/>
        </svg>
      </button>
      <button class="icon-btn sidebar-close" id="sidebar-close" type="button" title="Close menu" aria-label="Close menu">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
      </button>
    </div>
    <div class="navlabel">Platform</div>
    <button class="navitem active" data-view="dashboard" title="Dashboard">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>
      <span>Dashboard</span>
    </button>
    <button class="navitem" data-view="logs" title="Logs">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8"/></svg>
      <span>Logs</span>
    </button>
    <div class="sidebar-foot">
      <div class="theme-controls">
        <div class="theme-switch">
          <span class="theme-icon theme-sun" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2.2M12 19.8V22M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2 12h2.2M19.8 12H22M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/></svg>
          </span>
          <button class="theme-toggle" id="theme-toggle" type="button" role="switch" aria-checked="true" aria-label="Switch to light theme" title="Switch to light theme">
            <span class="theme-knob"></span>
          </button>
          <span class="theme-icon theme-moon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.6 6.6 0 0 0 10.7 10.7z"/></svg>
          </span>
        </div>
        <div class="dropdown theme-collapsed" id="dd-theme" data-dropdown="theme" data-value="dark">
          <button class="dropdown-trigger theme-button" id="theme-menu-trigger" type="button" aria-haspopup="listbox" aria-expanded="false" aria-label="Theme" title="Theme">
            <span class="theme-mark" id="theme-mark" aria-hidden="true"></span>
          </button>
          <div class="dropdown-menu dropdown-menu-up" role="listbox" aria-label="Theme">
            <button class="dropdown-option selected" type="button" role="option" aria-selected="true" data-value="dark">Dark</button>
            <button class="dropdown-option" type="button" role="option" aria-selected="false" data-value="light">Light</button>
          </div>
        </div>
      </div>
      <a class="icon-btn github-link" href="https://github.com/itsROVOID/Kaggle-LLM-Endpoint" target="_blank" rel="noopener noreferrer" title="GitHub repository" aria-label="GitHub repository">
        <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>
      </a>
    </div>
  </aside>

  <main>
    <div class="mobilebar">
      <button class="icon-btn" id="menu-btn" type="button" title="Open menu" aria-label="Open menu" aria-expanded="false">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg>
      </button>
      <b id="mobile-title">Kaggle Monitor</b>
    </div>

    <section class="view active" id="view-dashboard">
      <div class="headrow">
        <h1>Kaggle Monitor</h1>
        <span class="checked" id="checked">loading\u2026</span>
      </div>

      <div class="stats">
        <div class="card">
          <div class="label">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2"/></svg>
            GPU session (kernel)
          </div>
          <div class="big"><span id="kernel-state">\u2026</span><span class="bigmeta" id="kernel-meta"></span></div>
          <div class="actions">
            <button class="btn" id="btn-start" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 3 20 12 6 21 6 3"/></svg>Start</button>
            <button class="btn ghost" id="btn-stop" type="button" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>Stop</button>
            <button class="btn ghost" id="btn-restart" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg>Restart</button>
          </div>
          <div class="action-msg" id="kernel-action-msg"></div>
        </div>
        <div class="card">
          <div class="label">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="2" y="7" width="16" height="10" rx="2"/><path d="M22 11v2M6 11v2M10 11v2M14 11v2"/></svg>
            GPU quota remaining
          </div>
          <div class="big"><span id="quota-big">\u2026</span><span class="bigmeta" id="quota-meta"></span></div>
          <div class="bar"><div id="quota-bar" style="width:0%"></div></div>
        </div>
        <div class="card">
          <div class="label">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a7 7 0 0 1 7 7c0 2.4-1.2 4.2-2.6 5.6-.9.9-1.4 2.1-1.4 3.4H9c0-1.3-.5-2.5-1.4-3.4C6.2 13.2 5 11.4 5 9a7 7 0 0 1 7-7z"/><path d="M9 22h6"/></svg>
            Model / slot
          </div>
          <div class="big"><span id="model-big">\u2026</span><span class="bigmeta" id="model-meta"></span></div>
        </div>
      </div>

      <div class="card section-card">
        <div class="conn-grid">
          <div class="field">
            <div class="label">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
              Endpoint
            </div>
            <div class="keyrow">
              <code class="key" id="endpoint-url">your endpoint</code>
              <button class="icon-btn" id="endpoint-copy" type="button" title="Copy endpoint URL" aria-label="Copy endpoint URL"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>
            </div>
          </div>
          <div class="field">
            <div class="label">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L19 3m-4 1 3 3"/></svg>
              API key
            </div>
            <div class="keyrow">
              <span class="key" id="api-key">\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022</span>
              <button class="icon-btn" id="key-toggle" type="button" title="Show API key" aria-label="Show API key"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg></button>
              <button class="icon-btn" id="key-copy" type="button" title="Copy API key" aria-label="Copy API key"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>
            </div>
          </div>
          <div class="field">
            <div class="label">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2l9 5-9 5-9-5 9-5z"/><path d="M3 12l9 5 9-5"/><path d="M3 17l9 5 9-5"/></svg>
              Model ID
            </div>
            <div class="keyrow">
              <span class="key" id="model-id">\u2026</span>
              <button class="icon-btn" id="model-copy" type="button" title="Copy model ID" aria-label="Copy model ID"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>
            </div>
          </div>
        </div>
      </div>

      <div class="server-grid">
        <div class="card panel">
          <div class="label panel-head">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"/><path d="M7 15l4-6 4 3 5-8"/></svg>
            Server metrics (llama.cpp)
          </div>
          <div class="data-grid" id="metrics-grid"></div>
        </div>
        <div class="card panel">
          <div class="label panel-head">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.2 2.2M16.9 16.9l2.2 2.2M19.1 4.9l-2.2 2.2M7.1 16.9l-2.2 2.2"/></svg>
            Server props
          </div>
          <div class="data-grid" id="props-detail"></div>
        </div>
      </div>
    </section>

    <section class="view" id="view-logs">
      <div class="headrow">
        <div><h1>Logs</h1><div class="sub">Recent API requests via the endpoint \xB7 last 7 days</div></div>
        <span class="count" id="log-count"></span>
      </div>
      <div class="card">
        <div class="log-toolbar">
          <div class="log-search">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
            <input id="log-search" type="search" placeholder="Search path, method, status\u2026" aria-label="Search logs">
          </div>
          <div class="dropdown" id="dd-log-method" data-dropdown="log-method" data-value="">
            <button class="dropdown-trigger" type="button" aria-haspopup="listbox" aria-expanded="false" aria-label="Filter by method">
              <span class="dropdown-value">All methods</span>
              <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
            </button>
            <div class="dropdown-menu" role="listbox" aria-label="Filter by method">
              <button class="dropdown-option selected" type="button" role="option" aria-selected="true" data-value="">All methods</button>
              <button class="dropdown-option" type="button" role="option" aria-selected="false" data-value="GET">GET</button>
              <button class="dropdown-option" type="button" role="option" aria-selected="false" data-value="POST">POST</button>
              <button class="dropdown-option" type="button" role="option" aria-selected="false" data-value="PUT">PUT</button>
              <button class="dropdown-option" type="button" role="option" aria-selected="false" data-value="DELETE">DELETE</button>
              <button class="dropdown-option" type="button" role="option" aria-selected="false" data-value="OPTIONS">OPTIONS</button>
            </div>
          </div>
          <div class="dropdown" id="dd-log-status" data-dropdown="log-status" data-value="">
            <button class="dropdown-trigger" type="button" aria-haspopup="listbox" aria-expanded="false" aria-label="Filter by status">
              <span class="dropdown-value">All statuses</span>
              <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
            </button>
            <div class="dropdown-menu" role="listbox" aria-label="Filter by status">
              <button class="dropdown-option selected" type="button" role="option" aria-selected="true" data-value="">All statuses</button>
              <button class="dropdown-option" type="button" role="option" aria-selected="false" data-value="2xx">2xx</button>
              <button class="dropdown-option" type="button" role="option" aria-selected="false" data-value="3xx">3xx</button>
              <button class="dropdown-option" type="button" role="option" aria-selected="false" data-value="4xx">4xx</button>
              <button class="dropdown-option" type="button" role="option" aria-selected="false" data-value="5xx">5xx</button>
            </div>
          </div>
          <div class="dropdown" id="dd-log-event" data-dropdown="log-event" data-value="">
            <button class="dropdown-trigger" type="button" aria-haspopup="listbox" aria-expanded="false" aria-label="Filter by event">
              <span class="dropdown-value">All events</span>
              <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
            </button>
            <div class="dropdown-menu" role="listbox" aria-label="Filter by event">
              <button class="dropdown-option selected" type="button" role="option" aria-selected="true" data-value="">All events</button>
              <button class="dropdown-option" type="button" role="option" aria-selected="false" data-value="request">Request</button>
              <button class="dropdown-option" type="button" role="option" aria-selected="false" data-value="aggregated">Aggregated</button>
              <button class="dropdown-option" type="button" role="option" aria-selected="false" data-value="cold_start">Cold start</button>
            </div>
          </div>
          <div class="toolbar-actions">
            <button class="btn ghost" id="log-reset" type="button">Reset</button>
            <button class="btn ghost" id="log-export-csv" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>Export CSV</button>
            <button class="btn ghost" id="log-export-json" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>Export JSON</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="logtable">
            <thead><tr><th>Time</th><th>Method</th><th>Path</th><th>Status</th><th>Latency</th><th>Event</th><th>Auth</th></tr></thead>
            <tbody id="log-rows"></tbody>
          </table>
        </div>
      </div>
    </section>
  </main>
</div>
<script>
"use strict";
(() => {
  // src/ui/app.ts
  var apiKey = null;
  var keyShown = false;
  var actionPending = false;
  var refreshing = false;
  var logRows = [];
  function $(id) {
    const el = document.getElementById(id);
    if (!el) throw new Error(\`Missing element #\${id}\`);
    return el;
  }
  var base = location.pathname;
  if (base.length > 1 && base.charAt(base.length - 1) === "/") {
    base = base.slice(0, -1);
  }
  if (base === "/") base = "";
  var ICON_EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>';
  var ICON_EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></svg>';
  var ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
  var ICON_SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2.2M12 19.8V22M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2 12h2.2M19.8 12H22M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/></svg>';
  var ICON_MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.6 6.6 0 0 0 10.7 10.7z"/></svg>';
  var THEME_KEY = "km_theme";
  function applyTheme(theme) {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
    }
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    const toggle = $("theme-toggle");
    const dark = theme === "dark";
    toggle.setAttribute("aria-checked", String(dark));
    const title = dark ? "Switch to light theme" : "Switch to dark theme";
    toggle.title = title;
    toggle.setAttribute("aria-label", title);
    $("theme-mark").innerHTML = dark ? ICON_MOON : ICON_SUN;
    const themeMenu = $("dd-theme");
    setDropdownValue(themeMenu, theme, dark ? "Dark" : "Light");
  }
  function setDropdownValue(dd, value, label) {
    dd.dataset.value = value;
    const valueEl = dd.querySelector(".dropdown-value");
    if (valueEl) valueEl.textContent = label;
    dd.querySelectorAll(".dropdown-option").forEach(
      function(opt) {
        const selected = (opt.dataset.value ?? "") === value;
        opt.classList.toggle("selected", selected);
        opt.setAttribute("aria-selected", String(selected));
      }
    );
  }
  function closeAllDropdowns(except) {
    document.querySelectorAll(".dropdown.open").forEach(function(dd) {
      if (dd === except) return;
      dd.classList.remove("open");
      const trigger = dd.querySelector(".dropdown-trigger");
      if (trigger) trigger.setAttribute("aria-expanded", "false");
    });
  }
  function setupDropdowns() {
    document.querySelectorAll(".dropdown").forEach(function(dd) {
      const trigger = dd.querySelector(".dropdown-trigger");
      const menu = dd.querySelector(".dropdown-menu");
      if (!trigger || !menu) return;
      const options = Array.from(
        menu.querySelectorAll(".dropdown-option")
      );
      trigger.addEventListener("click", function(e) {
        e.stopPropagation();
        const willOpen = !dd.classList.contains("open");
        closeAllDropdowns();
        dd.classList.toggle("open", willOpen);
        trigger.setAttribute("aria-expanded", String(willOpen));
        if (willOpen) {
          const selected = options.find((o) => o.classList.contains("selected")) || options[0];
          selected?.focus();
        }
      });
      trigger.addEventListener("keydown", function(e) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          closeAllDropdowns();
          dd.classList.add("open");
          trigger.setAttribute("aria-expanded", "true");
          const selected = options.find((o) => o.classList.contains("selected")) || options[0];
          selected?.focus();
        }
      });
      options.forEach(function(opt, index) {
        opt.addEventListener("click", function(e) {
          e.stopPropagation();
          const value = opt.dataset.value ?? "";
          const label = (opt.textContent || "").trim();
          setDropdownValue(dd, value, label);
          closeAllDropdowns();
          trigger.focus();
          if (dd.dataset.dropdown === "theme") {
            applyTheme(value === "light" ? "light" : "dark");
          } else {
            renderLogs();
          }
        });
        opt.addEventListener("keydown", function(e) {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const dir = e.key === "ArrowDown" ? 1 : -1;
            options[(index + dir + options.length) % options.length]?.focus();
          } else if (e.key === "Escape") {
            e.preventDefault();
            closeAllDropdowns();
            trigger.focus();
          }
        });
      });
      menu.addEventListener("keydown", function(e) {
        if (e.key === "Tab") closeAllDropdowns();
      });
    });
    document.addEventListener("click", function() {
      closeAllDropdowns();
    });
  }
  function initTheme() {
    let theme = "dark";
    try {
      const stored = localStorage.getItem(THEME_KEY);
      if (stored === "light") theme = "light";
      else if (stored === "system") {
        theme = window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
      }
    } catch {
    }
    applyTheme(theme);
    $("theme-toggle").addEventListener(
      "click",
      function() {
        applyTheme(
          document.documentElement.dataset.theme === "light" ? "dark" : "light"
        );
      }
    );
  }
  function setCollapsed(v) {
    $("app").classList.toggle("collapsed", v);
    const toggle = $("side-toggle");
    toggle.title = v ? "Expand sidebar" : "Collapse sidebar";
    toggle.setAttribute("aria-label", toggle.title);
    toggle.setAttribute("aria-expanded", String(!v));
    try {
      localStorage.setItem("km_sidebar_collapsed", v ? "1" : "0");
    } catch {
    }
  }
  try {
    if (localStorage.getItem("km_sidebar_collapsed") === "1") setCollapsed(true);
  } catch {
  }
  $("side-toggle").onclick = function() {
    setCollapsed(!$("app").classList.contains("collapsed"));
  };
  function openDrawer(open) {
    $("app").classList.toggle("drawer-open", open);
    document.body.classList.toggle("no-scroll", open);
    $("menu-btn").setAttribute("aria-expanded", String(open));
  }
  $("menu-btn").onclick = function() {
    openDrawer(true);
  };
  $("scrim").onclick = function() {
    openDrawer(false);
  };
  $("sidebar-close").onclick = function() {
    openDrawer(false);
  };
  document.addEventListener("keydown", function(e) {
    if (e.key === "Escape") {
      closeAllDropdowns();
      openDrawer(false);
    }
  });
  document.querySelectorAll(".navitem").forEach(function(b) {
    b.onclick = function() {
      document.querySelectorAll(".navitem").forEach(function(x) {
        x.classList.toggle("active", x === b);
      });
      document.querySelectorAll(".view").forEach(function(v) {
        v.classList.toggle("active", v.id === "view-" + b.dataset.view);
      });
      const heading = document.querySelector(
        "#view-" + b.dataset.view + " h1"
      );
      $("mobile-title").textContent = heading?.textContent?.trim() || b.textContent?.trim() || "Kaggle Monitor";
      openDrawer(false);
    };
  });
  function setIcon(btn, html, title) {
    btn.innerHTML = html;
    btn.title = title;
    btn.setAttribute("aria-label", title);
  }
  function renderKey() {
    $("api-key").textContent = !apiKey ? "not available on this path" : keyShown ? apiKey : "\\u2022".repeat(Math.min(apiKey.length, 28));
    setIcon(
      $("key-toggle"),
      keyShown ? ICON_EYE_OFF : ICON_EYE,
      keyShown ? "Hide API key" : "Show API key"
    );
  }
  $("key-toggle").onclick = function() {
    keyShown = !keyShown;
    renderKey();
  };
  var copyTimers = /* @__PURE__ */ new WeakMap();
  var copyOriginals = /* @__PURE__ */ new WeakMap();
  function flashCopy(btn, text) {
    if (!text) return;
    let original = copyOriginals.get(btn);
    if (!original) {
      original = { html: btn.innerHTML, title: btn.title };
      copyOriginals.set(btn, original);
    }
    navigator.clipboard.writeText(text).then(function() {
      const previous = copyTimers.get(btn);
      if (previous) clearTimeout(previous);
      setIcon(btn, ICON_CHECK, "Copied");
      btn.classList.add("copied");
      const timer = window.setTimeout(function() {
        const o = copyOriginals.get(btn);
        if (o) setIcon(btn, o.html, o.title);
        btn.classList.remove("copied");
        copyTimers.delete(btn);
      }, 1400);
      copyTimers.set(btn, timer);
    }).catch(function() {
    });
  }
  $("endpoint-copy").onclick = function() {
    flashCopy($("endpoint-copy"), $("endpoint-url").textContent);
  };
  $("key-copy").onclick = function() {
    flashCopy($("key-copy"), apiKey);
  };
  $("model-copy").onclick = function() {
    flashCopy($("model-copy"), $("model-id").textContent);
  };
  var METRIC_DEFS = [
    { k: "prompt_tokens_total", label: "Prompt tokens", fmt: "int" },
    { k: "prompt_tokens_cached_total", label: "Prompt cached", fmt: "int" },
    { k: "prompt_seconds_total", label: "Prompt time", fmt: "sec" },
    { k: "prompt_tokens_seconds", label: "Prompt tok/s", fmt: "num" },
    { k: "tokens_predicted_total", label: "Predicted tokens", fmt: "int" },
    { k: "tokens_predicted_seconds_total", label: "Predicted time", fmt: "sec" },
    { k: "predicted_tokens_seconds", label: "Predicted tok/s", fmt: "num" },
    { k: "n_decode_total", label: "Decode runs", fmt: "int" },
    { k: "n_tokens_max", label: "Max tokens", fmt: "int" },
    { k: "spec_decode_num_drafts_total", label: "Spec drafts", fmt: "int" },
    {
      k: "spec_decode_num_draft_tokens_total",
      label: "Spec draft tokens",
      fmt: "int"
    },
    {
      k: "spec_decode_num_accepted_tokens_total",
      label: "Spec accepted tokens",
      fmt: "int"
    },
    { k: "requests_processing", label: "Processing requests", fmt: "int" },
    { k: "requests_deferred", label: "Deferred requests", fmt: "int" },
    { k: "n_busy_slots_per_decode", label: "Busy slots / decode", fmt: "num" }
  ];
  function formatMetric(v, fmt) {
    if (typeof v !== "number" || !isFinite(v)) return String(v);
    if (fmt === "int")
      return v.toLocaleString(void 0, { maximumFractionDigits: 0 });
    if (fmt === "sec")
      return v.toLocaleString(void 0, { maximumFractionDigits: 2 }) + " s";
    return v.toLocaleString(void 0, { maximumFractionDigits: 2 });
  }
  function metricTile(label, value, title) {
    const d = document.createElement("div");
    d.className = "metric-tile";
    const a = document.createElement("div");
    a.className = "mk";
    a.textContent = label;
    a.title = title || label;
    const b = document.createElement("div");
    b.className = "mv";
    b.textContent = value;
    d.appendChild(a);
    d.appendChild(b);
    return d;
  }
  function renderMetrics(metrics) {
    const grid = $("metrics-grid");
    grid.innerHTML = "";
    if (!metrics || metrics.unavailable) {
      const em = document.createElement("div");
      em.className = "empty";
      em.textContent = typeof metrics?.unavailable === "string" && metrics.unavailable || "server not reachable";
      grid.appendChild(em);
      return;
    }
    const used = {};
    METRIC_DEFS.forEach(function(def) {
      if (!(def.k in metrics)) return;
      used[def.k] = true;
      grid.appendChild(
        metricTile(def.label, formatMetric(metrics[def.k], def.fmt), def.k)
      );
    });
    Object.keys(metrics).forEach(function(k) {
      if (used[k]) return;
      grid.appendChild(
        metricTile(k.split("_").join(" "), formatMetric(metrics[k], "num"), k)
      );
    });
    if (!grid.children.length) {
      const em2 = document.createElement("div");
      em2.className = "empty";
      em2.textContent = "no metrics reported";
      grid.appendChild(em2);
    }
  }
  function renderProps(props) {
    const el = $("props-detail");
    el.innerHTML = "";
    if (!props) {
      const em = document.createElement("div");
      em.className = "empty";
      em.textContent = "server not reachable";
      el.appendChild(em);
      return;
    }
    const facts = [
      ["Slots", props.total_slots == null ? "\\u2014" : String(props.total_slots), false],
      ["Build", props.build_info || "\\u2014", true],
      ["Model", props.model_path || "\\u2014", true]
    ];
    if (props.chat_template)
      facts.push(["Chat template", props.chat_template, true]);
    facts.forEach(function(f) {
      const d = document.createElement("div");
      d.className = "fact";
      const k = document.createElement("div");
      k.className = "mk";
      k.textContent = f[0];
      const v = document.createElement("div");
      v.className = "mv" + (f[2] ? " mono" : "");
      v.textContent = f[1];
      d.appendChild(k);
      d.appendChild(v);
      el.appendChild(d);
    });
  }
  function filteredLogs() {
    const q = ($("log-search").value || "").trim().toLowerCase();
    const m = $("dd-log-method").dataset.value || "";
    const s = $("dd-log-status").dataset.value || "";
    const ev = $("dd-log-event").dataset.value || "";
    return logRows.filter(function(r) {
      if (!r) return false;
      if (m && r.method !== m) return false;
      if (s) {
        const st = Number(r.status);
        if (Math.floor(st / 100) + "xx" !== s) return false;
      }
      const e = r.event || "request";
      if (ev && e !== ev) return false;
      if (q) {
        const hay = [
          r.t,
          r.method,
          r.path,
          r.status,
          r.ms,
          e,
          r.authed ? "authed yes" : "",
          r.kernel_status || ""
        ].join(" ").toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }
  function renderLogs() {
    const rows = filteredLogs();
    const tbody = $("log-rows");
    tbody.innerHTML = "";
    $("log-count").textContent = rows.length + " of " + logRows.length + " requests";
    if (!rows.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 7;
      td.className = "empty";
      td.textContent = logRows.length ? "No requests match the current filters" : "no API requests logged yet (UI asset loads are not logged)";
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }
    rows.forEach(function(r) {
      const tr = document.createElement("tr");
      const t = new Date(r.t);
      const timeStr = isNaN(t.getTime()) ? String(r.t) : t.toLocaleTimeString();
      let ev = r.event || "request";
      if (r.event === "cold_start" && r.kernel_status)
        ev += " (" + r.kernel_status + ")";
      const cells = [
        timeStr,
        r.method || "",
        r.path || "",
        String(r.status),
        r.ms == null ? "\\u2014" : r.ms + " ms",
        ev,
        r.authed ? "yes" : "no"
      ];
      cells.forEach(function(txt, idx) {
        const td = document.createElement("td");
        td.textContent = txt;
        if (idx === 0) td.className = "mono muted";
        else if (idx === 1 || idx === 4) td.className = "mono";
        else if (idx === 2) {
          td.className = "mono pathcell";
          td.title = txt;
        } else if (idx === 3) {
          const st = Number(r.status);
          const sp = document.createElement("span");
          sp.className = "statuspill " + (st >= 500 ? "err" : st >= 400 ? "warn" : "ok");
          sp.textContent = txt;
          td.textContent = "";
          td.appendChild(sp);
        } else if (idx === 5) td.className = "muted";
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }
  $("log-search").addEventListener("input", renderLogs);
  $("log-reset").onclick = function() {
    $("log-search").value = "";
    $("dd-log-method").dataset.value = "";
    $("dd-log-status").dataset.value = "";
    $("dd-log-event").dataset.value = "";
    setDropdownValue($("dd-log-method"), "", "All methods");
    setDropdownValue($("dd-log-status"), "", "All statuses");
    setDropdownValue($("dd-log-event"), "", "All events");
    renderLogs();
  };
  function downloadFile(name, text, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function() {
      URL.revokeObjectURL(url);
    }, 1e3);
  }
  function stamp() {
    const d = /* @__PURE__ */ new Date();
    function p(n) {
      return String(n).padStart(2, "0");
    }
    return "" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }
  function csvCell(v) {
    let s = v == null ? "" : String(v);
    if (s.indexOf('"') >= 0 || s.indexOf(",") >= 0 || s.indexOf(String.fromCharCode(10)) >= 0 || s.indexOf(String.fromCharCode(13)) >= 0) {
      s = '"' + s.split('"').join('""') + '"';
    }
    return s;
  }
  $("log-export-csv").onclick = function() {
    const rows = filteredLogs();
    const lines = ["time,method,path,status,latency_ms,event,authed,kernel_status"];
    rows.forEach(function(r) {
      lines.push(
        [
          r.t,
          r.method,
          r.path,
          r.status,
          r.ms,
          r.event || "",
          r.authed ? "yes" : "no",
          r.kernel_status || ""
        ].map(csvCell).join(",")
      );
    });
    downloadFile(
      "kaggle-monitor-logs-" + stamp() + ".csv",
      lines.join(String.fromCharCode(13) + String.fromCharCode(10)),
      "text/csv;charset=utf-8"
    );
  };
  $("log-export-json").onclick = function() {
    downloadFile(
      "kaggle-monitor-logs-" + stamp() + ".json",
      JSON.stringify(filteredLogs(), null, 2),
      "application/json"
    );
  };
  async function runAction(action) {
    if (actionPending) return;
    if (action === "stop" && !confirm("Stop the Kaggle kernel now? Running requests will be cut off."))
      return;
    if (action === "restart" && !confirm(
      "Restart the Kaggle kernel? The current session is stopped, then a new one is started."
    ))
      return;
    actionPending = true;
    const msg = $("kernel-action-msg");
    msg.className = "action-msg";
    msg.textContent = { start: "Starting\\u2026", stop: "Stopping\\u2026", restart: "Restarting\\u2026" }[action] || "Working\\u2026";
    ["btn-start", "btn-restart", "btn-stop"].forEach(function(id) {
      $(id).disabled = true;
    });
    try {
      const r = await fetch(base + "/api/kaggle/" + action, { method: "POST" });
      const d = await r.json().catch(function() {
        return {};
      });
      if (r.ok && d.ok) {
        msg.className = "action-msg ok";
        msg.textContent = d.message || action + " requested";
      } else {
        msg.className = "action-msg err";
        msg.textContent = d.message || d.error || "Action failed (HTTP " + r.status + ")";
      }
    } catch (e) {
      msg.className = "action-msg err";
      msg.textContent = "Action failed: " + e.message;
    }
    actionPending = false;
    setTimeout(refresh, 1500);
  }
  $("btn-start").onclick = function() {
    runAction("start");
  };
  $("btn-restart").onclick = function() {
    runAction("restart");
  };
  $("btn-stop").onclick = function() {
    runAction("stop");
  };
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      const r = await fetch(base + "/api/status", { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const d = await r.json();
      $("checked").textContent = "checked " + new Date(d.checked_at).toLocaleTimeString();
      if (d.endpoint?.url) $("endpoint-url").textContent = d.endpoint.url;
      apiKey = d.api_key || null;
      renderKey();
      const ks = (d.kernel && d.kernel.status || "unknown").toUpperCase();
      $("kernel-state").textContent = ks;
      const buildStatus = d.build_kernel?.status;
      const kernelMetaText = d.kernel?.failure_message ? d.kernel.failure_message : buildStatus ? "build: " + buildStatus : "";
      $("kernel-meta").textContent = kernelMetaText;
      $("kernel-meta").title = d.kernel ? (d.kernel.slug || "") + (d.kernel.failure_message ? " \\xB7 " + d.kernel.failure_message : "") + (d.build_kernel ? " \\xB7 build cache: " + d.build_kernel.status : "") : "";
      const busy = /RUNNING|QUEUED|STARTING|PENDING/i.test(ks);
      const startBtn = $("btn-start");
      const stopBtn = $("btn-stop");
      const restartBtn = $("btn-restart");
      startBtn.hidden = busy;
      stopBtn.hidden = !busy;
      startBtn.disabled = actionPending;
      stopBtn.disabled = actionPending;
      restartBtn.disabled = actionPending;
      if (d.gpu_quota) {
        const q = d.gpu_quota;
        $("quota-big").textContent = q.remaining_hours.toFixed(2) + " h";
        $("quota-meta").textContent = "used " + q.used_hours.toFixed(2) + " / " + q.total_hours.toFixed(0) + " h this week";
        $("quota-meta").title = "refresh " + new Date(q.refresh_time).toLocaleString();
        const pct = q.total_seconds ? (q.remaining_seconds || 0) / q.total_seconds * 100 : q.remaining_hours / q.total_hours * 100;
        $("quota-bar").style.width = Math.max(0, Math.min(100, pct)) + "%";
      } else {
        $("quota-big").textContent = "\\u2014";
        $("quota-meta").textContent = "";
        $("quota-meta").title = "";
        $("quota-bar").style.width = "0%";
      }
      if (d.model) {
        const meta = d.model.meta;
        const s = d.slots && d.slots[0];
        const slotState = s ? s.is_processing ? "PROCESSING" : "idle" : "";
        $("model-big").textContent = (meta.n_ctx / 1024).toFixed(0) + "k ctx";
        $("model-id").textContent = d.model.id;
        $("model-meta").textContent = [
          (meta.n_params / 1e9).toFixed(1) + "B",
          meta.ftype,
          slotState
        ].filter(Boolean).join(" \\xB7 ");
        $("model-meta").title = d.model.id + " \\xB7 " + (meta.n_params / 1e9).toFixed(1) + "B params \\xB7 " + meta.ftype + (s ? " \\xB7 slot " + (s.is_processing ? "PROCESSING task " + s.id_task : "idle") + " \\xB7 prompt " + s.n_prompt_tokens + " tok (cache " + s.n_prompt_tokens_cache + ") \\xB7 decoded " + (s.n_decoded == null ? "\\u2014" : s.n_decoded) : "");
      } else {
        $("model-big").textContent = "\\u2014";
        $("model-meta").textContent = "";
        $("model-meta").title = "";
        if (d.model_id) $("model-id").textContent = d.model_id;
      }
      renderMetrics(d.metrics);
      renderProps(d.props);
      logRows = Array.isArray(d.recent_requests) ? d.recent_requests : [];
      renderLogs();
    } catch (e) {
      $("checked").textContent = "status fetch failed: " + e.message;
    } finally {
      refreshing = false;
    }
  }
  setupDropdowns();
  initTheme();
  renderLogs();
  refresh();
  setInterval(refresh, 15e3);
  document.addEventListener("visibilitychange", function() {
    if (!document.hidden) refresh();
  });
  window.addEventListener("focus", function() {
    refresh();
  });
})();

<\/script>
</body>
</html>
`;

// src/ui/page.ts
function renderUiPage() {
  return ui_page_default;
}

// src/monitor/router.ts
function actionResponse(res) {
  return jsonResponse(
    res,
    res.ok ? 200 : res.status >= 400 && res.status < 600 ? res.status : 502
  );
}
async function handleMonitor(request, env) {
  const url = new URL(request.url);
  if (env.MONITOR_ENABLED === "false") {
    return new Response("Not found", { status: 404 });
  }
  const prefix = normalizePrefix(env.MONITOR_PATH);
  const prefixed = prefix !== "" && matchesPrefix(url.pathname, prefix);
  const path = prefixed ? stripPrefix(url.pathname, prefix) : url.pathname;
  const favicon = faviconResponse(path);
  if (favicon) return favicon;
  if (prefix && !prefixed) {
    return new Response("Not found", { status: 404 });
  }
  if (path === "/api/status") {
    return jsonResponse(await statusJson(env));
  }
  if (path === "/api/kaggle/start" && request.method === "POST") {
    return actionResponse(await pushKernel(env));
  }
  if (path === "/api/kaggle/stop" && request.method === "POST") {
    return actionResponse(await deleteKernel(env));
  }
  if (path === "/api/kaggle/restart" && request.method === "POST") {
    return actionResponse(await restartKernel(env));
  }
  if (path === "/" || path === "") {
    return htmlResponse(renderUiPage());
  }
  return new Response("Not found", { status: 404 });
}

// src/worker.ts
function isMonitorRequest(url, env) {
  if (env.MONITOR_HOST) {
    return url.hostname === env.MONITOR_HOST;
  }
  const prefix = normalizePrefix(env.MONITOR_PATH);
  return prefix !== "" && matchesPrefix(url.pathname, prefix);
}
var worker_default = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (isMonitorRequest(url, env)) {
      return handleMonitor(request, env);
    }
    return handleEndpoint(request, env, ctx);
  }
};
export {
  worker_default as default
};
