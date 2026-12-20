const HTML = "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>Loyal Kaggle Monitor</title>\n<style>\n  :root { color-scheme: dark; }\n  body { font-family: system-ui, sans-serif; background:#0d1117; color:#e6edf3; margin:0; padding:24px; }\n  .wrap { max-width: 860px; margin: 0 auto; }\n  h1 { font-size: 22px; margin: 0 0 4px; }\n  .sub { color:#8b949e; font-size:13px; margin-bottom:20px; }\n  .grid { display:grid; grid-template-columns: repeat(auto-fit,minmax(240px,1fr)); gap:14px; }\n  .card { background:#161b22; border:1px solid #30363d; border-radius:12px; padding:16px; }\n  .label { color:#8b949e; font-size:12px; text-transform:uppercase; letter-spacing:.06em; }\n  .big { font-size:30px; font-weight:700; margin:6px 0 2px; }\n  .detail { color:#8b949e; font-size:13px; line-height:1.5; }\n  .dot { display:inline-block; width:11px; height:11px; border-radius:50%; margin-right:8px; }\n  .up { background:#3fb950; } .down { background:#f85149; } .warn { background:#d29922; }\n  .bar { height:10px; background:#30363d; border-radius:6px; overflow:hidden; margin-top:10px; }\n  .bar > div { height:100%; background:#3fb950; }\n  code { background:#21262d; padding:1px 5px; border-radius:5px; }\n</style>\n</head>\n<body>\n<div class=\"wrap\">\n  <h1>Loyal 6GB \u2014 Kaggle Monitor</h1>\n  <div class=\"sub\">Endpoint <code>your endpoint</code> \u00b7 auto-refresh 30s \u00b7 <span id=\"checked\">loading\u2026</span></div>\n  <div class=\"grid\">\n    <div class=\"card\">\n      <div class=\"label\">Endpoint</div>\n      <div class=\"big\"><span class=\"dot\" id=\"ep-dot\"></span><span id=\"ep-state\">\u2026</span></div>\n      <div class=\"detail\" id=\"ep-detail\"></div>\n    </div>\n    <div class=\"card\">\n      <div class=\"label\">GPU session (kernel)</div>\n      <div class=\"big\" id=\"kernel-state\">\u2026</div>\n      <div class=\"detail\" id=\"kernel-detail\"></div>\n    </div>\n    <div class=\"card\">\n      <div class=\"label\">GPU quota remaining</div>\n      <div class=\"big\" id=\"quota-big\">\u2026</div>\n      <div class=\"detail\" id=\"quota-detail\"></div>\n      <div class=\"bar\"><div id=\"quota-bar\" style=\"width:0%\"></div></div>\n    </div>\n    <div class=\"card\">\n      <div class=\"label\">Model / slot</div>\n      <div class=\"big\" id=\"model-big\">\u2026</div>\n      <div class=\"detail\" id=\"model-detail\"></div>\n    </div>\n  </div>\n  <div class=\"grid\" style=\"margin-top:14px\">\n    <div class=\"card\">\n      <div class=\"label\">Server metrics (llama.cpp)</div>\n      <div class=\"detail\" id=\"metrics-detail\" style=\"margin-top:8px\">\u2026</div>\n    </div>\n    <div class=\"card\">\n      <div class=\"label\">Server props</div>\n      <div class=\"detail\" id=\"props-detail\" style=\"margin-top:8px\">\u2026</div>\n    </div>\n  </div>\n  <div class=\"card\" style=\"margin-top:14px\">\n    <div class=\"label\">Recent API requests (via your endpoint, last 7 days)</div>\n    <div class=\"detail\" id=\"requests-detail\" style=\"margin-top:8px; font-family:ui-monospace,monospace; font-size:12px; white-space:pre-wrap\">\u2026</div>\n  </div>\n  <div class=\"sub\" style=\"margin-top:18px\">Auto-start on authenticated request \u00b7 idle shutdown after 30 min \u00b7 Kaggle session cap 12h. Cold start returns 503 + Retry-After while the kernel boots.</div>\n</div>\n<script>\nasync function refresh() {\n  try {\n    const r = await fetch('/api/status', { cache: 'no-store' });\n    const d = await r.json();\n    document.getElementById('checked').textContent =\n      'checked ' + new Date(d.checked_at).toLocaleTimeString();\n    const up = d.endpoint.up;\n    document.getElementById('ep-dot').className = 'dot ' + (up ? 'up' : 'down');\n    document.getElementById('ep-state').textContent = up ? 'UP' : 'DOWN';\n    document.getElementById('ep-detail').textContent =\n      `origin health HTTP ${d.endpoint.origin_health_status} \u00b7 ${d.endpoint.origin_latency_ms} ms`;\n    const ks = (d.kernel.status || 'unknown').toUpperCase();\n    document.getElementById('kernel-state').textContent = ks;\n    document.getElementById('kernel-detail').textContent =\n      d.kernel.slug + (d.kernel.failure_message ? ' \u00b7 ' + d.kernel.failure_message : '') +\n      ` \u00b7 build cache: ${d.build_kernel.status}`;\n    if (d.gpu_quota) {\n      const q = d.gpu_quota;\n      document.getElementById('quota-big').textContent = q.remaining_hours.toFixed(2) + ' h';\n      document.getElementById('quota-detail').textContent =\n        `used ${q.used_hours.toFixed(2)} / ${q.total_hours.toFixed(0)} h this week \u00b7 refresh ${new Date(q.refresh_time).toLocaleString()}`;\n      document.getElementById('quota-bar').style.width =\n        Math.max(0, Math.min(100, q.remaining_seconds / q.total_seconds * 100)) + '%';\n    }\n    if (d.model) {\n      document.getElementById('model-big').textContent =\n        (d.model.meta.n_ctx / 1024).toFixed(0) + 'k ctx';\n      const s = d.slots && d.slots[0];\n      document.getElementById('model-detail').textContent =\n        `${d.model.id} \u00b7 ${(d.model.meta.n_params/1e9).toFixed(1)}B params \u00b7 ${d.model.meta.ftype}` +\n        (s ? ` \u00b7 slot ${s.is_processing ? 'PROCESSING task '+s.id_task : 'idle'} \u00b7 prompt ${s.n_prompt_tokens} tok (cache ${s.n_prompt_tokens_cache}) \u00b7 decoded ${s.n_decoded ?? '\u2014'}` : '');\n    } else {\n      document.getElementById('model-big').textContent = '\u2014';\n      document.getElementById('model-detail').textContent = 'server not reachable';\n    }\n    const md = document.getElementById('metrics-detail');\n    if (d.metrics && !d.metrics.unavailable) {\n      md.innerHTML = Object.entries(d.metrics).map(([k,v]) => `${k}: <b>${v}</b>`).join('<br>');\n    } else {\n      md.textContent = d.metrics ? d.metrics.unavailable : 'server not reachable';\n    }\n    const pd = document.getElementById('props-detail');\n    pd.textContent = d.props\n      ? `slots ${d.props.total_slots} \u00b7 build ${d.props.build_info || '\u2014'} \u00b7 model ${d.props.model_path || '\u2014'}`\n      : 'server not reachable';\n    const rd = document.getElementById('requests-detail');\n    if (d.recent_requests && d.recent_requests.length) {\n      rd.textContent = d.recent_requests.map(r =>\n        `${new Date(r.t).toLocaleTimeString()}  ${r.method} ${r.path}  ${r.status}  ${r.ms}ms${r.event ? '  ['+r.event+']' : ''}`).join('\\n');\n    } else {\n      rd.textContent = 'no API requests logged yet (logging starts now; UI asset loads are not logged)';\n    }\n  } catch (e) {\n    document.getElementById('checked').textContent = 'status fetch failed: ' + e;\n  }\n}\nrefresh();\nsetInterval(refresh, 30000);\n</script>\n</body>\n</html>\n";
const KAGGLE = "https://www.kaggle.com/api/v1";
// Bindings: ORIGIN_HOST, PUBLIC_HOST, KAGGLE_USERNAME (vars);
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
      url: `https://${env.PUBLIC_HOST}/v1`,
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
    if (url.pathname === "/api/status") {
      const data = await statusJson(env);
      return new Response(JSON.stringify(data), {headers:{"content-type":"application/json","cache-control":"no-store"}});
    }
    return new Response(HTML, {headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store"}});
  }
};
