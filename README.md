# KLE — Auto-Starting LLM Endpoint on Kaggle

**KLE** (**Kaggle LLM Endpoint**) is a step-by-step guide to serving a GGUF
language model on Kaggle's free dual-T4 notebooks, behind your own domain,
with an endpoint that wakes itself up on request and sleeps when idle.

**Recommended model:**
[Loyal-6GB-CHiPS-Abliterated](https://huggingface.co/Kujirachan/Loyal-6GB-CHiPS-Abliterated-GGUF)
— 26.9B parameters ternary-quantized to ~6.4 GB, 256k trained context,
and the model this guide was built and measured with (~290 tok/s prompt
processing, ~12–14 tok/s generation). Any GGUF model that fits in
~32 GB of VRAM (dual T4) works with the same system; where Loyal needs
something special (a llama.cpp patch), the guide says so and notes what
to skip for standard models.

- 🔌 **OpenAI-compatible API** (`/v1/chat/completions`, `/v1/models`, …)
- 💬 **Built-in WebUI** at the root of your domain
- 🚀 **Auto-start** — an authenticated request wakes the Kaggle kernel
  when it's asleep (cold start ~2–5 min, no recompiling)
- 💤 **Auto-stop** after 30 minutes idle, so you don't waste GPU hours
- 🧠 **256k context** with the recommended model (262,144 tokens, its trained maximum)
- 📊 **Monitor page** — kernel status/controls, remaining GPU quota,
  model slot, server metrics/props, recent API requests with filters/export,
  and a dark/light theme switch

Loyal is a reasoning model — give clients `max_tokens` ≥ 1024.

---

## Table of contents

- [Disclaimer](#disclaimer)
- [Quick start (automated)](#quick-start-automated)
- [Development](#development)
- [Environment variables](#environment-variables)
- [How it works](#how-it-works)
- [What you need](#what-you-need)
- [Manual installation](#manual-installation)
  - [Step 1 — Kaggle API token](#step-1--kaggle-api-token)
  - [Step 2 — Build llama-server](#step-2--build-llama-server-once-patched-for-loyal)
  - [Step 3 — Upload the binary cache](#step-3--upload-the-binary-cache-as-a-private-dataset)
  - [Step 4 — Cloudflare Tunnel + DNS](#step-4--cloudflare-tunnel--dns)
  - [Step 5 — The serving kernel script](#step-5--the-serving-kernel-script)
  - [Step 6 — Deploy the merged Worker](#step-6--deploy-the-merged-worker)
  - [Step 7 — Test it](#step-7--test-it)
  - [Step 8 — Monitor page](#step-8--monitor-page-optional)
- [Day-to-day operations](#day-to-day-operations)
- [Troubleshooting](#troubleshooting)
- [Credits](#credits)

---

## Disclaimer

This is a personal-scale setup, provided as-is with no warranty and no
guarantee of availability: Kaggle GPU queueing, quota limits, and
session caps mean the endpoint can be slow to wake or unavailable.

- **Use your own account, within the rules.** Kaggle's GPU quota
  (30 h/week) is per person. Run this on your own Kaggle account for
  your own use, in line with [Kaggle's Terms](https://www.kaggle.com/terms)
  and [Cloudflare's Terms](https://www.cloudflare.com/terms/). Do not
  rotate multiple accounts, share accounts, or otherwise try to get
  around quota limits — that risks suspension of the accounts involved.
- **You are responsible for your deployment**: the model you serve,
  who can access your endpoint, and what it's used for. Keep your API
  key private; anyone with it can wake the kernel and spend your GPU
  hours. Unauthenticated requests cannot wake it by design — don't
  remove that protection.
- **Model licensing is separate.** Check the license of whatever model
  you serve (the recommended Loyal model and its base model have their
  own terms) and comply with it.
- **Secrets stay yours.** Tokens go in `.env` (gitignored) and Worker
  secret bindings only. Never commit `.env` or paste tokens into
  issues, screenshots, or chat.

---

## Quick start (automated)

[`scripts/setup.ts`](scripts/setup.ts) (built to `dist/setup.js` by
`npm run build` and run with `npm run setup`) automates the whole
installation below — Kaggle build kernel + cache dataset, Cloudflare
tunnel/DNS/KV, the merged Worker, routes — using your Kaggle API key and
a Cloudflare API token. Node.js 18+ is required for building; the
bundled installer and Worker have no npm runtime dependencies:

```bash
git clone https://github.com/itsROVOID/Kaggle-LLM-Endpoint
cd Kaggle-LLM-Endpoint
npm install && npm run build    # build Worker + installer from TypeScript
cp .env.example .env            # fill in your tokens/domain
npm run setup -- --dry-run      # see the plan first
npm run setup                   # install
# already have the cache dataset? add --skip-build
```

It reads everything from `.env` (see [`.env.example`](.env.example);
anything missing is prompted), deploys the ready-to-work TypeScript Worker
in [`src/`](src/) (built to `dist/worker.js`) with your values as Worker
bindings, and prints your endpoint + API key at the end. To rebuild after
editing the source: `npm install && npm run build`. `.env` is gitignored —
never commit it. The Cloudflare token needs: Workers Scripts Edit, Cloudflare
Tunnel Edit, Workers KV Storage Edit, DNS Edit, Workers Routes Edit.

Prefer doing it by hand, or want to understand each piece? The manual
method follows — it's exactly what the script automates.

---

## Development

All maintained source is TypeScript; the Worker and installer are bundled
artifacts in `dist/` (rebuild them after changing source):

| Path | Purpose |
|---|---|
| `src/worker.ts` | Single Worker entrypoint dispatching endpoint vs monitor host |
| `src/endpoint/proxy.ts` | Warm proxy, cold-start wake contract, stream aggregation |
| `src/monitor/` | Monitor API routes and status aggregation |
| `src/ui/` | Monitor HTML, CSS, and browser TypeScript (compiled into the Worker) |
| `src/serving/` | Kaggle serving runtime, compiled and wrapped in a generated launcher |
| `src/kaggle/` | Kaggle build-cache runtime and launcher helper |
| `src/lib/` | Shared HTTP, Kaggle, chat aggregation, and logging helpers |
| `scripts/setup.ts` | Automated installer CLI (`npm run setup`; bundled to `dist/setup.js`) |
| `build.ts` | `esbuild` bundling for `dist/worker.js` and `dist/setup.js` |
| `tests/` | Worker/UI behavior tests |

```bash
npm run build   # bundle dist/worker.js and dist/setup.js
npm run check   # TypeScript type-check
npm test        # build + worker tests
```

`dist/worker.js` is the artifact deployed to Cloudflare; `scripts/setup.ts`
(run via `npm run setup` after `npm run build`) deploys it and updates both
Worker routes.

---

## Environment variables

Copy [`.env.example`](.env.example) to `.env` and fill it in.
`scripts/setup.ts` reads `.env` automatically (real environment
variables take precedence; anything still missing is prompted).

| Variable | Required | Description |
|---|---|---|
| `KAGGLE_API_TOKEN` | ✅ | Kaggle API token (Kaggle → Settings → API → Create New Token) |
| `KAGGLE_USERNAME` | ✅ | Your Kaggle username, from your profile URL |
| `CLOUDFLARE_API_TOKEN` | ✅ | Cloudflare API token with Workers Scripts Edit, Cloudflare Tunnel Edit, Workers KV Storage Edit, DNS Edit, Workers Routes Edit |
| `DOMAIN` | ✅ | Your domain on Cloudflare, e.g. `example.com` |
| `PUBLIC_HOST` | — | Public API + WebUI hostname (default `loyal.<DOMAIN>`) |
| `ORIGIN_HOST` | — | Tunnel origin hostname (default `loyal-origin.<DOMAIN>`) |
| `MONITOR_HOST` | — | Monitor page hostname (default `loyal-monitor.<DOMAIN>`) |
| `PUBLIC_PATH` | — | Optional secret URL prefix for the endpoint host (e.g. `s3cr3t`) |
| `MONITOR_PATH` | — | Optional secret URL prefix for the monitor host; also gates whether the monitor UI shows the API key |
| `MONITOR_ENABLED` | — | `false` disables the monitor URL completely (404). Worker var only — set here or in Cloudflare, not in the monitor UI |
| `WEBUI_ENABLED` | — | `false` disables the llama.cpp WebUI completely (API only). Worker var only — set here or in Cloudflare, not in the monitor UI |
| `ENDPOINT_API_KEY` | — | API key clients must send. Leave empty and the installer generates one and prints it once |

The installer publishes one Worker (`loyal-kaggle`) routed on both
hostnames and passes these as bindings — `ORIGIN_HOST`, `PUBLIC_URL`,
`PUBLIC_HOST`, `MONITOR_HOST`, `KAGGLE_USERNAME`,
`MONITOR_ENABLED`, `WEBUI_ENABLED` (plus optional `PUBLIC_PATH` /
`MONITOR_PATH`) as plain-text vars; `KAGGLE_TOKEN`, `API_KEY`,
`TUNNEL_TOKEN` as secrets — so the TypeScript sources in `src/` need no
editing. Run `npm run build` after changing `src/`; then `npm run setup`
deploys `dist/worker.js`. `.env` is gitignored; never commit it.

---

## How it works

```
client ──► Cloudflare Worker (your domain)
             │ warm: proxy to tunnel ──► cloudflared ──► llama-server (Kaggle)
             │ cold + valid API key: push kernel via Kaggle API,
             │   reply 503 + Retry-After until it's up
             └ cold + no key: error passthrough (strangers can't wake it)

Kaggle kernel (private, dual T4)
  ├─ prebuilt patched llama-server from a private dataset (no compile)
  ├─ downloads the GGUF model from Hugging Face at boot
  ├─ serves on localhost:8080, exposed via Cloudflare Tunnel
  └─ exits after 30 min idle
```

Why patched llama.cpp? Only for Loyal: stock llama.cpp can't read its
custom ternary quantization, so it needs LoyalAI's patch on a pinned
llama.cpp commit (Step 2). For a standard GGUF model, build stock
llama.cpp — or use a prebuilt release — and skip the patch.

---

## What you need

| Thing | Notes |
|---|---|
| Kaggle account | Phone-verified, GPU quota (30 h/week) |
| Cloudflare account + a domain | Free plan is fine (Workers + Tunnel) |
| Node.js 18+ | Required for the TypeScript installer/Worker build; optional `kaggle` CLI if deploying kernels/datasets by hand |
| ~1 hour | Mostly waiting for the one-time compile |

Throughout, replace `YOUR_KAGGLE_USERNAME`, `loyal.example.com`, etc.
with your own values. The real, ready-to-run code is in [`src/`](src/) (TypeScript modules, bundled to `dist/worker.js`) and [`scripts/`](scripts/) — you only set env vars (see [`.env.example`](.env.example)).

---

## Manual installation

## Step 1 — Kaggle API token

Kaggle → Settings → API → **Create New Token**. Save it somewhere safe;
you'll use it as `KAGGLE_API_TOKEN` for the CLI and later as a Worker
secret. Never commit it to git.

## Step 2 — Build llama-server (once; patched for Loyal)

Create a **private** Kaggle notebook/script with **GPU T4** accelerator
and internet on. It must be a GPU kernel — CPU kernels have no CUDA
toolkit and the build fails immediately.

The build:

1. Clone llama.cpp at commit
   `1f1e6cb26a478c772d8d1c1d456f62ecd1a3be6c`.
2. **Loyal only:** apply `llama-cpp-explicit-post.patch` from the
   [`LoyalAI/loyal-6gb`](https://huggingface.co/LoyalAI/loyal-6gb) repo.
   Other models: skip the patch (and the pinned commit).
3. **The Kaggle CUDA fix (important):** Kaggle's CUDA stubs directories
   are empty, so linking fails with `cannot find -lCUDA::cuda_driver`.
   Find the real driver library and point CMake at it:

   ```bash
   LIBCUDA=$(find /usr -name 'libcuda.so.1' | head -1)
   mkdir -p stubs && ln -sf "$LIBCUDA" stubs/libcuda.so
   cmake -B build -G Ninja \
     -DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=75 \
     -DCMAKE_LIBRARY_PATH=$PWD/stubs \
     -DCUDA_DRIVER_LIBRARY=$PWD/stubs/libcuda.so
   cmake --build build --target llama-server -j4
   ```

   (Architecture 75 = T4/Turing.)
4. Package `llama-server` plus its shared libraries
   (`libggml*.so*`, `libllama*.so*`, …) into a tarball (~64 MB) and
   download it from the kernel output.

Compile takes ~35–40 minutes. You only do this once — that's the whole
point of the cache in Step 3.

## Step 3 — Upload the binary cache as a private dataset

```bash
mkdir loyal-cache && cd loyal-cache
# put llama-server + .so files here (or the tarball contents)
cat > dataset-metadata.json <<'EOF'
{"title": "loyal-cache", "id": "YOUR_KAGGLE_USERNAME/loyal-cache",
 "licenses": [{"name": "CC0-1.0"}]}
EOF
kaggle datasets create -p . --dir-mode zip
```

Keep it **private**. Note: Kaggle extracts archives into the dataset
root and turns symlinks into empty placeholder files — the serving
script in Step 5 recreates the `.so` symlinks at boot.

## Step 4 — Cloudflare Tunnel + DNS

1. Create a tunnel (Zero Trust → Networks → Tunnels, or via API).
   Save the tunnel token.
2. Add a public hostname, e.g. `loyal-origin.example.com`,
   pointing to `http://localhost:8080`.
3. Your public API hostname (`loyal.example.com`) will be a Worker
   route (Step 6), not the tunnel directly — the Worker is what
   implements auto-start and protects wake-ups behind your API key.

## Step 5 — The serving kernel script

Use the TypeScript serving runtime in [`src/serving/runtime.ts`](src/serving/runtime.ts)
(the Worker bundles it to JavaScript and wraps it in a generated launcher
because Kaggle kernels require a Python entrypoint; both the serving and
automated build-cache kernels need `node` or `nodejs` available). The
automated installer uses the same wrapper for [`src/kaggle/build-cache.ts`](src/kaggle/build-cache.ts).
At boot it:

1. Finds `llama-server` in the attached cache dataset, copies it to a
   writable folder, recreates `.so` symlinks.
2. Finds `libcuda.so.1` (`find /usr …`) and adds its directory to
   `LD_LIBRARY_PATH` — skip this and the server dies with exit 127:
   `libcuda.so.1: cannot open shared object file`.
3. Downloads the model from Hugging Face (recommended:
   `loyal-6gb-CHiPS-Abliterated-Q8_0-edits.gguf`, 6.37 GB — swap in
   your own GGUF URL for another model) and `cloudflared` from GitHub.
4. Starts llama-server:

   ```bash
   llama-server -m model.gguf -ngl 99 -fa on --jinja \
     --host 127.0.0.1 --port 8080 \
     -c 262144 --parallel 1 \
     --cache-type-k q8_0 --cache-type-v q8_0 \
     --batch-size 4096 --ubatch-size 1024 \
     --split-mode layer --tensor-split 1,1 \
     --threads 4 --ctx-checkpoints 0 \
     --temp 1.0 --top-p 0.95 --top-k 20 --min-p 0 --presence-penalty 1.5 \
     --api-key YOUR_API_KEY --alias loyal-6gb-chips-abliterated \
     --slots --metrics
   ```

   - `--parallel 1` matters: the default 4 slots **split your context
     four ways**.
   - q8_0 KV cache halves KV memory so 256k context fits on dual T4s.
   - Layer split (not tensor) because T4s have no NVLink.
5. Starts `cloudflared` with your tunnel token.
6. Polls `/slots` every 30 s; exits after 30 min with no activity.
   (Don't detect idle via log-file size — the polling itself logs.)

The Worker fills the API key, tunnel token, and idle timeout into the
generated launcher as environment variables when it pushes the kernel, so
no secrets live in the TypeScript runtime source.

## Step 6 — Deploy the merged Worker

Build the TypeScript sources with `npm install && npm run build`, then
deploy [`dist/worker.js`](dist/worker.js) as one Cloudflare Worker
(`loyal-kaggle`) with routes for both `loyal.example.com/*` and
`loyal-monitor.example.com/*` and bindings:

| Binding | Type | Value |
|---|---|---|
| `ORIGIN_HOST` | plain text | your tunnel origin hostname |
| `PUBLIC_URL` | plain text | `https://loyal.example.com/v1` |
| `PUBLIC_HOST` | plain text | `loyal.example.com` |
| `MONITOR_HOST` | plain text | `loyal-monitor.example.com` |
| `KAGGLE_USERNAME` | plain text | your Kaggle username |
| `MONITOR_ENABLED` | plain text | `false` to disable the monitor (default `true`) |
| `WEBUI_ENABLED` | plain text | `false` to disable the llama.cpp WebUI (default `true`) |
| `PUBLIC_PATH` | plain text | optional secret prefix for the endpoint host |
| `MONITOR_PATH` | plain text | optional secret prefix for the monitor host |
| `KAGGLE_TOKEN` | secret | your Kaggle API token |
| `API_KEY` | secret | a long random key you invent |
| `TUNNEL_TOKEN` | secret | your tunnel token |
| `LOGS` | KV namespace | optional, for the request log/monitor |

Behavior:

- **Warm:** proxies everything to the tunnel origin. The WebUI at `/`
  and the API at `/v1/*` both work. No proxy timeout — non-streaming
  generations take minutes (a 10 s timeout here caused false
  "server starting" errors; see the problems doc).
- **Cold + valid key:** checks kernel status via the Kaggle API,
  pushes the serving kernel if needed
  (`POST /api/v1/kernels/push`, private, T4, internet on, cache
  dataset attached), replies `503` with `Retry-After: 60` and
  `kernel_status`. Clients should retry.
- **Cold + no/invalid key:** error passthrough. Nobody else can spend
  your GPU hours.
- Only 530/502 from the origin mean "down". A 503 from llama-server
  means "busy/loading" and is passed through as-is.

## Step 7 — Test it

```bash
# First call while asleep → 503 server_starting; retry after 60 s
curl https://loyal.example.com/v1/models \
  -H "Authorization: Bearer YOUR_API_KEY"

# Once up:
curl https://loyal.example.com/v1/chat/completions \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"loyal-6gb-chips-abliterated",
       "messages":[{"role":"user","content":"Say hello in one word."}],
       "max_tokens":1024}'
```

Also open `https://loyal.example.com/` in a browser for the WebUI
(paste your API key in its settings once). Note: opening the page
alone does **not** wake a sleeping kernel — send one authenticated
API request first.

**Client config tip:** if your client (e.g. OpenCode) compacts every
new session instantly, its configured context limit is wrong. Set it
to match the server: `"limit": { "context": 262144, "output": 16384 }`.
Heavy client setups (skills/MCP/tools) can be ~50k tokens before your
first message — at ~290 tok/s that's ~3 min of prompt ingestion.
Trim them for this model if first-token latency matters.

## Step 8 — Monitor page (optional)

The same Worker serves the monitor UI when you route a monitor hostname
(e.g. `loyal-monitor.example.com/*` -> `loyal-kaggle`) and optionally bind
`LOGS` for request history.
It shows the endpoint URL with copy button, kernel status with
**Start or Stop plus Restart** controls (manual Kaggle kernel
start/stop/restart via `POST /<secret-path>/api/kaggle/{start,restart,stop}`),
**remaining GPU quota** (via `GET /api/v1/kernels/quota`),
model/slot state, organized llama.cpp metrics and server props, and recent
API requests with search/status/event filters and CSV/JSON export. The UI
also includes a dark/light theme switch (persisted locally) and a GitHub
link. Kernel stdout isn't available from Kaggle while running, so this is
your live log view; it auto-refreshes every 15 s. Disable the monitor
with `MONITOR_ENABLED=false` or hide the llama.cpp WebUI with
`WEBUI_ENABLED=false` — both are Worker vars, not UI toggles.

---

## Day-to-day operations

- **Stop now / save GPU hours:** use the monitor page's **Stop**
  button, or delete the kernel
  (`kaggle kernels delete YOUR_KAGGLE_USERNAME/loyal-6gb-server`).
  Start and Restart on the monitor page need the `TUNNEL_TOKEN` binding
  on the Worker (`scripts/setup.ts` deploys it); Stop only needs
  `KAGGLE_TOKEN`. The Worker stays armed; the next authenticated request
  restarts it. Disable the Worker route to keep it off.
- **Disable a surface:** set `MONITOR_ENABLED=false` or
  `WEBUI_ENABLED=false` in `.env` and rerun `npm run setup`, or
  edit the Worker var in Cloudflare and redeploy. The monitor UI has
  no runtime settings toggles.
- **Change server config:** edit `src/serving/runtime.ts` (and
  `src/serving/kernel.ts` for launcher wiring), run `npm run build`, and
  redeploy `dist/worker.js`. Applies on the next cold start; a running
  kernel is unaffected.
- **Quota:** 30 GPU h/week, max 2 concurrent GPU sessions, 12 h
  session cap (idle shutdown normally ends sessions far earlier).
  GPU queueing sometimes adds 30+ min to cold starts — nothing
  client-side can fix that; the 503/retry contract exists for it.

## Troubleshooting

Below is the full list of problems hit while building this system,
with causes and fixes — check here first if something breaks.

### Problems faced building this (full list)

### Build phase

1. **Link failure: `cannot find -lCUDA::cuda_driver`** (first build,
   after ~33 min of compiling). Root cause: Kaggle's CUDA stubs
   directories are empty, so CMake's `CUDA::cuda_driver` imported
   target has no library behind it, and `libcuda.so.1` is not in the
   ldconfig cache.
2. **Same root cause, second failure** with a Ninja configure — made
   worse by polling only the endpoint health for ~an hour instead of
   kernel status. Lesson baked into operations since: always poll
   kernel status alongside health.
3. **Stub symlink via ldconfig came up empty** — the library simply
   isn't registered there.
4. **Working fix:** locate the real driver library with
   `find /usr -name 'libcuda.so.1'`, symlink it into a local stubs
   directory as `libcuda.so`, and pass
   `-DCMAKE_LIBRARY_PATH=<stubs> -DCUDA_DRIVER_LIBRARY=<stubs>/libcuda.so`
   to CMake, with Ninja and CUDA architecture 75 (T4/Turing).
5. **CPU kernels can't build the cache.** A CPU build attempt failed
   immediately: no CUDA toolkit (`nvcc` missing), no `libcuda.so.1`.
   The binary must be built on a GPU kernel.
6. **Kaggle session limit:** "Maximum batch GPU session count of 2
   reached" blocked pushes while old server versions were still
   running. Deleting an individual kernel version is not supported;
   deleting the whole kernel kills all its versions (and the endpoint
   with it). This was used deliberately once to free slots for the
   cache build.

### Serving phase

7. **First test "hung" for 5 minutes** with `max_tokens: 200` — the
   reasoning model spent the whole budget thinking. Streaming showed
   tokens flowing immediately; the fix was client-side `max_tokens`
   guidance (1024+), not a server change.
8. **Context silently split:** initial config risked the default
   4-slot behavior dividing 200k context by four; fixed with
   `--parallel 1` and verified via `/v1/models` meta `n_ctx: 262144`.
9. **Old replica answering:** while a new kernel version started, the
   tunnel could still route some requests to the previous (32k-context)
   session. Any config change is only fully live once the old session
   ends.

### Cache / auto-start phase

10. **Dataset extraction surprise:** uploading the tarball as a Kaggle
    dataset extracted its contents into the dataset root instead of
    keeping one file, and symlinks became zero-size placeholder files.
    The serving script therefore finds `llama-server` anywhere under
    `/kaggle/input/**`, copies everything to a writable directory, and
    recreates `.so` and `.so.<major>` symlinks itself.
11. **First cached cold start crashed, exit 127:**
    `libcuda.so.1: cannot open shared object file`. The prebuilt binary
    needs the driver library at runtime, and it isn't on the default
    library path. Fix: `find /usr -name 'libcuda.so.1'` at boot and add
    its directory to `LD_LIBRARY_PATH` alongside the binary directory.
    After this, end-to-end auto-start verified: cold authenticated
    request → 503 → 200 in ~92 s in the test window, chat completion
    answered correctly at 13.7 tok/s decode.
12. **GPU queueing is the unfixable latency.** Kaggle sometimes queues
    GPU sessions for 30+ minutes. The cache removed compile time;
    nothing client-side removes queue time. The 503 + `Retry-After`
    contract exists so clients wait instead of erroring.

### Client integration phase

13. **OpenCode compacted every new session immediately.** Cause was
    client-side: OpenCode's model config declared a ~33k context limit
    while its own skills/tools/MCP/AGENTS.md setup is ~42k tokens —
    127% of the limit before the first message. Fix: set
    `"limit": { "context": 262144, "output": 16384 }` in the OpenCode
    model entry. Even fixed, that ~42k setup overhead costs ~2 minutes
    of prompt ingestion on the first request at ~290 tok/s (prompt
    cache helps later turns).

14. **False "server is starting" 503s while the server was up**
    (2026-12-21). OpenCode kept retrying with the cold-start error even
    though the WebUI was answering. Two Worker bugs: (a) the proxy fetch
    to the origin had a 10-second timeout — a non-streaming generation
    takes minutes, so the fetch aborted and fell into the cold-start
    path; (b) any origin 503 was treated as "server down", but
    llama-server itself returns 503 when its single slot is busy or
    loading. Fix: no proxy timeout (tunnel-down returns 530 quickly on
    its own), and only 530/502 count as down — origin 503 passes
    through to the client as-is.

## Credits

- Model: [Kujirachan/Loyal-6GB-CHiPS-Abliterated-GGUF](https://huggingface.co/Kujirachan/Loyal-6GB-CHiPS-Abliterated-GGUF),
  runtime patch from [LoyalAI/loyal-6gb](https://huggingface.co/LoyalAI/loyal-6gb)
- Engine: [llama.cpp](https://github.com/ggml-org/llama.cpp)
