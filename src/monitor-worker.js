const HTML = "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>Loyal Kaggle Monitor</title>\n<style>\n  :root{\n    color-scheme: light dark;\n    --bg:#fafafa; --surface:#ffffff; --surface-2:#f4f4f5;\n    --text:#09090b; --muted:#71717a; --border:#e4e4e7;\n    --shadow:0 1px 2px rgba(0,0,0,.04),0 8px 24px -12px rgba(0,0,0,.08);\n    --chip:#f4f4f5; --bar:#09090b; --track:#e4e4e7;\n  }\n  @media (prefers-color-scheme: dark){\n    :root{\n      --bg:#09090b; --surface:#101012; --surface-2:#18181b;\n      --text:#fafafa; --muted:#a1a1aa; --border:#27272a;\n      --shadow:0 1px 2px rgba(0,0,0,.4),0 8px 24px -12px rgba(0,0,0,.6);\n      --chip:#1c1c1f; --bar:#fafafa; --track:#27272a;\n    }\n  }\n  *{box-sizing:border-box}\n  body{\n    font-family:Inter,-apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,sans-serif;\n    background:var(--bg); color:var(--text); margin:0; padding:40px 24px 56px;\n    -webkit-font-smoothing:antialiased; letter-spacing:-.01em;\n  }\n  .wrap{max-width:1180px;margin:0 auto}\n  header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:24px;flex-wrap:wrap}\n  h1{font-size:28px;font-weight:650;letter-spacing:-.03em;margin:0 0 6px}\n  .sub{color:var(--muted);font-size:13.5px;line-height:1.55}\n  .chip{display:inline-flex;align-items:center;gap:7px;background:var(--chip);\n    border:1px solid var(--border);border-radius:999px;padding:5px 12px;\n    font-size:12.5px;font-weight:500;color:var(--muted);white-space:nowrap}\n  .chip .pulse{width:7px;height:7px;border-radius:50%;background:#22c55e}\n  /* layout: stats left, logs right */\n  .layout{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:16px;align-items:start}\n  .stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}\n  .card{background:var(--surface);border:1px solid var(--border);border-radius:20px;\n    padding:20px;box-shadow:var(--shadow);min-width:0}\n  .label{color:var(--muted);font-size:12px;font-weight:600;text-transform:uppercase;\n    letter-spacing:.07em;display:flex;align-items:center;gap:7px}\n  .label svg{width:15px;height:15px;flex:none}\n  .big{font-size:32px;font-weight:650;letter-spacing:-.03em;margin:8px 0 4px;\n    display:flex;align-items:center;gap:10px;overflow-wrap:anywhere}\n  .detail{color:var(--muted);font-size:13.5px;line-height:1.6;overflow-wrap:anywhere}\n  .detail b{color:var(--text);font-weight:600}\n  .dot{width:11px;height:11px;border-radius:50%;flex:none}\n  .up{background:#22c55e;box-shadow:0 0 0 4px rgba(34,197,94,.15)}\n  .down{background:#ef4444;box-shadow:0 0 0 4px rgba(239,68,68,.15)}\n  .bar{height:8px;background:var(--track);border-radius:999px;overflow:hidden;margin-top:14px}\n  .bar>div{height:100%;background:var(--bar);border-radius:999px;transition:width .6s ease}\n  code{background:var(--surface-2);border:1px solid var(--border);padding:1px 7px;\n    border-radius:7px;font-size:12.5px;overflow-wrap:anywhere}\n  .keyrow{display:flex;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap}\n  .key{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;\n    background:var(--surface-2);border:1px solid var(--border);border-radius:10px;\n    padding:7px 11px;overflow-wrap:anywhere;flex:1;min-width:0}\n  button{font:inherit;font-size:12.5px;font-weight:550;cursor:pointer;\n    background:var(--text);color:var(--bg);border:1px solid var(--text);\n    border-radius:999px;padding:7px 14px;display:inline-flex;align-items:center;gap:6px}\n  button svg{width:14px;height:14px}\n  button.ghost{background:transparent;color:var(--text);border-color:var(--border)}\n  .logs{position:sticky;top:24px}\n  .logbox{margin-top:12px;max-height:520px;overflow-y:auto;\n    font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;\n    line-height:1.75;color:var(--muted);white-space:pre-wrap;overflow-wrap:anywhere;\n    scrollbar-width:thin}\n  footer{margin-top:24px;color:var(--muted);font-size:13px;line-height:1.6}\n  @media (max-width: 980px){\n    .layout{grid-template-columns:minmax(0,1fr)}\n    .logs{position:static}\n    .logbox{max-height:320px}\n  }\n  @media (max-width: 620px){\n    body{padding:24px 16px 40px}\n    .stats{grid-template-columns:minmax(0,1fr)}\n    h1{font-size:23px}\n    .big{font-size:27px}\n  }\n</style>\n</head>\n<body>\n<div class=\"wrap\">\n  <header>\n    <div>\n      <h1>Loyal 6GB \u2014 Kaggle Monitor</h1>\n      <div class=\"sub\">Endpoint <code id=\"endpoint-url\">your endpoint</code></div>\n    </div>\n    <span class=\"chip\"><span class=\"pulse\"></span><span id=\"checked\">loading\u2026</span></span>\n  </header>\n\n  <div class=\"layout\">\n    <div>\n      <div class=\"stats\">\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M22 12h-4l-3 9L9 3l-3 9H2\"/></svg>Endpoint</div>\n          <div class=\"big\"><span class=\"dot\" id=\"ep-dot\"></span><span id=\"ep-state\">\u2026</span></div>\n          <div class=\"detail\" id=\"ep-detail\"></div>\n        </div>\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"4\" y=\"4\" width=\"16\" height=\"16\" rx=\"2\"/><rect x=\"9\" y=\"9\" width=\"6\" height=\"6\"/><path d=\"M9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2\"/></svg>GPU session (kernel)</div>\n          <div class=\"big\" id=\"kernel-state\">\u2026</div>\n          <div class=\"detail\" id=\"kernel-detail\"></div>\n        </div>\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"2\" y=\"7\" width=\"16\" height=\"10\" rx=\"2\"/><path d=\"M22 11v2M6 11v2M10 11v2M14 11v2\"/></svg>GPU quota remaining</div>\n          <div class=\"big\" id=\"quota-big\">\u2026</div>\n          <div class=\"detail\" id=\"quota-detail\"></div>\n          <div class=\"bar\"><div id=\"quota-bar\" style=\"width:0%\"></div></div>\n        </div>\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 2a7 7 0 0 1 7 7c0 2.4-1.2 4.2-2.6 5.6-.9.9-1.4 2.1-1.4 3.4H9c0-1.3-.5-2.5-1.4-3.4C6.2 13.2 5 11.4 5 9a7 7 0 0 1 7-7z\"/><path d=\"M9 22h6\"/></svg>Model / slot</div>\n          <div class=\"big\" id=\"model-big\">\u2026</div>\n          <div class=\"detail\" id=\"model-detail\"></div>\n        </div>\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3 3v18h18\"/><path d=\"M7 15l4-6 4 3 5-8\"/></svg>Server metrics (llama.cpp)</div>\n          <div class=\"detail\" id=\"metrics-detail\" style=\"margin-top:10px\">\u2026</div>\n        </div>\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.9 2.9l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.9-2.9l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.9-2.9l.1.1a1.7 1.7 0 0 0 1.9.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.9 2.9l-.1.1a1.7 1.7 0 0 0-.3 1.9v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.7 1.7 0 0 0-1.4 1z\"/></svg>Server props</div>\n          <div class=\"detail\" id=\"props-detail\" style=\"margin-top:10px\">\u2026</div>\n        </div>\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L19 3m-4 1 3 3\"/></svg>API key</div>\n          <div class=\"keyrow\">\n            <span class=\"key\" id=\"api-key\">\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022</span>\n            <button class=\"ghost\" id=\"key-toggle\" type=\"button\">\n              <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/></svg>\n              <span>Show</span>\n            </button>\n            <button class=\"ghost\" id=\"key-copy\" type=\"button\">\n              <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"9\" y=\"9\" width=\"13\" height=\"13\" rx=\"2\"/><path d=\"M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1\"/></svg>\n              <span>Copy</span>\n            </button>\n          </div>\n          <div class=\"detail\" style=\"margin-top:8px\">Hidden by default. Only served on this monitor's secret path.</div>\n        </div>\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 2l9 5-9 5-9-5 9-5z\"/><path d=\"M3 12l9 5 9-5\"/><path d=\"M3 17l9 5 9-5\"/></svg>Model ID</div>\n          <div class=\"keyrow\"><span class=\"key\" id=\"model-id\">\u2026</span>\n            <button class=\"ghost\" id=\"model-copy\" type=\"button\">\n              <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"9\" y=\"9\" width=\"13\" height=\"13\" rx=\"2\"/><path d=\"M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1\"/></svg>\n              <span>Copy</span>\n            </button>\n          </div>\n          <div class=\"detail\" style=\"margin-top:8px\" id=\"model-id-detail\"></div>\n        </div>\n      </div>\n      <footer>Auto-start on authenticated request \u00b7 idle shutdown after 30 min \u00b7 Kaggle session cap 12h. Cold start returns 503 + Retry-After while the kernel boots.</footer>\n    </div>\n\n    <div class=\"card logs\">\n      <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z\"/><path d=\"M14 2v6h6M16 13H8M16 17H8M10 9H8\"/></svg>Recent API requests \u00b7 7 days</div>\n      <div class=\"logbox\" id=\"requests-detail\">\u2026</div>\n    </div>\n  </div>\n</div>\n<script>\nlet apiKey = null, keyShown = false;\nconst $ = id => document.getElementById(id);\nfunction renderKey() {\n  $('api-key').textContent = !apiKey ? 'not available on this path'\n    : keyShown ? apiKey : '\u2022'.repeat(Math.min(apiKey.length, 28));\n  $('key-toggle').querySelector('span').textContent = keyShown ? 'Hide' : 'Show';\n}\n$('key-toggle').onclick = () => { keyShown = !keyShown; renderKey(); };\n$('key-copy').onclick = async e => {\n  if (apiKey) await navigator.clipboard.writeText(apiKey);\n  e.currentTarget.querySelector('span').textContent = 'Copied';\n  setTimeout(() => e.currentTarget.querySelector('span').textContent = 'Copy', 1500);\n};\n$('model-copy').onclick = async e => {\n  await navigator.clipboard.writeText($('model-id').textContent);\n  e.currentTarget.querySelector('span').textContent = 'Copied';\n  setTimeout(() => e.currentTarget.querySelector('span').textContent = 'Copy', 1500);\n};\nasync function refresh() {\n  try {\n    const base = location.pathname.replace(/\\/?$/, '');\n    const r = await fetch(base + '/api/status', { cache: 'no-store' });\n    const d = await r.json();\n    $('checked').textContent = 'checked ' + new Date(d.checked_at).toLocaleTimeString();\n    if (d.endpoint?.url) $('endpoint-url').textContent = d.endpoint.url;\n    apiKey = d.api_key || null; renderKey();\n    const up = d.endpoint.up;\n    $('ep-dot').className = 'dot ' + (up ? 'up' : 'down');\n    $('ep-state').textContent = up ? 'UP' : 'DOWN';\n    $('ep-detail').textContent =\n      `origin health HTTP ${d.endpoint.origin_health_status} \u00b7 ${d.endpoint.origin_latency_ms} ms`;\n    $('kernel-state').textContent = (d.kernel.status || 'unknown').toUpperCase();\n    $('kernel-detail').textContent =\n      d.kernel.slug + (d.kernel.failure_message ? ' \u00b7 ' + d.kernel.failure_message : '') +\n      (d.build_kernel ? ` \u00b7 build cache: ${d.build_kernel.status}` : '');\n    if (d.gpu_quota) {\n      const q = d.gpu_quota;\n      $('quota-big').textContent = q.remaining_hours.toFixed(2) + ' h';\n      $('quota-detail').textContent =\n        `used ${q.used_hours.toFixed(2)} / ${q.total_hours.toFixed(0)} h this week \u00b7 refresh ${new Date(q.refresh_time).toLocaleString()}`;\n      const pct = q.total_seconds ? q.remaining_seconds / q.total_seconds * 100\n        : q.remaining_hours / q.total_hours * 100;\n      $('quota-bar').style.width = Math.max(0, Math.min(100, pct)) + '%';\n    }\n    if (d.model) {\n      $('model-big').textContent = (d.model.meta.n_ctx / 1024).toFixed(0) + 'k ctx';\n      $('model-id').textContent = d.model.id;\n      $('model-id-detail').textContent =\n        `${(d.model.meta.n_params/1e9).toFixed(1)}B params \u00b7 ${d.model.meta.ftype}`;\n      const s = d.slots && d.slots[0];\n      $('model-detail').textContent =\n        `${d.model.id} \u00b7 ${(d.model.meta.n_params/1e9).toFixed(1)}B params \u00b7 ${d.model.meta.ftype}` +\n        (s ? ` \u00b7 slot ${s.is_processing ? 'PROCESSING task '+s.id_task : 'idle'} \u00b7 prompt ${s.n_prompt_tokens} tok (cache ${s.n_prompt_tokens_cache}) \u00b7 decoded ${s.n_decoded ?? '\u2014'}` : '');\n    } else {\n      $('model-big').textContent = '\u2014';\n      $('model-detail').textContent = 'server not reachable';\n      if (d.model_id) $('model-id').textContent = d.model_id;\n    }\n    const md = $('metrics-detail');\n    if (d.metrics && !d.metrics.unavailable) {\n      md.innerHTML = Object.entries(d.metrics).map(([k,v]) => `${k}: <b>${v}</b>`).join('<br>');\n    } else {\n      md.textContent = d.metrics ? d.metrics.unavailable : 'server not reachable';\n    }\n    $('props-detail').textContent = d.props\n      ? `slots ${d.props.total_slots} \u00b7 build ${d.props.build_info || '\u2014'} \u00b7 model ${d.props.model_path || '\u2014'}`\n      : 'server not reachable';\n    const rd = $('requests-detail');\n    rd.textContent = (d.recent_requests && d.recent_requests.length)\n      ? d.recent_requests.map(r =>\n          `${new Date(r.t).toLocaleTimeString()}  ${r.method} ${r.path}  ${r.status}  ${r.ms}ms${r.event ? '  ['+r.event+']' : ''}`).join('\\n')\n      : 'no API requests logged yet (UI asset loads are not logged)';\n  } catch (e) {\n    $('checked').textContent = 'status fetch failed: ' + e;\n  }\n}\nrefresh();\nsetInterval(refresh, 30000);\n</script>\n</body>\n</html>\n";
const KAGGLE = "https://www.kaggle.com/api/v1";
// Bindings: ORIGIN_HOST, PUBLIC_URL, KAGGLE_USERNAME, MONITOR_PATH (vars);
// KAGGLE_TOKEN, API_KEY (secrets); LOGS (KV). Set by scripts/setup.py.

async function jget(url, headers = {}, timeout = 12000) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
    const text = await r.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: r.status, body, ms: Date.now() - t0 };
  } catch (e) {
    return { status: 0, body: null, ms: Date.now() - t0, error: String(e) };
  }
}

async function statusJson(env) {
  const kh = { Authorization: `Bearer ${env.KAGGLE_TOKEN}` };
  const [quota, kernel, buildKernel, health] = await Promise.all([
    jget(`${KAGGLE}/kernels/quota`, kh),
    jget(`${KAGGLE}/kernels/status?userName=${env.KAGGLE_USERNAME}&kernelSlug=loyal-6gb-server`, kh),
    jget(`${KAGGLE}/kernels/status?userName=${env.KAGGLE_USERNAME}&kernelSlug=loyal-build-cache`, kh),
    jget(`https://${env.ORIGIN_HOST}/health`),
  ]);

  let models = null, slots = null, metrics = null, props = null;
  if (health.status === 200) {
    const ah = { Authorization: `Bearer ${env.API_KEY}` };
    const [m, s, met, pr] = await Promise.all([
      jget(`https://${env.ORIGIN_HOST}/v1/models`, ah),
      jget(`https://${env.ORIGIN_HOST}/slots`, ah),
      jget(`https://${env.ORIGIN_HOST}/metrics`, ah),
      jget(`https://${env.ORIGIN_HOST}/props`, ah),
    ]);
    if (met.status === 200 && typeof met.body === "string") {
      metrics = {};
      for (const line of met.body.split("\n")) {
        const mm = line.match(/^llamacpp:([a-z_]+)\s+([0-9.eE+-]+)/);
        if (mm) metrics[mm[1]] = parseFloat(mm[2]);
      }
    } else if (met.status === 501) {
      metrics = { unavailable: "server started without --metrics; enabled from next cold start" };
    }
    if (pr.status === 200 && pr.body) {
      props = {
        total_slots: pr.body.total_slots,
        model_path: pr.body.model_path,
        chat_template: (pr.body.chat_template || "").slice(0, 120),
        build_info: pr.body.build_info,
      };
    }
    if (m.status === 200 && m.body?.data?.[0]) {
      const d = m.body.data[0];
      models = { id: d.id, meta: d.meta };
    }
    if (s.status === 200 && Array.isArray(s.body)) {
      slots = s.body.map(x => ({
        is_processing: !!x.is_processing,
        id_task: x.id_task ?? null,
        n_ctx: x.n_ctx ?? null,
        n_prompt_tokens: x.n_prompt_tokens ?? null,
        n_prompt_tokens_processed: x.n_prompt_tokens_processed ?? null,
        n_prompt_tokens_cache: x.n_prompt_tokens_cache ?? null,
        n_decoded: x.next_token?.[0]?.n_decoded ?? null,
      }));
    }
  }

  const g = quota.body?.gpuQuota;
  const used = g ? (g.timeUsed?.seconds || 0) : null;
  const total = g ? (g.totalTimeAllowed?.seconds || 0) : null;

  const out = {
    checked_at: new Date().toISOString(),
    endpoint: {
      url: env.PUBLIC_URL || "",
      origin_health_status: health.status,
      origin_latency_ms: health.ms,
      up: health.status === 200,
    },
    kernel: {
      slug: `${env.KAGGLE_USERNAME}/loyal-6gb-server`,
      status: kernel.body?.status || "unknown",
      failure_message: kernel.body?.failureMessage || "",
    },
    build_kernel: {
      slug: `${env.KAGGLE_USERNAME}/loyal-build-cache`,
      status: buildKernel.body?.status || "unknown",
    },
    gpu_quota: g ? {
      used_seconds: used,
      total_seconds: total,
      remaining_seconds: total - used,
      used_hours: +(used / 3600).toFixed(2),
      total_hours: +(total / 3600).toFixed(2),
      remaining_hours: +((total - used) / 3600).toFixed(2),
      refresh_time: quota.body.quotaRefreshTime,
    } : null,
    model: models,
    slots,
    metrics,
    props,
    recent_requests: null,
    api_key: env.MONITOR_PATH ? env.API_KEY : null,
    model_id: "loyal-6gb-chips-abliterated",
    idle_shutdown_minutes: 30,
    session_cap_hours: 12,
  };
  if (env.LOGS) {
    try {
      const list = await env.LOGS.list({ prefix: "req:", limit: 1000 });
      const keys = list.keys.map(k => k.name).sort().slice(-50).reverse();
      const vals = await Promise.all(keys.map(k => env.LOGS.get(k, "json")));
      out.recent_requests = vals.filter(Boolean);
    } catch {}
  }
  return out;
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // Secret random path: when MONITOR_PATH is set, the monitor (and the
    // API key it can display) only exists under /<MONITOR_PATH>/.
    const prefix = env.MONITOR_PATH ? "/" + env.MONITOR_PATH.replace(/^\/+|\/+$/g, "") : "";
    if (prefix && url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) {
      return new Response("Not found", { status: 404 });
    }
    const path = prefix ? url.pathname.slice(prefix.length) || "/" : url.pathname;
    if (path === "/api/status") {
      const data = await statusJson(env);
      return new Response(JSON.stringify(data), {headers:{"content-type":"application/json","cache-control":"no-store"}});
    }
    if (path === "/" || path === "") {
      return new Response(HTML, {headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store"}});
    }
    return new Response("Not found", { status: 404 });
  }
};
