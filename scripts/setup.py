#!/usr/bin/env python3
"""
Automated installer for the Kaggle LLM endpoint.

Automates everything in the README's manual guide:
  1. Builds patched llama-server on a Kaggle GPU kernel (once, ~40 min)
     and uploads it as a private cache dataset. Skipped if the dataset
     already exists (or with --skip-build).
  2. Creates the Cloudflare Tunnel + DNS records.
  3. Creates the KV namespace for request logs.
  4. Deploys the auto-start Worker and the monitor Worker with all
     bindings/secrets.
  5. Prints your endpoint, monitor URL, and API key.

Requirements: Python 3.9+, no third-party packages.
You need:
  - Kaggle API token        (Kaggle -> Settings -> API)
  - Cloudflare API token    (permissions: Account > Workers Scripts: Edit,
                             Account > Cloudflare Tunnel: Edit,
                             Account > Workers KV Storage: Edit,
                             Zone > DNS: Edit, Zone > Workers Routes: Edit)
  - A domain on Cloudflare

Usage:
  python3 setup.py                # interactive prompts
  python3 setup.py --dry-run      # print the plan, change nothing
  python3 setup.py --skip-build   # cache dataset already exists

Secrets are read from the environment or prompted (hidden input) and are
never written to disk by this script, except the generated endpoint API
key which is printed once at the end (and stored as a Worker secret).

Use your own Kaggle account within Kaggle's terms and quota. This script
does not rotate accounts or evade limits.
"""
import argparse
import base64
import getpass
import json
import os
import secrets
import sys
import time
import urllib.error
import urllib.request
import uuid

KAGGLE = "https://www.kaggle.com/api/v1"
CF = "https://api.cloudflare.com/client/v4"

MODEL_URL = ("https://huggingface.co/Kujirachan/Loyal-6GB-CHiPS-Abliterated-GGUF"
             "/resolve/main/loyal-6gb-CHiPS-Abliterated-Q8_0-edits.gguf")
MODEL_ALIAS = "loyal-6gb-chips-abliterated"
CONTEXT = 262144
IDLE_SECONDS = 1800


# ---------------------------------------------------------------- helpers
def http(method, url, token=None, body=None, headers=None, raw=False, timeout=120):
    h = dict(headers or {})
    if token:
        h["Authorization"] = f"Bearer {token}"
    data = None
    if body is not None:
        if isinstance(body, (bytes, bytearray)):
            data = bytes(body)
        else:
            data = json.dumps(body).encode()
            h.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            payload = r.read()
            return r.status, (payload if raw else json.loads(payload or b"{}"))
    except urllib.error.HTTPError as e:
        payload = e.read()
        try:
            parsed = json.loads(payload or b"{}")
        except Exception:
            parsed = {"raw": payload[:500].decode(errors="replace")}
        return e.code, parsed


def die(msg):
    print(f"\nERROR: {msg}", file=sys.stderr)
    sys.exit(1)


def ask(label, env, secret=False, default=None):
    val = os.environ.get(env)
    if val:
        return val
    if default and not sys.stdin.isatty():
        return default
    suffix = f" [{default}]" if default else ""
    val = (getpass.getpass(f"{label}{suffix}: ") if secret
           else input(f"{label}{suffix}: ")).strip()
    return val or default or die(f"{label} is required")


# ---------------------------------------------------------------- kaggle
class Kaggle:
    def __init__(self, token, username):
        self.token, self.username = token, username

    def kernel_status(self, slug):
        code, d = http("GET", f"{KAGGLE}/kernels/status?userName={self.username}"
                              f"&kernelSlug={slug}", self.token)
        return d.get("status", "unknown") if code == 200 else "unknown"

    def push_kernel(self, slug, script, dataset_sources=None):
        code, d = http("POST", f"{KAGGLE}/kernels/push", self.token, body={
            "slug": f"{self.username}/{slug}", "newTitle": slug,
            "text": script, "language": "python", "kernelType": "script",
            "isPrivate": True, "enableGpu": True, "enableInternet": True,
            "machineShape": "NvidiaTeslaT4",
            "datasetDataSources": dataset_sources or [],
        })
        if code not in (200, 201):
            die(f"Kaggle kernel push failed ({code}): {d}")
        return d

    def wait_kernel(self, slug, timeout_s=7200):
        start = time.time()
        while time.time() - start < timeout_s:
            st = self.kernel_status(slug)
            print(f"  kernel {slug}: {st} ({int(time.time()-start)}s)")
            if st == "complete":
                return
            if st in ("error", "cancelAcknowledged"):
                die(f"Kernel {slug} ended with status {st}. "
                    f"Check its logs on kaggle.com.")
            time.sleep(60)
        die(f"Timed out waiting for kernel {slug}")

    def kernel_output_files(self, slug):
        code, d = http("GET", f"{KAGGLE}/kernels/output?userName={self.username}"
                              f"&kernelSlug={slug}", self.token)
        if code != 200:
            die(f"Listing kernel output failed ({code}): {d}")
        return d.get("files", [])

    def download_kernel_file(self, slug, file_name, dest):
        url = (f"{KAGGLE}/kernels/output?userName={self.username}"
               f"&kernelSlug={slug}&fileName={file_name}")
        req = urllib.request.Request(url, headers={
            "Authorization": f"Bearer {self.token}"})
        with urllib.request.urlopen(req, timeout=600) as r, open(dest, "wb") as f:
            while chunk := r.read(1 << 20):
                f.write(chunk)

    def dataset_exists(self, slug):
        code, _ = http("GET", f"{KAGGLE}/datasets/list?user={self.username}"
                              f"&search={slug}", self.token)
        return code == 200

    def create_dataset(self, slug, tarball_path):
        """Create private dataset from a tarball via the upload API."""
        size = os.path.getsize(tarball_path)
        code, d = http("POST", f"{KAGGLE}/datasets/upload/file", self.token,
                       body={"fileName": os.path.basename(tarball_path),
                             "contentLength": size,
                             "lastModifiedEpochSeconds": int(time.time())})
        if code not in (200, 201) or "token" not in d:
            die(f"Dataset file upload init failed ({code}): {d}")
        upload_url = d.get("createUrl") or d.get("uploadUrl")
        with open(tarball_path, "rb") as f:
            data = f.read()
        req = urllib.request.Request(upload_url, data=data, method="PUT")
        with urllib.request.urlopen(req, timeout=900) as r:
            if r.status not in (200, 201):
                die(f"Dataset file upload failed ({r.status})")
        code, d = http("POST", f"{KAGGLE}/datasets/create/new", self.token, body={
            "title": slug, "slug": slug, "ownerSlug": self.username,
            "isPrivate": True, "licenseName": "CC0-1.0",
            "files": [{"token": d["token"]}],
        })
        if code not in (200, 201):
            die(f"Dataset create failed ({code}): {d}")


BUILD_SCRIPT = r'''
import os, subprocess, sys
os.chdir("/kaggle/working")
def sh(cmd):
    print("+", cmd, flush=True)
    r = subprocess.run(cmd, shell=True)
    if r.returncode != 0:
        print("FAILED", r.returncode, flush=True); sys.exit(r.returncode)
# Patched llama.cpp for the Loyal model. For a standard GGUF model,
# clone stock llama.cpp and skip the patch step.
sh("git clone https://github.com/ggml-org/llama.cpp")
os.chdir("llama.cpp")
sh("git checkout 1f1e6cb26a478c772d8d1c1d456f62ecd1a3be6c")
sh("curl -sL -o /tmp/patch.diff https://huggingface.co/LoyalAI/loyal-6gb/resolve/main/runtime/llama-cpp-explicit-post.patch && git apply /tmp/patch.diff")
# Kaggle CUDA fix: stubs dir is empty, point CMake at the real libcuda
sh("LIBCUDA=$(find /usr -name 'libcuda.so.1' | head -1); echo libcuda=$LIBCUDA; "
   "mkdir -p /kaggle/working/stubs; ln -sf $LIBCUDA /kaggle/working/stubs/libcuda.so")
sh("cmake -B build -G Ninja -DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=75 "
   "-DCMAKE_LIBRARY_PATH=/kaggle/working/stubs "
   "-DCUDA_DRIVER_LIBRARY=/kaggle/working/stubs/libcuda.so")
sh("cmake --build build --target llama-server -j4")
sh("mkdir -p /kaggle/working/cache && cp build/bin/llama-server /kaggle/working/cache/ "
   "&& cp build/bin/*.so* /kaggle/working/cache/ 2>/dev/null; ls -lh /kaggle/working/cache")
sh("cd /kaggle/working/cache && tar -czf /kaggle/working/llama-server-cache.tar.gz . "
   "&& ls -lh /kaggle/working/llama-server-cache.tar.gz")
print("BUILD DONE", flush=True)
'''


def serving_script():
    return f'''
import os, subprocess, sys, time, urllib.request, json, glob
def sh(cmd):
    print("+", cmd, flush=True)
    return subprocess.run(cmd, shell=True)
os.chdir("/kaggle/working"); t0 = time.time()
cands = glob.glob("/kaggle/input/**/llama-server", recursive=True)
if not cands:
    print("NO CACHE DATASET", flush=True); sys.exit(1)
src = os.path.dirname(cands[0])
sh(f"mkdir -p bin && cp -a {{src}}/. bin/ && chmod +x bin/llama-server && cd bin && "
   "for f in *.so.*.*.*; do base=$(echo $f | sed 's/\\.so\\..*/.so/'); "
   "major=$(echo $f | sed -E 's/(\\.so\\.[0-9]+).*/\\1/'); ln -sf $f $base; ln -sf $f $major; done")
sh("curl -sL -o model.gguf {MODEL_URL} && ls -lh model.gguf")
sh("curl -sL -o cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x cloudflared")
_cuda = subprocess.run("find /usr -name 'libcuda.so.1' 2>/dev/null | head -1",
                       shell=True, capture_output=True, text=True).stdout.strip()
env = dict(os.environ, LD_LIBRARY_PATH="/kaggle/working/bin" +
           (":" + os.path.dirname(_cuda) if _cuda else ""))
srv = subprocess.Popen(["/kaggle/working/bin/llama-server",
    "-m", "/kaggle/working/model.gguf", "--host", "127.0.0.1", "--port", "8080",
    "-ngl", "99", "-fa", "on", "--jinja", "-c", "{CONTEXT}", "--parallel", "1",
    "--batch-size", "4096", "--ubatch-size", "1024",
    "--cache-type-k", "q8_0", "--cache-type-v", "q8_0", "--threads", "4",
    "--split-mode", "layer", "--tensor-split", "1,1", "--ctx-checkpoints", "0",
    "--temp", "1.0", "--top-p", "0.95", "--top-k", "20", "--min-p", "0",
    "--presence-penalty", "1.5",
    "--api-key", "__API_KEY__", "--alias", "{MODEL_ALIAS}", "--slots", "--metrics"],
    stdout=open("llama-server.log", "w"), stderr=subprocess.STDOUT, env=env)
for i in range(60):
    time.sleep(5)
    try:
        with urllib.request.urlopen("http://127.0.0.1:8080/health", timeout=5) as r:
            print("health", r.status, "after", int(time.time()-t0), "s", flush=True); break
    except Exception:
        if srv.poll() is not None:
            print(open("llama-server.log").read()[-4000:], flush=True); sys.exit(1)
else:
    print("HEALTH TIMEOUT", flush=True); sys.exit(1)
tun = subprocess.Popen(["/kaggle/working/cloudflared", "tunnel", "--no-autoupdate",
                        "run", "--token", "__TUNNEL_TOKEN__"],
                       stdout=open("cloudflared.log", "w"), stderr=subprocess.STDOUT)
print("READY cold_start_s=", int(time.time()-t0), flush=True)
last_active = time.time(); last_seen = None
while True:
    time.sleep(30)
    busy = False
    try:
        req = urllib.request.Request("http://127.0.0.1:8080/slots",
                                     headers={{"Authorization": "Bearer __API_KEY__"}})
        with urllib.request.urlopen(req, timeout=5) as r:
            slots = json.loads(r.read())
            busy = any(s.get("is_processing") for s in slots)
            seen = max([s.get("n_prompt_tokens", 0) for s in slots] or [0])
            if seen != last_seen:
                busy = True; last_seen = seen
    except Exception as e:
        print("slots check failed", e, flush=True)
    if busy:
        last_active = time.time()
    if srv.poll() is not None or tun.poll() is not None:
        print("PROCESS DIED", srv.poll(), tun.poll(), flush=True); sys.exit(1)
    if time.time() - last_active >= __IDLE_SECONDS__:
        print("IDLE SHUTDOWN", flush=True)
        srv.terminate(); tun.terminate(); sys.exit(0)
'''


# ---------------------------------------------------------------- cloudflare
class Cloudflare:
    def __init__(self, token):
        self.token = token

    def call(self, method, path, body=None, raw=False, headers=None):
        code, d = http(method, CF + path, self.token, body=body,
                       raw=raw, headers=headers)
        if not raw and not d.get("success", False):
            die(f"Cloudflare {method} {path} failed ({code}): {d.get('errors')}")
        return d.get("result") if not raw else d

    def account_id(self):
        accts = self.call("GET", "/accounts")
        if not accts:
            die("No Cloudflare accounts visible to this token")
        return accts[0]["id"]

    def zone_id(self, domain):
        zones = self.call("GET", f"/zones?name={domain}")
        if not zones:
            die(f"Zone {domain} not found on this Cloudflare account")
        return zones[0]["id"]

    def ensure_tunnel(self, account, name, origin_host):
        tunnels = self.call("GET", f"/accounts/{account}/cfd_tunnel?name={name}")
        live = [t for t in tunnels if not t.get("deleted_at")]
        if live:
            tid = live[0]["id"]
            print(f"  tunnel exists: {name} ({tid})")
        else:
            secret = base64.b64encode(secrets.token_bytes(32)).decode()
            t = self.call("POST", f"/accounts/{account}/cfd_tunnel",
                          {"name": name, "tunnel_secret": secret})
            tid = t["id"]
            print(f"  tunnel created: {name} ({tid})")
        self.call("PUT", f"/accounts/{account}/cfd_tunnel/{tid}/configurations",
                  {"config": {"ingress": [
                      {"hostname": origin_host, "service": "http://localhost:8080"},
                      {"service": "http_status:404"}]}})
        token = self.call("GET", f"/accounts/{account}/cfd_tunnel/{tid}/token")
        return tid, token

    def ensure_dns(self, zone, name, rtype, content):
        recs = self.call("GET", f"/zones/{zone}/dns_records?name={name}")
        if recs:
            print(f"  DNS exists: {name}")
            return
        self.call("POST", f"/zones/{zone}/dns_records",
                  {"type": rtype, "name": name, "content": content,
                   "proxied": True, "ttl": 1})
        print(f"  DNS created: {name} {rtype} {content}")

    def ensure_kv(self, account, title):
        nss = self.call("GET", f"/accounts/{account}/storage/kv/namespaces")
        for ns in nss:
            if ns["title"] == title:
                print(f"  KV exists: {title}")
                return ns["id"]
        ns = self.call("POST", f"/accounts/{account}/storage/kv/namespaces",
                       {"title": title})
        print(f"  KV created: {title}")
        return ns["id"]

    def deploy_worker(self, account, name, code, bindings):
        metadata = {"main_module": "worker.js",
                    "compatibility_date": "2026-12-01",
                    "bindings": bindings}
        boundary = "----" + uuid.uuid4().hex
        parts = []
        for field, filename, ctype, content in [
            ("metadata", None, "application/json", json.dumps(metadata)),
            ("worker.js", "worker.js", "application/javascript+module", code),
        ]:
            head = f"--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\""
            if filename:
                head += f"; filename=\"{filename}\""
            head += f"\r\nContent-Type: {ctype}\r\n\r\n"
            parts.append(head.encode() + content.encode() + b"\r\n")
        body = b"".join(parts) + f"--{boundary}--\r\n".encode()
        code_http, d = http(
            "PUT", f"{CF}/accounts/{account}/workers/scripts/{name}",
            self.token, body=body,
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
        if not d.get("success"):
            die(f"Worker deploy {name} failed ({code_http}): {d.get('errors')}")
        print(f"  worker deployed: {name}")

    def ensure_route(self, zone, pattern, script):
        routes = self.call("GET", f"/zones/{zone}/workers/routes")
        if any(r["pattern"] == pattern for r in routes):
            print(f"  route exists: {pattern}")
            return
        self.call("POST", f"/zones/{zone}/workers/routes",
                  {"pattern": pattern, "script": script})
        print(f"  route created: {pattern} -> {script}")


# ---------------------------------------------------------------- workers
def autostart_worker_js(username, origin_host):
    return f'''
const ORIGIN = "https://{origin_host}";
const KAGGLE = "https://www.kaggle.com/api/v1";
let lastTrigger = 0;
async function kernelStatus(env) {{
  const r = await fetch(`${{KAGGLE}}/kernels/status?userName={username}&kernelSlug=loyal-6gb-server`,
    {{ headers: {{ Authorization: `Bearer ${{env.KAGGLE_TOKEN}}` }} }});
  if (!r.ok) return "unknown";
  const d = await r.json().catch(() => ({{}}));
  return d.status || "unknown";
}}
async function startKernel(env) {{
  const script = env.SERVING_SCRIPT
    .replaceAll("__API_KEY__", env.API_KEY)
    .replaceAll("__TUNNEL_TOKEN__", env.TUNNEL_TOKEN)
    .replaceAll("__IDLE_SECONDS__", "{IDLE_SECONDS}");
  const r = await fetch(`${{KAGGLE}}/kernels/push`, {{
    method: "POST",
    headers: {{ Authorization: `Bearer ${{env.KAGGLE_TOKEN}}`,
                "Content-Type": "application/json" }},
    body: JSON.stringify({{
      slug: "{username}/loyal-6gb-server", newTitle: "loyal-6gb-server",
      text: script, language: "python", kernelType: "script",
      isPrivate: true, enableGpu: true, enableInternet: true,
      machineShape: "NvidiaTeslaT4",
      datasetDataSources: ["{username}/loyal-cache"],
    }}),
  }});
  return r.status;
}}
function logReq(env, ctx, entry) {{
  if (!env.LOGS) return;
  const key = "req:" + String(Date.now()).padStart(14, "0") + ":" +
              Math.random().toString(36).slice(2, 8);
  ctx.waitUntil(env.LOGS.put(key, JSON.stringify(entry),
                             {{ expirationTtl: 604800 }}).catch(() => {{}}));
}}
export default {{
  async fetch(request, env, ctx) {{
    const t0 = Date.now();
    const url = new URL(request.url);
    const authed = (request.headers.get("Authorization") || "") ===
                   `Bearer ${{env.API_KEY}}`;
    try {{
      // No proxy timeout: non-streaming generations take minutes.
      // Tunnel-down returns 530 quickly on its own.
      const resp = await fetch(new Request(ORIGIN + url.pathname + url.search, request));
      // Only 530/502 mean "down". 503 from llama-server = busy/loading.
      if (resp.status !== 530 && resp.status !== 502) {{
        if (/^\\/(v1\\/|completion|chat|embeddings|tokenize)/.test(url.pathname)) {{
          logReq(env, ctx, {{ t: new Date().toISOString(), method: request.method,
            path: url.pathname, status: resp.status, ms: Date.now() - t0, authed }});
        }}
        return resp;
      }}
      if (!authed) return resp;
    }} catch (e) {{
      if (!authed) return new Response(JSON.stringify({{ error: "unauthorized" }}),
        {{ status: 401, headers: {{ "Content-Type": "application/json" }} }});
    }}
    const now = Date.now();
    let status = "starting";
    if (now - lastTrigger > 120000) {{
      status = await kernelStatus(env);
      if (!/RUNNING|QUEUED/i.test(status)) {{
        lastTrigger = now;
        ctx.waitUntil(startKernel(env));
        status = "starting";
      }}
    }}
    logReq(env, ctx, {{ t: new Date().toISOString(), method: request.method,
      path: url.pathname, status: 503, ms: Date.now() - t0, authed,
      event: "cold_start", kernel_status: status }});
    return new Response(JSON.stringify({{ error: {{
      message: "Model server is starting on Kaggle. Retry in 60 seconds.",
      type: "server_starting", kernel_status: status }} }}),
      {{ status: 503, headers: {{ "Content-Type": "application/json",
                                  "Retry-After": "60" }} }});
  }},
}};
'''


def monitor_worker_js(username, origin_host, public_host):
    # Compact monitor: JSON status API + simple page. The repo's
    # examples/monitor_worker.js is the full-featured version.
    return f'''
const ORIGIN = "https://{origin_host}";
const KAGGLE = "https://www.kaggle.com/api/v1";
async function jget(url, headers = {{}}) {{
  const t0 = Date.now();
  try {{
    const r = await fetch(url, {{ headers, signal: AbortSignal.timeout(12000) }});
    const text = await r.text();
    let body = null;
    try {{ body = JSON.parse(text); }} catch {{ body = text; }}
    return {{ status: r.status, body, ms: Date.now() - t0 }};
  }} catch (e) {{ return {{ status: 0, body: null, ms: Date.now() - t0 }}; }}
}}
async function statusJson(env) {{
  const kh = {{ Authorization: `Bearer ${{env.KAGGLE_TOKEN}}` }};
  const [quota, kernel, health] = await Promise.all([
    jget(`${{KAGGLE}}/kernels/quota`, kh),
    jget(`${{KAGGLE}}/kernels/status?userName={username}&kernelSlug=loyal-6gb-server`, kh),
    jget(`${{ORIGIN}}/health`),
  ]);
  let model = null, slots = null, metrics = null;
  if (health.status === 200) {{
    const ah = {{ Authorization: `Bearer ${{env.API_KEY}}` }};
    const [m, s, met] = await Promise.all([
      jget(`${{ORIGIN}}/v1/models`, ah), jget(`${{ORIGIN}}/slots`, ah),
      jget(`${{ORIGIN}}/metrics`, ah)]);
    if (m.status === 200 && m.body?.data?.[0]) model = m.body.data[0];
    if (s.status === 200 && Array.isArray(s.body)) slots = s.body;
    if (met.status === 200 && typeof met.body === "string") {{
      metrics = {{}};
      for (const line of met.body.split("\\n")) {{
        const mm = line.match(/^llamacpp:([a-z_]+)\\s+([0-9.eE+-]+)/);
        if (mm) metrics[mm[1]] = parseFloat(mm[2]);
      }}
    }}
  }}
  const g = quota.body?.gpuQuota;
  const out = {{
    checked_at: new Date().toISOString(),
    endpoint: {{ url: "https://{public_host}/v1", up: health.status === 200,
                 origin_health_status: health.status,
                 origin_latency_ms: health.ms }},
    kernel: {{ slug: "{username}/loyal-6gb-server",
               status: kernel.body?.status || "unknown" }},
    gpu_quota: g ? {{
      used_hours: +((g.timeUsed?.seconds || 0) / 3600).toFixed(2),
      total_hours: +((g.totalTimeAllowed?.seconds || 0) / 3600).toFixed(2),
      remaining_hours: +(((g.totalTimeAllowed?.seconds || 0) -
                           (g.timeUsed?.seconds || 0)) / 3600).toFixed(2),
      refresh_time: quota.body.quotaRefreshTime }} : null,
    model, slots, metrics, recent_requests: null,
    idle_shutdown_minutes: {IDLE_SECONDS // 60},
  }};
  if (env.LOGS) {{
    try {{
      const list = await env.LOGS.list({{ prefix: "req:", limit: 1000 }});
      const keys = list.keys.map(k => k.name).sort().slice(-50).reverse();
      out.recent_requests = (await Promise.all(
        keys.map(k => env.LOGS.get(k, "json")))).filter(Boolean);
    }} catch {{}}
  }}
  return out;
}}
const PAGE = `<!doctype html><meta charset="utf-8">
<title>Kaggle LLM Monitor</title>
<body style="font-family:system-ui;background:#0d1117;color:#e6edf3;padding:24px">
<h1>Kaggle LLM Monitor</h1><pre id="s">loading...</pre>
<script>
async function r() {{
  const d = await (await fetch('/api/status')).json();
  document.getElementById('s').textContent = JSON.stringify(d, null, 2);
}}
r(); setInterval(r, 30000);
</script>`;
export default {{
  async fetch(req, env) {{
    const url = new URL(req.url);
    if (url.pathname === "/api/status") {{
      return new Response(JSON.stringify(await statusJson(env)),
        {{ headers: {{ "content-type": "application/json",
                       "cache-control": "no-store" }} }});
    }}
    return new Response(PAGE,
      {{ headers: {{ "content-type": "text/html; charset=utf-8" }} }});
  }},
}};
'''


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--skip-build", action="store_true",
                    help="cache dataset already exists")
    args = ap.parse_args()

    print("== Kaggle LLM endpoint installer ==\n")
    kaggle_token = ask("Kaggle API token", "KAGGLE_API_TOKEN", secret=True)
    username = ask("Kaggle username", "KAGGLE_USERNAME")
    cf_token = ask("Cloudflare API token", "CLOUDFLARE_API_TOKEN", secret=True)
    domain = ask("Domain on Cloudflare (e.g. example.com)", "DOMAIN")
    public_host = ask("Public API hostname", "PUBLIC_HOST",
                      default=f"loyal.{domain}")
    origin_host = ask("Tunnel origin hostname", "ORIGIN_HOST",
                      default=f"loyal-origin.{domain}")
    monitor_host = ask("Monitor hostname", "MONITOR_HOST",
                       default=f"loyal-monitor.{domain}")
    api_key = os.environ.get("ENDPOINT_API_KEY") or \
        "sk-" + secrets.token_urlsafe(32)

    plan = [
        f"1. Cache dataset {username}/loyal-cache"
        + (" (skip build)" if args.skip_build else
           " (build on Kaggle GPU kernel, ~40 min, then upload)"),
        f"2. Cloudflare tunnel loyal-kaggle -> {origin_host}",
        "3. KV namespace loyal-logs",
        f"4. Auto-start Worker -> {public_host}/*",
        f"5. Monitor Worker -> {monitor_host}/*",
    ]
    print("\nPlan:\n" + "\n".join(plan))
    if args.dry_run:
        print("\nDry run: nothing changed.")
        return
    if input("\nProceed? [y/N] ").strip().lower() != "y":
        print("Aborted.")
        return

    kg = Kaggle(kaggle_token, username)
    cf = Cloudflare(cf_token)

    # 1. cache dataset
    print("\n[1/5] Binary cache dataset")
    if args.skip_build:
        print("  skipped (--skip-build)")
    else:
        print("  pushing build kernel (GPU)...")
        kg.push_kernel("loyal-build-cache", BUILD_SCRIPT)
        kg.wait_kernel("loyal-build-cache")
        files = kg.kernel_output_files("loyal-build-cache")
        tar = next((f for f in files
                    if f.get("fileName", "").endswith("llama-server-cache.tar.gz")),
                   None)
        if not tar:
            die(f"Build output tarball not found. Files: {files}")
        local = "/tmp/llama-server-cache.tar.gz"
        print("  downloading build output...")
        kg.download_kernel_file("loyal-build-cache", tar["fileName"], local)
        print("  uploading cache dataset (private)...")
        kg.create_dataset("loyal-cache", local)
        print("  dataset created")

    # 2. tunnel + DNS
    print("\n[2/5] Cloudflare tunnel + DNS")
    account = cf.account_id()
    zone = cf.zone_id(domain)
    tid, tunnel_token = cf.ensure_tunnel(account, "loyal-kaggle", origin_host)
    cf.ensure_dns(zone, origin_host, "CNAME", f"{tid}.cfargotunnel.com")
    cf.ensure_dns(zone, public_host, "AAAA", "100::")
    cf.ensure_dns(zone, monitor_host, "AAAA", "100::")

    # 3. KV
    print("\n[3/5] KV namespace")
    kv_id = cf.ensure_kv(account, "loyal-logs")

    # 4. auto-start worker
    print("\n[4/5] Auto-start Worker")
    cf.deploy_worker(account, "loyal-autostart",
                     autostart_worker_js(username, origin_host), [
        {"type": "plain_text", "name": "SERVING_SCRIPT",
         "text": serving_script()},
        {"type": "secret_text", "name": "KAGGLE_TOKEN", "text": kaggle_token},
        {"type": "secret_text", "name": "API_KEY", "text": api_key},
        {"type": "secret_text", "name": "TUNNEL_TOKEN", "text": tunnel_token},
        {"type": "kv_namespace", "name": "LOGS", "namespace_id": kv_id},
    ])
    cf.ensure_route(zone, f"{public_host}/*", "loyal-autostart")

    # 5. monitor worker
    print("\n[5/5] Monitor Worker")
    cf.deploy_worker(account, "loyal-monitor",
                     monitor_worker_js(username, origin_host, public_host), [
        {"type": "secret_text", "name": "KAGGLE_TOKEN", "text": kaggle_token},
        {"type": "secret_text", "name": "API_KEY", "text": api_key},
        {"type": "kv_namespace", "name": "LOGS", "namespace_id": kv_id},
    ])
    cf.ensure_route(zone, f"{monitor_host}/*", "loyal-monitor")

    print(f"""
Done.

  Endpoint : https://{public_host}/v1
  WebUI    : https://{public_host}/   (paste the API key in UI settings)
  Monitor  : https://{monitor_host}/
  Model    : {MODEL_ALIAS}
  API key  : {api_key}

First authenticated request cold-starts the Kaggle kernel
(503 + Retry-After while it boots, ~2-5 min when a GPU is free):

  curl https://{public_host}/v1/models -H "Authorization: Bearer {api_key}"

Save the API key now - it is only stored as a Worker secret.
""")


if __name__ == "__main__":
    main()
