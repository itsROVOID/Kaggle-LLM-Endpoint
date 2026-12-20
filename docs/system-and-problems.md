# Loyal 6GB on Kaggle — System Documentation

Built 2026-12-19/20, monitor extended 2026-12-21. This document describes
how the system works, the patches involved, and every significant problem
hit along the way and how it was solved. Secret values (API keys, tokens)
are intentionally omitted.

## What it is

An OpenAI-compatible endpoint serving the model
`Kujirachan/Loyal-6GB-CHiPS-Abliterated-GGUF` on Kaggle's free dual-T4
notebooks, with:

- **Endpoint:** `https://loyal.example.com/v1`
- **Model id:** `loyal-6gb-chips-abliterated`
- **WebUI:** `https://loyal.example.com/` (llama-server's built-in UI,
  served whenever the kernel is running; paste the API key in UI settings)
- **Monitor:** `https://loyal-monitor.example.com/`
- **Auto-start:** an authenticated request while the server is asleep
  starts the Kaggle kernel and returns `503 + Retry-After: 60` until ready
- **Auto-stop:** kernel exits after 30 minutes with no activity
- **Context:** 262,144 tokens (256k, the model's trained maximum; raised from 204,800 on 2026-12-21, effective from the next cold start after that date), single slot
- **Performance (measured):** ~290 tok/s prompt processing on a ~4k-token
  prompt, ~12–13.7 tok/s generation
- **Cold start:** ~2–5 minutes when Kaggle has a free T4 (model download
  dominates); GPU queueing can add 30+ minutes and cannot be controlled

## Architecture

```
client
  │  https://loyal.example.com/v1  (Bearer API key)
  ▼
Cloudflare Worker "loyal-autostart"   (route: loyal.example.com/*)
  │  warm: proxy ──────────────────────────────┐
  │  cold + valid key: push kernel via         │
  │    Kaggle API, return 503 Retry-After      │
  ▼                                            ▼
Kaggle API                          loyal-origin.example.com
  │  kernels/push                              │ Cloudflare Tunnel
  ▼                                            ▼
Kaggle kernel (private, dual T4)    cloudflared ──► llama-server :8080
  YOUR_KAGGLE_USERNAME/loyal-6gb-server
  ├─ attached dataset YOUR_KAGGLE_USERNAME/loyal-cache (prebuilt binaries)
  ├─ downloads GGUF model from Hugging Face at boot
  ├─ runs llama-server + cloudflared
  └─ idle watcher: polls /slots, exits after 1800 s idle
```

Monitor path (separate Worker, read-only):

```
browser ─► loyal-monitor.example.com ─► Worker "loyal-monitor"
             ├─ GET kaggle.com/api/v1/kernels/quota        (GPU hours)
             ├─ GET kaggle.com/api/v1/kernels/status       (kernel state)
             ├─ GET loyal-origin…/health, /v1/models, /slots, /props, /metrics
             └─ KV namespace "loyal-logs" (recent API request log)
```

The auto-start Worker writes one KV entry per API request
(time, method, path, status, latency, cold-start events; 7-day TTL).
UI asset loads are not logged.

## The model and the patch

- Model: 26.9B parameters, ternary TQ1_0 quantization at 1.69 bpw,
  vocab 248,320, embedding 5120, 64 hybrid linear-attention layers,
  trained context 262,144. Base model is Qwen3.8-27B per the LoyalAI card.
- File used: `loyal-6gb-CHiPS-Abliterated-Q8_0-edits.gguf` (6.37 GB,
  the "precision" file — slightly better than the 6.16 GB same-size file).
- **Stock llama.cpp cannot run it.** The custom ternary format needs
  LoyalAI's runtime changes:
  - llama.cpp base commit `1f1e6cb26a478c772d8d1c1d456f62ecd1a3be6c`
  - patch file `llama-cpp-explicit-post.patch` from `LoyalAI/loyal-6gb`
  - resulting server reports build `b12886-1f1e6cb26`
- Recommended sampling from the model card, baked into server defaults:
  `--temp 1.0 --top-p 0.95 --top-k 20 --min-p 0 --presence-penalty 1.5`,
  plus `-ngl 99 -fa on --jinja`.
- It is a **reasoning model**: thinking is on by default, so clients need
  generous `max_tokens` (1024+) or the budget is spent reasoning and the
  visible answer comes back empty/truncated.

## Serving configuration (and why)

```
llama-server \
  -m model.gguf -ngl 99 -fa on --jinja \
  --host 127.0.0.1 --port 8080 \
  -c 262144 --parallel 1 \
  --cache-type-k q8_0 --cache-type-v q8_0 \
  --batch-size 4096 --ubatch-size 1024 \
  --split-mode layer --tensor-split 1,1 \
  --threads 4 --ctx-checkpoints 0 \
  --api-key <key> --alias loyal-6gb-chips-abliterated \
  --slots --metrics \
  --temp 1.0 --top-p 0.95 --top-k 20 --min-p 0 --presence-penalty 1.5
```

Key decisions:

- `--parallel 1` is critical. llama-server defaults to 4 slots and
  **splits the context across them** — 200k configured would silently
  become 50k per request.
- q8_0 KV cache halves KV memory, which is what makes the large
  context fit across two 16 GB T4s alongside the 6.4 GB model.
  Originally configured at 204,800 and verified live; raised to the
  trained maximum 262,144 on 2026-12-21 (template + Worker updated,
  applies on next cold start; fit at 256k not yet verified live at
  documentation time).
- `--split-mode layer` (not tensor/row split): the two T4s have no
  NVLink, tensor parallelism over PCIe would be slower.
- Large batch/ubatch (4096/1024) is for prompt-processing speed;
  generation is bound by the ternary dequant kernels on T4 and stays
  ~12–14 tok/s regardless.
- Speculative decoding was considered and rejected: no draft model
  exists for this architecture/quantization.
- `--metrics` was added 2026-12-21 for the monitor; it takes effect
  from the first cold start after that date (a running server started
  without it returns 501 on `/metrics`).

## The cache system (fast cold start)

Compiling patched llama.cpp on Kaggle takes ~35–40 minutes. Doing that
on every cold start would make auto-start useless, so:

1. A one-off GPU kernel (`YOUR_KAGGLE_USERNAME/loyal-build-cache`) compiled
   `llama-server` + shared libraries and packaged them as a tarball
   (63.8 MB, dominated by `libggml-cuda.so` at ~89 MB uncompressed).
2. The tarball was uploaded as a **private Kaggle dataset**
   (`YOUR_KAGGLE_USERNAME/loyal-cache`).
3. The serving kernel attaches that dataset; at boot it copies the
   binaries to `/kaggle/working/bin`, chmods the executable, and
   recreates the `.so` / `.so.<major>` symlinks (see problems below).
4. Remaining cold-start cost is the 6.37 GB model download from
   Hugging Face (~1–3 min) plus kernel queue/boot time.

## Auto-start Worker logic

- Proxies every request to `https://loyal-origin.example.com`
  (the tunnel hostname), preserving method/headers/body.
- If the origin answers 530/502/503 (tunnel down / server not up):
  - **Unauthenticated request:** pass the error through. Random
    visitors cannot start the kernel or burn GPU hours.
  - **Valid `Authorization: Bearer <API_KEY>`:** check kernel status
    via the Kaggle API; if not RUNNING/QUEUED, push the serving kernel
    (`POST /api/v1/kernels/push`, private, GPU T4, internet on,
    cache dataset attached). Respond `503`, JSON error type
    `server_starting`, `Retry-After: 60`, current `kernel_status`.
  - Trigger attempts are throttled to once per 120 s per Worker isolate
    so a burst of requests doesn't spam kernel pushes.
- The Worker holds the serving script as a plain-text binding with
  `__API_KEY__` / `__TUNNEL_TOKEN__` / `__IDLE_SECONDS__` placeholders,
  substituted at push time. Secrets live as Worker secret bindings:
  `KAGGLE_TOKEN`, `API_KEY`, `TUNNEL_TOKEN`. The Kaggle token never
  enters the kernel.
- Consequence: changing the serving script requires redeploying the
  Worker, and a **running** kernel keeps the old script until its next
  cold start.

## Idle shutdown

The serving script polls its own `/slots` endpoint every 30 s with the
API key. Activity = any slot `is_processing`, or a change in prompt
token counts. After 1800 s with no activity it exits 0, ending the
Kaggle session and stopping GPU-hour consumption. If llama-server or
cloudflared dies, it exits nonzero so the failure is visible in kernel
status/logs.

Note: idle detection must **not** use log-file size — the slot polling
itself can generate log lines and the server would never look idle.

## Monitor

`loyal-monitor.example.com` (Cloudflare Worker, page + `/api/status`,
auto-refresh 30 s) shows:

- Endpoint up/down + origin latency
- Kernel status (serving + build-cache kernels)
- GPU quota: remaining/used/total hours, bar, refresh time
  (from `GET /api/v1/kernels/quota`)
- Model: context, params, quantization; slot state (processing/idle,
  task id, prompt/cache/decoded tokens)
- llama.cpp metrics (once a `--metrics` server is running): tokens
  predicted/prompt totals, requests processing/deferred, KV usage
- Server props (build, slots, model path)
- Recent API requests from the KV log (last 50, 7-day retention)

Kernel stdout logs are **not** available from Kaggle while a kernel is
running, so requests + metrics + slot state are the live log view.
A Vercel version of the monitor was also prepared (project created,
env vars set) but deployment was blocked 2026-12-21 by Vercel's free
100 API-deployments/day limit; the Cloudflare Worker version is the
live one.

## Problems faced, in order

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
   `--parallel 1` and verified via `/v1/models` meta `n_ctx: 204800`.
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
    `"limit": { "context": 204800, "output": 16384 }` in the OpenCode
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

## Quota and limits

- Kaggle GPU quota: **30 h/week** on the account, refreshing weekly
  (observed refresh 2026-12-26 00:00 UTC for the current window).
  At documentation time: ~21.9 h remaining.
- Max **2 concurrent batch GPU sessions**; a serving session also has
  Kaggle's session time cap (12 h) — idle shutdown normally ends it
  far earlier.
- The endpoint is only as available as the quota and queue allow;
  it is a personal-scale system, not a production SLA service.

## File map (local project `(local project folder)`)

| File | Purpose |
|---|---|
| `serving_template.py` | Kernel script template (placeholders for key/token/idle) |
| `worker.js` | Auto-start Worker source |
| `deploy_worker.py` | Redeploys auto-start Worker (Kaggle token via stdin) |
| `monitor_worker.js` | Monitor Worker source (page + status API) |
| `deploy_monitor_worker.py` | Redeploys monitor Worker |
| `monitor/` | Vercel variant of the monitor (prepared, not deployed) |
| `deploy_monitor.py` | Vercel deploy script |
| `buildkernel/` | One-off cache-build kernel |
| `cache-out/llama-server-cache.tar.gz` | Downloaded prebuilt binary tarball (63.8 MB) |
| `dataset/` | Cache dataset upload folder/metadata |
| `api_key.txt (local, mode 600)` | Endpoint API key (mode 600) |
| `tunnel.json` | Tunnel creation output incl. token (mode 600) |
| `README.md` | Short operating notes |

## Operations cheat sheet

- **Endpoint down?** Send an authenticated `GET /v1/models`. A 503
  `server_starting` is normal cold behavior — retry after 60 s.
  Check kernel status to distinguish QUEUED vs RUNNING vs ERROR.
- **Stop it now (save GPU hours):** delete the kernel
  (`kaggle kernels delete YOUR_KAGGLE_USERNAME/loyal-6gb-server`).
  The Worker stays armed; the next authenticated request restarts it.
  To keep it off, disable the Worker route.
- **Change serving config:** edit `serving_template.py`, redeploy the
  Worker; takes effect on next cold start.
- **Change the binary/runtime:** rebuild on a GPU kernel, download the
  tarball, update the `loyal-cache` dataset, test a cold start.
  CPU kernels cannot build it.
- **Rotate secrets:** API key and tunnel token are Worker secrets +
  template placeholders; Kaggle token is a Worker secret only.
  Anything that passed through chat should be regenerated.
