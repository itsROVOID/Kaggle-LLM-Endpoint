#!/usr/bin/env node
/**
 * Automated installer for the Kaggle LLM endpoint.
 *
 * Automates everything in the README's manual guide:
 *   1. Builds patched llama-server on a Kaggle GPU kernel (once, ~40 min)
 *      and uploads it as a private cache dataset. Skipped if the dataset
 *      already exists (or with --skip-build).
 *   2. Creates the Cloudflare Tunnel + DNS records.
 *   3. Creates the KV namespace for request logs.
 *   4. Deploys the merged Worker (auto-start endpoint + monitor) with all
 *      bindings/secrets for both hosts.
 *   5. Prints your endpoint, monitor URL, and API key.
 *
 * Requirements: Node.js 18+, no third-party runtime packages.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import buildCacheRuntime from "virtual:build-cache-runtime";
import { wrapRuntimeForKaggle } from "../src/kaggle/python-shim";

const KAGGLE = "https://www.kaggle.com/api/v1";
const CF = "https://api.cloudflare.com/client/v4";
const MODEL_ALIAS = "loyal-6gb-chips-abliterated";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

interface HttpResponse {
  status: number;
  body: any;
}

interface Args {
  dryRun: boolean;
  skipBuild: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadDotenv(): void {
  for (const candidate of [
    path.join(ROOT, ".env"),
    path.join(process.cwd(), ".env"),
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
      if (process.env[key] === undefined) process.env[key] = value;
    }
    console.log(`Loaded ${candidate}`);
    return;
  }
}

async function http(
  method: string,
  url: string,
  token?: string,
  body?: any,
  headers?: Record<string, string>,
  raw = false,
  timeout = 120,
): Promise<HttpResponse> {
  const h: Record<string, string> = { ...(headers || {}) };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload: any = undefined;
  if (body !== undefined && body !== null) {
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
    signal: AbortSignal.timeout(timeout * 1000),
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
      body: { raw: text.slice(0, 500) },
    };
  }
}

function die(msg: string): never {
  console.error(`\nERROR: ${msg}`);
  process.exit(1);
}

class SilentOutput extends Writable {
  _write(
    _chunk: any,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    callback();
  }
}

async function promptVisible(prompt: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    return await rl.question(prompt);
  } finally {
    rl.close();
  }
}

async function promptHidden(prompt: string): Promise<string> {
  process.stdout.write(prompt);
  const rl = readline.createInterface({
    input: process.stdin,
    output: new SilentOutput(),
    terminal: true,
  });
  try {
    return await rl.question("");
  } finally {
    rl.close();
    process.stdout.write("\n");
  }
}

async function ask(
  label: string,
  envName: string,
  options: { secret?: boolean; defaultValue?: string } = {},
): Promise<string> {
  const fromEnv = process.env[envName];
  if (fromEnv) return fromEnv;
  const defaultValue = options.defaultValue;
  if (defaultValue && !process.stdin.isTTY) return defaultValue;
  const suffix = defaultValue ? ` [${defaultValue}]` : "";
  const prompt = `${label}${suffix}: `;
  const answer = (
    options.secret ? await promptHidden(prompt) : await promptVisible(prompt)
  ).trim();
  return answer || defaultValue || die(`${label} is required`);
}

class Kaggle {
  constructor(
    private token: string,
    private username: string,
  ) {}

  async kernelStatus(slug: string): Promise<string> {
    const { status, body } = await http(
      "GET",
      `${KAGGLE}/kernels/status?userName=${this.username}&kernelSlug=${slug}`,
      this.token,
    );
    return status === 200 ? body.status || "unknown" : "unknown";
  }

  async pushKernel(
    slug: string,
    script: string,
    datasetSources: string[] = [],
  ): Promise<any> {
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
      datasetDataSources: datasetSources,
    });
    if (status !== 200 && status !== 201) {
      die(`Kaggle kernel push failed (${status}): ${JSON.stringify(body)}`);
    }
    return body;
  }

  async waitKernel(slug: string, timeoutS = 7200): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < timeoutS * 1000) {
      const st = await this.kernelStatus(slug);
      console.log(
        `  kernel ${slug}: ${st} (${Math.floor((Date.now() - start) / 1000)}s)`,
      );
      if (st === "complete") return;
      if (st === "error" || st === "cancelAcknowledged") {
        die(
          `Kernel ${slug} ended with status ${st}. Check its logs on kaggle.com.`,
        );
      }
      await sleep(60000);
    }
    die(`Timed out waiting for kernel ${slug}`);
  }

  async kernelOutputFiles(slug: string): Promise<any[]> {
    const { status, body } = await http(
      "GET",
      `${KAGGLE}/kernels/output?userName=${this.username}&kernelSlug=${slug}`,
      this.token,
    );
    if (status !== 200) {
      die(`Listing kernel output failed (${status}): ${JSON.stringify(body)}`);
    }
    return body.files || [];
  }

  async downloadKernelFile(
    slug: string,
    fileName: string,
    dest: string,
  ): Promise<void> {
    const url =
      `${KAGGLE}/kernels/output?userName=${this.username}` +
      `&kernelSlug=${slug}&fileName=${encodeURIComponent(fileName)}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(600000),
    });
    if (!res.ok) die(`Kernel output download failed (${res.status})`);
    fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  }

  async datasetExists(slug: string): Promise<boolean> {
    const { status } = await http(
      "GET",
      `${KAGGLE}/datasets/list?user=${this.username}&search=${slug}`,
      this.token,
    );
    return status === 200;
  }

  async createDataset(slug: string, tarballPath: string): Promise<void> {
    const size = fs.statSync(tarballPath).size;
    const init = await http(
      "POST",
      `${KAGGLE}/datasets/upload/file`,
      this.token,
      {
        fileName: path.basename(tarballPath),
        contentLength: size,
        lastModifiedEpochSeconds: Math.floor(Date.now() / 1000),
      },
    );
    if (
      (init.status !== 200 && init.status !== 201) ||
      !init.body?.token
    ) {
      die(
        `Dataset file upload init failed (${init.status}): ${JSON.stringify(init.body)}`,
      );
    }
    const uploadUrl = init.body.createUrl || init.body.uploadUrl;
    const fileBytes = fs.readFileSync(tarballPath);
    const uploadRes = await fetch(uploadUrl, {
      method: "PUT",
      body: fileBytes,
      signal: AbortSignal.timeout(900000),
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
        files: [{ token: init.body.token }],
      },
    );
    if (created.status !== 200 && created.status !== 201) {
      die(
        `Dataset create failed (${created.status}): ${JSON.stringify(created.body)}`,
      );
    }
  }
}

class Cloudflare {
  constructor(private token: string) {}

  async call(
    method: string,
    apiPath: string,
    body?: any,
    raw = false,
    headers?: Record<string, string>,
  ): Promise<any> {
    const { status, body: data } = await http(
      method,
      CF + apiPath,
      this.token,
      body,
      headers,
      raw,
    );
    if (!raw && !data.success) {
      die(
        `Cloudflare ${method} ${apiPath} failed (${status}): ${JSON.stringify(data.errors)}`,
      );
    }
    return raw ? data : data.result;
  }

  async accountId(): Promise<string> {
    const accounts = await this.call("GET", "/accounts");
    if (!accounts || !accounts.length) {
      die("No Cloudflare accounts visible to this token");
    }
    return accounts[0].id;
  }

  async zoneId(domain: string): Promise<string> {
    const zones = await this.call("GET", `/zones?name=${domain}`);
    if (!zones || !zones.length) {
      die(`Zone ${domain} not found on this Cloudflare account`);
    }
    return zones[0].id;
  }

  async ensureTunnel(
    account: string,
    name: string,
    originHost: string,
  ): Promise<[string, string]> {
    const tunnelsResult = await this.call(
      "GET",
      `/accounts/${account}/cfd_tunnel?name=${name}`,
    );
    const tunnels = tunnelsResult || [];
    const live = tunnels.filter((t: any) => !t.deleted_at);
    let tid: string;
    if (live.length) {
      tid = live[0].id;
      console.log(`  tunnel exists: ${name} (${tid})`);
    } else {
      const secret = crypto.randomBytes(32).toString("base64");
      const tunnel = await this.call("POST", `/accounts/${account}/cfd_tunnel`, {
        name,
        tunnel_secret: secret,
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
            { service: "http_status:404" },
          ],
        },
      },
    );
    const token = await this.call(
      "GET",
      `/accounts/${account}/cfd_tunnel/${tid}/token`,
    );
    return [tid, token];
  }

  async ensureDns(
    zone: string,
    name: string,
    rtype: string,
    content: string,
  ): Promise<void> {
    const records = await this.call(
      "GET",
      `/zones/${zone}/dns_records?name=${name}`,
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
      ttl: 1,
    });
    console.log(`  DNS created: ${name} ${rtype} ${content}`);
  }

  async ensureKv(account: string, title: string): Promise<string> {
    const namespaces =
      (await this.call("GET", `/accounts/${account}/storage/kv/namespaces`)) ||
      [];
    for (const ns of namespaces) {
      if (ns.title === title) {
        console.log(`  KV exists: ${title}`);
        return ns.id;
      }
    }
    const ns = await this.call(
      "POST",
      `/accounts/${account}/storage/kv/namespaces`,
      { title },
    );
    console.log(`  KV created: ${title}`);
    return ns.id;
  }

  async deployWorker(
    account: string,
    name: string,
    code: string,
    bindings: any[],
  ): Promise<void> {
    const metadata = {
      main_module: "worker.js",
      compatibility_date: "2026-12-01",
      bindings,
    };
    const boundary = "----" + crypto.randomBytes(16).toString("hex");
    const parts: Buffer[] = [];
    const fields: Array<[string, string | null, string, string]> = [
      ["metadata", null, "application/json", JSON.stringify(metadata)],
      ["worker.js", "worker.js", "application/javascript+module", code],
    ];
    for (const [field, filename, ctype, content] of fields) {
      let head = `--${boundary}\r\nContent-Disposition: form-data; name="${field}"`;
      if (filename) head += `; filename="${filename}"`;
      head += `\r\nContent-Type: ${ctype}\r\n\r\n`;
      parts.push(Buffer.from(head, "utf8"));
      parts.push(Buffer.from(content, "utf8"));
      parts.push(Buffer.from("\r\n", "utf8"));
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
    const body = Buffer.concat(parts);
    const { status, body: data } = await http(
      "PUT",
      `${CF}/accounts/${account}/workers/scripts/${name}`,
      this.token,
      body,
      { "Content-Type": `multipart/form-data; boundary=${boundary}` },
    );
    if (!data.success) {
      die(
        `Worker deploy ${name} failed (${status}): ${JSON.stringify(data.errors)}`,
      );
    }
    console.log(`  worker deployed: ${name}`);
  }

  async ensureRoute(
    zone: string,
    pattern: string,
    script: string,
  ): Promise<void> {
    const routes = await this.call("GET", `/zones/${zone}/workers/routes`);
    const existing = (routes || []).find((r: any) => r.pattern === pattern);
    if (existing) {
      if (existing.script === script) {
        console.log(`  route exists: ${pattern}`);
        return;
      }
      await this.call(
        "PUT",
        `/zones/${zone}/workers/routes/${existing.id}`,
        { pattern, script },
      );
      console.log(`  route updated: ${pattern} -> ${script}`);
      return;
    }
    await this.call("POST", `/zones/${zone}/workers/routes`, {
      pattern,
      script,
    });
    console.log(`  route created: ${pattern} -> ${script}`);
  }
}

function parseArgs(): Args {
  const args = process.argv.slice(2);
  return {
    dryRun: args.includes("--dry-run"),
    skipBuild: args.includes("--skip-build"),
  };
}

async function main(): Promise<void> {
  const args = parseArgs();
  loadDotenv();
  console.log("== Kaggle LLM endpoint installer ==\n");
  const kaggleToken = await ask("Kaggle API token", "KAGGLE_API_TOKEN", {
    secret: true,
  });
  const username = await ask("Kaggle username", "KAGGLE_USERNAME");
  const cfToken = await ask("Cloudflare API token", "CLOUDFLARE_API_TOKEN", {
    secret: true,
  });
  const domain = await ask("Domain on Cloudflare (e.g. example.com)", "DOMAIN");
  const publicHost = await ask("Public API hostname", "PUBLIC_HOST", {
    defaultValue: `loyal.${domain}`,
  });
  const originHost = await ask("Tunnel origin hostname", "ORIGIN_HOST", {
    defaultValue: `loyal-origin.${domain}`,
  });
  const monitorHost = await ask("Monitor hostname", "MONITOR_HOST", {
    defaultValue: `loyal-monitor.${domain}`,
  });
  const monitorEnabled = (
    process.env.MONITOR_ENABLED?.trim() || "true"
  ).toLowerCase();
  const webuiEnabled = (
    process.env.WEBUI_ENABLED?.trim() || "true"
  ).toLowerCase();
  const publicPath = (process.env.PUBLIC_PATH || "").trim().replace(/^\/+|\/+$/g, "");
  const monitorPath = (process.env.MONITOR_PATH || "").trim().replace(/^\/+|\/+$/g, "");
  const apiKey =
    process.env.ENDPOINT_API_KEY ||
    "sk-" + crypto.randomBytes(32).toString("base64url");

  const plan = [
    `1. Cache dataset ${username}/loyal-cache` +
      (args.skipBuild
        ? " (skip build)"
        : " (build on Kaggle GPU kernel, ~40 min, then upload)"),
    `2. Cloudflare tunnel loyal-kaggle -> ${originHost}`,
    "3. KV namespace loyal-logs",
    `4. Worker loyal-kaggle -> ${publicHost}/* (endpoint) + ${monitorHost}/* (monitor)`,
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

  // 1. cache dataset
  console.log("\n[1/4] Binary cache dataset");
  if (args.skipBuild) {
    console.log("  skipped (--skip-build)");
  } else {
    console.log("  pushing build kernel (GPU)...");
    const buildScript = wrapRuntimeForKaggle(buildCacheRuntime, {
      filename: "build-cache-runtime.mjs",
    });
    await kg.pushKernel("loyal-build-cache", buildScript);
    await kg.waitKernel("loyal-build-cache");
    const files = await kg.kernelOutputFiles("loyal-build-cache");
    const tar = files.find((f: any) =>
      (f.fileName || "").endsWith("llama-server-cache.tar.gz"),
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

  // 2. tunnel + DNS
  console.log("\n[2/4] Cloudflare tunnel + DNS");
  const account = await cf.accountId();
  const zone = await cf.zoneId(domain);
  const [tid, tunnelToken] = await cf.ensureTunnel(
    account,
    "loyal-kaggle",
    originHost,
  );
  await cf.ensureDns(zone, originHost, "CNAME", `${tid}.cfargotunnel.com`);
  await cf.ensureDns(zone, publicHost, "AAAA", "100::");
  await cf.ensureDns(zone, monitorHost, "AAAA", "100::");

  // 3. KV
  console.log("\n[3/4] KV namespace");
  const kvId = await cf.ensureKv(account, "loyal-logs");

  // 4. merged worker (endpoint + monitor)
  console.log("\n[4/4] Worker (endpoint + monitor)");
  const workerFile = path.join(ROOT, "dist", "worker.js");
  if (!fs.existsSync(workerFile)) {
    die("dist/worker.js not found - run `npm install && npm run build` first.");
  }
  const bindings: any[] = [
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
    { type: "kv_namespace", name: "LOGS", namespace_id: kvId },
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
    bindings,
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
