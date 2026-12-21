// Auto-start proxy for the Kaggle-hosted llama-server.
// Bindings (set by scripts/setup.py from your .env):
//   vars:    ORIGIN_HOST, KAGGLE_USERNAME, PUBLIC_PATH, WEBUI_ENABLED, SERVING_SCRIPT
//   secrets: KAGGLE_TOKEN, API_KEY, TUNNEL_TOKEN
//   KV:      LOGS (request log + monitor/webui settings)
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


// Cloudflare kills proxied requests with HTTP 524 when the origin sends
// nothing for ~100s. A non-streaming generation on this model routinely
// takes longer, so for non-stream chat completions we request a stream
// from llama-server, aggregate it, and drip JSON whitespace keepalives
// to the client (leading whitespace is valid JSON) until the final
// object is ready.
async function aggregateChat(resp) {
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = "", id = null, model = null, created = null, finish = null, usage = null;
  let content = "", reasoning = "";
  const toolCalls = new Map();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      let chunk; try { chunk = JSON.parse(data); } catch { continue; }
      id = chunk.id ?? id; model = chunk.model ?? model; created = chunk.created ?? created;
      if (chunk.usage) usage = chunk.usage;
      const ch = chunk.choices && chunk.choices[0];
      if (!ch) continue;
      if (ch.finish_reason) finish = ch.finish_reason;
      const d = ch.delta || {};
      if (d.content) content += d.content;
      if (d.reasoning_content) reasoning += d.reasoning_content;
      for (const tc of d.tool_calls || []) {
        const cur = toolCalls.get(tc.index) ||
          { id: tc.id || "", type: "function", function: { name: "", arguments: "" } };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.function.name += tc.function.name;
        if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
        toolCalls.set(tc.index, cur);
      }
    }
  }
  const message = { role: "assistant", content: content || null };
  if (reasoning) message.reasoning_content = reasoning;
  if (toolCalls.size) message.tool_calls = [...toolCalls.values()];
  return {
    id: id || "chatcmpl-aggregated", object: "chat.completion",
    created: created || Math.floor(Date.now() / 1000), model,
    choices: [{ index: 0, message, finish_reason: finish || "stop" }],
    usage,
  };
}

function keepaliveJson(promise) {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const timer = setInterval(() => {
        try { controller.enqueue(enc.encode(" ")); } catch {}
      }, 15000);
      try {
        const obj = await promise;
        clearInterval(timer);
        controller.enqueue(enc.encode(JSON.stringify(obj)));
      } catch (e) {
        clearInterval(timer);
        controller.enqueue(enc.encode(JSON.stringify(
          { error: { message: String(e), type: "proxy_error" } })));
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/json" } });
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
      // WebUI can be disabled completely (monitor Settings / WEBUI_ENABLED):
    // only API paths are served then, everything else 404s.
    const isApi = /^\/(v1\/|completion|chat|embeddings|tokenize|health|props|slots|metrics)/.test(path);
    if (!isApi && env.LOGS) {
      try {
        const st = (await env.LOGS.get("settings", "json")) || {};
        const webui = st.webui_enabled ?? (env.WEBUI_ENABLED !== "false");
        if (!webui) return new Response("Not found", { status: 404 });
      } catch {}
    }
    // Non-stream chat: force upstream streaming + aggregate (524 fix).
    let originReq, aggregate = false;
    if (request.method === "POST" && path === "/v1/chat/completions") {
      try {
        const body = await request.clone().json();
        if (!body.stream) {
          aggregate = true;
          body.stream = true;
          body.stream_options = { ...(body.stream_options || {}), include_usage: true };
          originReq = new Request("https://" + env.ORIGIN_HOST + path + url.search, {
            method: "POST", headers: request.headers, body: JSON.stringify(body) });
        }
      } catch {}
    }
    if (aggregate) {
      // Return the keepalive stream IMMEDIATELY: waiting for origin
      // response headers (queued behind a busy slot / long prompt
      // processing) is what triggered Cloudflare 524s. Quick health
      // check first so cold starts still get the proper 503 contract.
      let warm = false;
      try {
        const h = await fetch("https://" + env.ORIGIN_HOST + "/health",
          { signal: AbortSignal.timeout(5000) });
        warm = h.status !== 530 && h.status !== 502;
      } catch {}
      if (warm) {
        logReq(env, ctx, { t: new Date().toISOString(), method: request.method,
          path, status: 200, ms: Date.now() - t0, authed, event: "aggregated" });
        return keepaliveJson((async () => {
          // Single slot: if a generation is running, llama-server holds
          // our request without sending bytes and Cloudflare 524s the
          // origin fetch after ~100s. Wait for the slot to free up
          // first (client is kept alive by whitespace keepalives).
          for (let i = 0; i < 150; i++) {
            try {
              const sr = await fetch("https://" + env.ORIGIN_HOST + "/slots",
                { headers: { Authorization: `Bearer ${env.API_KEY}` },
                  signal: AbortSignal.timeout(10000) });
              const slots = await sr.json().catch(() => []);
              if (!slots.some(x => x.is_processing)) break;
            } catch { break; }
            await new Promise(r => setTimeout(r, 10000));
          }
          const r = await fetch(originReq);
          if (!r.ok) {
            const t = await r.text().catch(() => "");
            return { error: { message: t.slice(0, 500) || ("origin HTTP " + r.status),
              type: "origin_error", status: r.status } };
          }
          return aggregateChat(r);
        })());
      }
      // cold: fall through to normal proxy/wake logic below
      aggregate = false;
      originReq = new Request("https://" + env.ORIGIN_HOST + path + url.search, request);
    }
    if (!originReq) originReq = new Request("https://" + env.ORIGIN_HOST + path + url.search, request);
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
