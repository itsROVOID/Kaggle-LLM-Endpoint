#!/usr/bin/env node

// scripts/setup.ts
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";

// virtual:build-cache-runtime
var build_cache_runtime_default = `// src/kaggle/build-cache.ts
import { spawnSync } from "node:child_process";
function sh(cmd) {
  console.log("+", cmd);
  const r = spawnSync(cmd, { shell: true, stdio: "inherit" });
  if (r.status !== 0) {
    console.log("FAILED", r.status);
    process.exit(r.status ?? 1);
  }
}
process.chdir("/kaggle/working");
sh("git clone https://github.com/ggml-org/llama.cpp");
process.chdir("llama.cpp");
sh("git checkout 1f1e6cb26a478c772d8d1c1d456f62ecd1a3be6c");
sh(
  "curl -sL -o /tmp/patch.diff https://huggingface.co/LoyalAI/loyal-6gb/resolve/main/runtime/llama-cpp-explicit-post.patch && git apply /tmp/patch.diff"
);
sh(
  "LIBCUDA=$(find /usr -name 'libcuda.so.1' | head -1); echo libcuda=$LIBCUDA; mkdir -p /kaggle/working/stubs; ln -sf $LIBCUDA /kaggle/working/stubs/libcuda.so"
);
sh(
  "cmake -B build -G Ninja -DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=75 -DCMAKE_LIBRARY_PATH=/kaggle/working/stubs -DCUDA_DRIVER_LIBRARY=/kaggle/working/stubs/libcuda.so"
);
sh("cmake --build build --target llama-server -j4");
sh(
  "mkdir -p /kaggle/working/cache && cp build/bin/llama-server /kaggle/working/cache/ && cp build/bin/*.so* /kaggle/working/cache/ 2>/dev/null; ls -lh /kaggle/working/cache"
);
sh(
  "cd /kaggle/working/cache && tar -czf /kaggle/working/llama-server-cache.tar.gz . && ls -lh /kaggle/working/llama-server-cache.tar.gz"
);
console.log("BUILD DONE");
`;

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

// scripts/setup.ts
var KAGGLE = "https://www.kaggle.com/api/v1";
var CF = "https://api.cloudflare.com/client/v4";
var MODEL_ALIAS = "loyal-6gb-chips-abliterated";
var ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function loadDotenv() {
  for (const candidate of [
    path.join(ROOT, ".env"),
    path.join(process.cwd(), ".env")
  ]) {
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) continue;
    const lines = fs.readFileSync(candidate, "utf8").split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith("#") || !line.includes("=")) continue;
      const idx = line.indexOf("=");
      const key = line.slice(0, idx).trim();
      let value = line.slice(idx + 1).trim();
      value = value.replace(/^["']/, "").replace(/["']$/, "");
      if (process.env[key] === void 0) process.env[key] = value;
    }
    console.log(`Loaded ${candidate}`);
    return;
  }
}
async function http(method, url, token, body, headers, raw = false, timeout = 120) {
  const h = { ...headers || {} };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload = void 0;
  if (body !== void 0 && body !== null) {
    if (body instanceof Uint8Array) {
      payload = body;
    } else {
      payload = JSON.stringify(body);
      if (!h["Content-Type"]) h["Content-Type"] = "application/json";
    }
  }
  const res = await fetch(url, {
    method,
    headers: h,
    body: payload,
    signal: AbortSignal.timeout(timeout * 1e3)
  });
  const buffer = Buffer.from(await res.arrayBuffer());
  if (raw) return { status: res.status, body: buffer };
  const text = buffer.toString("utf8");
  if (!text) return { status: res.status, body: {} };
  try {
    return { status: res.status, body: JSON.parse(text) };
  } catch {
    return {
      status: res.status,
      body: { raw: text.slice(0, 500) }
    };
  }
}
function die(msg) {
  console.error(`
ERROR: ${msg}`);
  process.exit(1);
}
var SilentOutput = class extends Writable {
  _write(_chunk, _encoding, callback) {
    callback();
  }
};
async function promptVisible(prompt) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  try {
    return await rl.question(prompt);
  } finally {
    rl.close();
  }
}
async function promptHidden(prompt) {
  process.stdout.write(prompt);
  const rl = readline.createInterface({
    input: process.stdin,
    output: new SilentOutput(),
    terminal: true
  });
  try {
    return await rl.question("");
  } finally {
    rl.close();
    process.stdout.write("\n");
  }
}
async function ask(label, envName, options = {}) {
  const fromEnv = process.env[envName];
  if (fromEnv) return fromEnv;
  const defaultValue = options.defaultValue;
  if (defaultValue && !process.stdin.isTTY) return defaultValue;
  const suffix = defaultValue ? ` [${defaultValue}]` : "";
  const prompt = `${label}${suffix}: `;
  const answer = (options.secret ? await promptHidden(prompt) : await promptVisible(prompt)).trim();
  return answer || defaultValue || die(`${label} is required`);
}
var Kaggle = class {
  constructor(token, username) {
    this.token = token;
    this.username = username;
  }
  async kernelStatus(slug) {
    const { status, body } = await http(
      "GET",
      `${KAGGLE}/kernels/status?userName=${this.username}&kernelSlug=${slug}`,
      this.token
    );
    return status === 200 ? body.status || "unknown" : "unknown";
  }
  async pushKernel(slug, script, datasetSources = []) {
    const { status, body } = await http("POST", `${KAGGLE}/kernels/push`, this.token, {
      slug: `${this.username}/${slug}`,
      newTitle: slug,
      text: script,
      language: "python",
      kernelType: "script",
      isPrivate: true,
      enableGpu: true,
      enableInternet: true,
      machineShape: "NvidiaTeslaT4",
      datasetDataSources: datasetSources
    });
    if (status !== 200 && status !== 201) {
      die(`Kaggle kernel push failed (${status}): ${JSON.stringify(body)}`);
    }
    return body;
  }
  async waitKernel(slug, timeoutS = 7200) {
    const start = Date.now();
    while (Date.now() - start < timeoutS * 1e3) {
      const st = await this.kernelStatus(slug);
      console.log(
        `  kernel ${slug}: ${st} (${Math.floor((Date.now() - start) / 1e3)}s)`
      );
      if (st === "complete") return;
      if (st === "error" || st === "cancelAcknowledged") {
        die(
          `Kernel ${slug} ended with status ${st}. Check its logs on kaggle.com.`
        );
      }
      await sleep(6e4);
    }
    die(`Timed out waiting for kernel ${slug}`);
  }
  async kernelOutputFiles(slug) {
    const { status, body } = await http(
      "GET",
      `${KAGGLE}/kernels/output?userName=${this.username}&kernelSlug=${slug}`,
      this.token
    );
    if (status !== 200) {
      die(`Listing kernel output failed (${status}): ${JSON.stringify(body)}`);
    }
    return body.files || [];
  }
  async downloadKernelFile(slug, fileName, dest) {
    const url = `${KAGGLE}/kernels/output?userName=${this.username}&kernelSlug=${slug}&fileName=${encodeURIComponent(fileName)}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(6e5)
    });
    if (!res.ok) die(`Kernel output download failed (${res.status})`);
    fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  }
  async datasetExists(slug) {
    const { status } = await http(
      "GET",
      `${KAGGLE}/datasets/list?user=${this.username}&search=${slug}`,
      this.token
    );
    return status === 200;
  }
  async createDataset(slug, tarballPath) {
    const size = fs.statSync(tarballPath).size;
    const init = await http(
      "POST",
      `${KAGGLE}/datasets/upload/file`,
      this.token,
      {
        fileName: path.basename(tarballPath),
        contentLength: size,
        lastModifiedEpochSeconds: Math.floor(Date.now() / 1e3)
      }
    );
    if (init.status !== 200 && init.status !== 201 || !init.body?.token) {
      die(
        `Dataset file upload init failed (${init.status}): ${JSON.stringify(init.body)}`
      );
    }
    const uploadUrl = init.body.createUrl || init.body.uploadUrl;
    const fileBytes = fs.readFileSync(tarballPath);
    const uploadRes = await fetch(uploadUrl, {
      method: "PUT",
      body: fileBytes,
      signal: AbortSignal.timeout(9e5)
    });
    if (uploadRes.status !== 200 && uploadRes.status !== 201) {
      die(`Dataset file upload failed (${uploadRes.status})`);
    }
    const created = await http(
      "POST",
      `${KAGGLE}/datasets/create/new`,
      this.token,
      {
        title: slug,
        slug,
        ownerSlug: this.username,
        isPrivate: true,
        licenseName: "CC0-1.0",
        files: [{ token: init.body.token }]
      }
    );
    if (created.status !== 200 && created.status !== 201) {
      die(
        `Dataset create failed (${created.status}): ${JSON.stringify(created.body)}`
      );
    }
  }
};
var Cloudflare = class {
  constructor(token) {
    this.token = token;
  }
  async call(method, apiPath, body, raw = false, headers) {
    const { status, body: data } = await http(
      method,
      CF + apiPath,
      this.token,
      body,
      headers,
      raw
    );
    if (!raw && !data.success) {
      die(
        `Cloudflare ${method} ${apiPath} failed (${status}): ${JSON.stringify(data.errors)}`
      );
    }
    return raw ? data : data.result;
  }
  async accountId() {
    const accounts = await this.call("GET", "/accounts");
    if (!accounts || !accounts.length) {
      die("No Cloudflare accounts visible to this token");
    }
    return accounts[0].id;
  }
  async zoneId(domain) {
    const zones = await this.call("GET", `/zones?name=${domain}`);
    if (!zones || !zones.length) {
      die(`Zone ${domain} not found on this Cloudflare account`);
    }
    return zones[0].id;
  }
  async ensureTunnel(account, name, originHost) {
    const tunnelsResult = await this.call(
      "GET",
      `/accounts/${account}/cfd_tunnel?name=${name}`
    );
    const tunnels = tunnelsResult || [];
    const live = tunnels.filter((t) => !t.deleted_at);
    let tid;
    if (live.length) {
      tid = live[0].id;
      console.log(`  tunnel exists: ${name} (${tid})`);
    } else {
      const secret = crypto.randomBytes(32).toString("base64");
      const tunnel = await this.call("POST", `/accounts/${account}/cfd_tunnel`, {
        name,
        tunnel_secret: secret
      });
      tid = tunnel.id;
      console.log(`  tunnel created: ${name} (${tid})`);
    }
    await this.call(
      "PUT",
      `/accounts/${account}/cfd_tunnel/${tid}/configurations`,
      {
        config: {
          ingress: [
            { hostname: originHost, service: "http://localhost:8080" },
            { service: "http_status:404" }
          ]
        }
      }
    );
    const token = await this.call(
      "GET",
      `/accounts/${account}/cfd_tunnel/${tid}/token`
    );
    return [tid, token];
  }
  async ensureDns(zone, name, rtype, content) {
    const records = await this.call(
      "GET",
      `/zones/${zone}/dns_records?name=${name}`
    );
    if (records && records.length) {
      console.log(`  DNS exists: ${name}`);
      return;
    }
    await this.call("POST", `/zones/${zone}/dns_records`, {
      type: rtype,
      name,
      content,
      proxied: true,
      ttl: 1
    });
    console.log(`  DNS created: ${name} ${rtype} ${content}`);
  }
  async ensureKv(account, title) {
    const namespaces = await this.call("GET", `/accounts/${account}/storage/kv/namespaces`) || [];
    for (const ns2 of namespaces) {
      if (ns2.title === title) {
        console.log(`  KV exists: ${title}`);
        return ns2.id;
      }
    }
    const ns = await this.call(
      "POST",
      `/accounts/${account}/storage/kv/namespaces`,
      { title }
    );
    console.log(`  KV created: ${title}`);
    return ns.id;
  }
  async deployWorker(account, name, code, bindings) {
    const metadata = {
      main_module: "worker.js",
      compatibility_date: "2026-12-01",
      bindings
    };
    const boundary = "----" + crypto.randomBytes(16).toString("hex");
    const parts = [];
    const fields = [
      ["metadata", null, "application/json", JSON.stringify(metadata)],
      ["worker.js", "worker.js", "application/javascript+module", code]
    ];
    for (const [field, filename, ctype, content] of fields) {
      let head = `--${boundary}\r
Content-Disposition: form-data; name="${field}"`;
      if (filename) head += `; filename="${filename}"`;
      head += `\r
Content-Type: ${ctype}\r
\r
`;
      parts.push(Buffer.from(head, "utf8"));
      parts.push(Buffer.from(content, "utf8"));
      parts.push(Buffer.from("\r\n", "utf8"));
    }
    parts.push(Buffer.from(`--${boundary}--\r
`, "utf8"));
    const body = Buffer.concat(parts);
    const { status, body: data } = await http(
      "PUT",
      `${CF}/accounts/${account}/workers/scripts/${name}`,
      this.token,
      body,
      { "Content-Type": `multipart/form-data; boundary=${boundary}` }
    );
    if (!data.success) {
      die(
        `Worker deploy ${name} failed (${status}): ${JSON.stringify(data.errors)}`
      );
    }
    console.log(`  worker deployed: ${name}`);
  }
  async ensureRoute(zone, pattern, script) {
    const routes = await this.call("GET", `/zones/${zone}/workers/routes`);
    const existing = (routes || []).find((r) => r.pattern === pattern);
    if (existing) {
      if (existing.script === script) {
        console.log(`  route exists: ${pattern}`);
        return;
      }
      await this.call(
        "PUT",
        `/zones/${zone}/workers/routes/${existing.id}`,
        { pattern, script }
      );
      console.log(`  route updated: ${pattern} -> ${script}`);
      return;
    }
    await this.call("POST", `/zones/${zone}/workers/routes`, {
      pattern,
      script
    });
    console.log(`  route created: ${pattern} -> ${script}`);
  }
};
function parseArgs() {
  const args = process.argv.slice(2);
  return {
    dryRun: args.includes("--dry-run"),
    skipBuild: args.includes("--skip-build")
  };
}
async function main() {
  const args = parseArgs();
  loadDotenv();
  console.log("== Kaggle LLM endpoint installer ==\n");
  const kaggleToken = await ask("Kaggle API token", "KAGGLE_API_TOKEN", {
    secret: true
  });
  const username = await ask("Kaggle username", "KAGGLE_USERNAME");
  const cfToken = await ask("Cloudflare API token", "CLOUDFLARE_API_TOKEN", {
    secret: true
  });
  const domain = await ask("Domain on Cloudflare (e.g. example.com)", "DOMAIN");
  const publicHost = await ask("Public API hostname", "PUBLIC_HOST", {
    defaultValue: `loyal.${domain}`
  });
  const originHost = await ask("Tunnel origin hostname", "ORIGIN_HOST", {
    defaultValue: `loyal-origin.${domain}`
  });
  const monitorHost = await ask("Monitor hostname", "MONITOR_HOST", {
    defaultValue: `loyal-monitor.${domain}`
  });
  const monitorEnabled = (process.env.MONITOR_ENABLED?.trim() || "true").toLowerCase();
  const webuiEnabled = (process.env.WEBUI_ENABLED?.trim() || "true").toLowerCase();
  const publicPath = (process.env.PUBLIC_PATH || "").trim().replace(/^\/+|\/+$/g, "");
  const monitorPath = (process.env.MONITOR_PATH || "").trim().replace(/^\/+|\/+$/g, "");
  const apiKey = process.env.ENDPOINT_API_KEY || "sk-" + crypto.randomBytes(32).toString("base64url");
  const plan = [
    `1. Cache dataset ${username}/loyal-cache` + (args.skipBuild ? " (skip build)" : " (build on Kaggle GPU kernel, ~40 min, then upload)"),
    `2. Cloudflare tunnel loyal-kaggle -> ${originHost}`,
    "3. KV namespace loyal-logs",
    `4. Worker loyal-kaggle -> ${publicHost}/* (endpoint) + ${monitorHost}/* (monitor)`
  ];
  console.log("\nPlan:\n" + plan.join("\n"));
  if (args.dryRun) {
    console.log("\nDry run: nothing changed.");
    return;
  }
  if ((await promptVisible("\nProceed? [y/N] ")).trim().toLowerCase() !== "y") {
    console.log("Aborted.");
    return;
  }
  const kg = new Kaggle(kaggleToken, username);
  const cf = new Cloudflare(cfToken);
  console.log("\n[1/4] Binary cache dataset");
  if (args.skipBuild) {
    console.log("  skipped (--skip-build)");
  } else {
    console.log("  pushing build kernel (GPU)...");
    const buildScript = wrapRuntimeForKaggle(build_cache_runtime_default, {
      filename: "build-cache-runtime.mjs"
    });
    await kg.pushKernel("loyal-build-cache", buildScript);
    await kg.waitKernel("loyal-build-cache");
    const files = await kg.kernelOutputFiles("loyal-build-cache");
    const tar = files.find(
      (f) => (f.fileName || "").endsWith("llama-server-cache.tar.gz")
    );
    if (!tar) {
      die(`Build output tarball not found. Files: ${JSON.stringify(files)}`);
    }
    const local = path.join(os.tmpdir(), "llama-server-cache.tar.gz");
    console.log("  downloading build output...");
    await kg.downloadKernelFile("loyal-build-cache", tar.fileName, local);
    console.log("  uploading cache dataset (private)...");
    await kg.createDataset("loyal-cache", local);
    console.log("  dataset created");
  }
  console.log("\n[2/4] Cloudflare tunnel + DNS");
  const account = await cf.accountId();
  const zone = await cf.zoneId(domain);
  const [tid, tunnelToken] = await cf.ensureTunnel(
    account,
    "loyal-kaggle",
    originHost
  );
  await cf.ensureDns(zone, originHost, "CNAME", `${tid}.cfargotunnel.com`);
  await cf.ensureDns(zone, publicHost, "AAAA", "100::");
  await cf.ensureDns(zone, monitorHost, "AAAA", "100::");
  console.log("\n[3/4] KV namespace");
  const kvId = await cf.ensureKv(account, "loyal-logs");
  console.log("\n[4/4] Worker (endpoint + monitor)");
  const workerFile = path.join(ROOT, "dist", "worker.js");
  if (!fs.existsSync(workerFile)) {
    die("dist/worker.js not found - run `npm install && npm run build` first.");
  }
  const bindings = [
    { type: "plain_text", name: "ORIGIN_HOST", text: originHost },
    { type: "plain_text", name: "PUBLIC_URL", text: `https://${publicHost}/v1` },
    { type: "plain_text", name: "PUBLIC_HOST", text: publicHost },
    { type: "plain_text", name: "MONITOR_HOST", text: monitorHost },
    { type: "plain_text", name: "KAGGLE_USERNAME", text: username },
    { type: "plain_text", name: "MONITOR_ENABLED", text: monitorEnabled },
    { type: "plain_text", name: "WEBUI_ENABLED", text: webuiEnabled },
    { type: "secret_text", name: "KAGGLE_TOKEN", text: kaggleToken },
    { type: "secret_text", name: "API_KEY", text: apiKey },
    { type: "secret_text", name: "TUNNEL_TOKEN", text: tunnelToken },
    { type: "kv_namespace", name: "LOGS", namespace_id: kvId }
  ];
  if (publicPath) {
    bindings.push({ type: "plain_text", name: "PUBLIC_PATH", text: publicPath });
  }
  if (monitorPath) {
    bindings.push({ type: "plain_text", name: "MONITOR_PATH", text: monitorPath });
  }
  await cf.deployWorker(
    account,
    "loyal-kaggle",
    fs.readFileSync(workerFile, "utf8"),
    bindings
  );
  await cf.ensureRoute(zone, `${publicHost}/*`, "loyal-kaggle");
  await cf.ensureRoute(zone, `${monitorHost}/*`, "loyal-kaggle");
  console.log(`
Done.

  Endpoint : https://${publicHost}/v1
  WebUI    : https://${publicHost}/   (paste the API key in UI settings)
  Monitor  : https://${monitorHost}/
  Model    : ${MODEL_ALIAS}
  API key  : ${apiKey}

First authenticated request cold-starts the Kaggle kernel
(503 + Retry-After while it boots, ~2-5 min when a GPU is free):

  curl https://${publicHost}/v1/models -H "Authorization: Bearer ${apiKey}"

Save the API key now - it is only stored as a Worker secret.
`);
}
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
