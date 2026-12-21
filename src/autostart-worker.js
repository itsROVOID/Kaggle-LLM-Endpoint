// Auto-start proxy for the Kaggle-hosted llama-server.
// Bindings (set by scripts/setup.py from your .env):
//   vars:    ORIGIN_HOST, KAGGLE_USERNAME, PUBLIC_PATH, SERVING_SCRIPT
//   secrets: KAGGLE_TOKEN, API_KEY, TUNNEL_TOKEN
//   KV:      LOGS (optional request log)
const KAGGLE = "https://www.kaggle.com/api/v1";
let lastTrigger = 0;

async function kernelStatus(env) {
  const r = await fetch(
    `${KAGGLE}/kernels/status?userName=${env.KAGGLE_USERNAME}&kernelSlug=loyal-6gb-server`,
    { headers: { Authorization: `Bearer ${env.KAGGLE_TOKEN}` } });
  if (!r.ok) return "unknown";
  const d = await r.json().catch(() => ({}));
  return d.status || "unknown";
}

async function startKernel(env) {
  const script = env.SERVING_SCRIPT
    .replaceAll("__API_KEY__", env.API_KEY)
    .replaceAll("__TUNNEL_TOKEN__", env.TUNNEL_TOKEN)
    .replaceAll("__IDLE_SECONDS__", "1800");
  const r = await fetch(`${KAGGLE}/kernels/push`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.KAGGLE_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      slug: `${env.KAGGLE_USERNAME}/loyal-6gb-server`,
      newTitle: "loyal-6gb-server",
      text: script,
      language: "python",
      kernelType: "script",
      isPrivate: true,
      enableGpu: true,
      enableInternet: true,
      machineShape: "NvidiaTeslaT4",
      datasetDataSources: [`${env.KAGGLE_USERNAME}/loyal-cache`],
    }),
  });
  return r.status;
}

function logReq(env, ctx, entry) {
  if (!env.LOGS) return;
  const key = "req:" + String(Date.now()).padStart(14, "0") + ":" + Math.random().toString(36).slice(2, 8);
  ctx.waitUntil(env.LOGS.put(key, JSON.stringify(entry), { expirationTtl: 604800 }).catch(() => {}));
}

export default {
  async fetch(request, env, ctx) {
    const t0 = Date.now();
    const url = new URL(request.url);
    // Optional secret random path: when PUBLIC_PATH is set, the endpoint
    // (API + WebUI) only exists under /<PUBLIC_PATH>/...
    const prefix = env.PUBLIC_PATH ? "/" + env.PUBLIC_PATH.replace(/^\/+|\/+$/g, "") : "";
    if (prefix && url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) {
      return new Response("Not found", { status: 404 });
    }
    const path = prefix ? url.pathname.slice(prefix.length) || "/" : url.pathname;
    const auth = request.headers.get("Authorization") || "";
    const authed = auth === `Bearer ${env.API_KEY}`;

    // Try the origin first (warm path).
    try {
      const originReq = new Request("https://" + env.ORIGIN_HOST + path + url.search, request);
      const resp = await fetch(originReq); // no timeout: non-streaming generations take minutes; tunnel-down returns 530 quickly
      if (resp.status !== 530 && resp.status !== 502) { // 503 from llama-server = busy/loading, pass through
        if (/^\/(v1\/|completion|chat|embeddings|tokenize)/.test(path)) {
          logReq(env, ctx, { t: new Date().toISOString(), method: request.method,
            path, status: resp.status, ms: Date.now() - t0, authed });
        }
        return resp;
      }
      // Tunnel down (530) or origin unreachable: fall through to wake logic.
      if (!authed) return resp;
    } catch (e) {
      if (!authed) {
        return new Response(JSON.stringify({ error: "unauthorized" }),
          { status: 401, headers: { "Content-Type": "application/json" } });
      }
    }

    // Cold path: make sure a kernel is starting, then tell client to retry.
    const now = Date.now();
    let status = "unknown";
    if (now - lastTrigger > 120000) {
      status = await kernelStatus(env);
      if (!/RUNNING|QUEUED/i.test(status)) {
        lastTrigger = now;
        ctx.waitUntil(startKernel(env));
        status = "starting";
      }
    } else {
      status = "starting";
    }
    logReq(env, ctx, { t: new Date().toISOString(), method: request.method,
      path, status: 503, ms: Date.now() - t0, authed, event: "cold_start", kernel_status: status });
    return new Response(JSON.stringify({
      error: {
        message: "Model server is starting on Kaggle. Retry in 60 seconds.",
        type: "server_starting",
        kernel_status: status,
      },
    }), {
      status: 503,
      headers: { "Content-Type": "application/json", "Retry-After": "60" },
    });
  },
};
