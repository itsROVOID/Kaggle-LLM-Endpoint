const HTML = "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>Kaggle Monitor</title>\n<style>\n  :root{\n    color-scheme: dark;\n    --bg:#0a0a0b; --panel:#101012; --panel-2:#141416; --card:#121214;\n    --hover:#1a1a1d; --active:#1f1f22;\n    --text:#fafafa; --muted:#8e8e93; --faint:#636368;\n    --border:#1f1f22; --border-2:#2a2a2e;\n    --green:#30d158; --red:#ff453a;\n  }\n  *{box-sizing:border-box}\n  body{font-family:Inter,-apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,sans-serif;\n    background:var(--bg);color:var(--text);margin:0;-webkit-font-smoothing:antialiased;\n    letter-spacing:-.01em;font-size:14px}\n  .app{display:grid;grid-template-columns:248px minmax(0,1fr);min-height:100vh}\n  /* sidebar */\n  aside{background:var(--panel);border-right:1px solid var(--border);\n    padding:18px 14px;display:flex;flex-direction:column;gap:4px;position:sticky;top:0;height:100vh}\n  .brand{display:flex;align-items:center;gap:10px;padding:6px 8px 16px}\n  .brand .mark{width:30px;height:30px;border-radius:9px;background:var(--active);\n    border:1px solid var(--border-2);display:grid;place-items:center}\n  .brand .mark svg{width:16px;height:16px}\n  .brand b{font-size:15px;font-weight:600;letter-spacing:-.02em}\n  .search{display:flex;align-items:center;gap:8px;background:var(--panel-2);\n    border:1px solid var(--border);border-radius:10px;padding:8px 11px;color:var(--faint);\n    font-size:13px;margin-bottom:14px}\n  .search svg{width:15px;height:15px}\n  .search kbd{margin-left:auto;font-family:inherit;font-size:11px;background:var(--active);\n    border:1px solid var(--border-2);border-radius:5px;padding:1px 5px}\n  .navlabel{color:var(--faint);font-size:12px;font-weight:500;padding:12px 10px 6px}\n  .navitem{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:9px;\n    color:var(--muted);cursor:pointer;font-weight:500;border:1px solid transparent;background:none;\n    font:inherit;text-align:left;width:100%}\n  .navitem svg{width:17px;height:17px;flex:none}\n  .navitem:hover{background:var(--hover);color:var(--text)}\n  .navitem.active{background:var(--active);color:var(--text);border-color:var(--border-2)}\n  .sidefoot{margin-top:auto;background:var(--panel-2);border:1px solid var(--border);\n    border-radius:14px;padding:14px}\n  .sidefoot b{font-size:13.5px;display:block;margin-bottom:4px}\n  .sidefoot p{color:var(--muted);font-size:12.5px;line-height:1.55;margin:0 0 10px}\n  /* main */\n  main{padding:26px 30px 48px;min-width:0}\n  .crumb{display:flex;align-items:center;gap:9px;color:var(--muted);font-weight:550;margin-bottom:18px}\n  .crumb svg{width:17px;height:17px}\n  .headrow{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:22px}\n  h1{font-size:27px;font-weight:650;letter-spacing:-.03em;margin:0 0 5px}\n  .sub{color:var(--muted);font-size:13.5px}\n  .chip{display:inline-flex;align-items:center;gap:7px;background:var(--panel-2);\n    border:1px solid var(--border-2);border-radius:999px;padding:6px 13px;\n    font-size:12.5px;font-weight:500;color:var(--muted);white-space:nowrap}\n  .chip .pulse{width:7px;height:7px;border-radius:50%;background:var(--green)}\n  .stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-bottom:14px}\n  .row2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-bottom:14px}\n  .card{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:18px;min-width:0}\n  .label{color:var(--muted);font-size:13px;font-weight:500;display:flex;align-items:center;gap:7px}\n  .label svg{width:15px;height:15px}\n  .big{font-size:30px;font-weight:650;letter-spacing:-.03em;margin:10px 0 3px;\n    display:flex;align-items:center;gap:10px;overflow-wrap:anywhere}\n  .detail{color:var(--muted);font-size:13px;line-height:1.6;overflow-wrap:anywhere}\n  .detail b{color:var(--text);font-weight:600}\n  .dot{width:11px;height:11px;border-radius:50%;flex:none}\n  .up{background:var(--green);box-shadow:0 0 0 4px rgba(48,209,88,.14)}\n  .down{background:var(--red);box-shadow:0 0 0 4px rgba(255,69,58,.14)}\n  .bar{height:7px;background:#232326;border-radius:999px;overflow:hidden;margin-top:14px}\n  .bar>div{height:100%;background:#fafafa;border-radius:999px;transition:width .6s ease}\n  code{background:var(--panel-2);border:1px solid var(--border-2);padding:1px 7px;\n    border-radius:7px;font-size:12.5px;overflow-wrap:anywhere}\n  .keyrow{display:flex;align-items:center;gap:8px;margin-top:12px;flex-wrap:wrap}\n  .key{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;\n    background:var(--panel-2);border:1px solid var(--border-2);border-radius:10px;\n    padding:8px 12px;overflow-wrap:anywhere;flex:1;min-width:0}\n  button{font:inherit;font-size:12.5px;font-weight:550;cursor:pointer;\n    background:#fafafa;color:#0a0a0b;border:1px solid #fafafa;border-radius:9px;\n    padding:8px 14px;display:inline-flex;align-items:center;gap:6px}\n  button svg{width:14px;height:14px}\n  button.ghost{background:var(--panel-2);color:var(--text);border-color:var(--border-2)}\n  button.ghost:hover{background:var(--hover)}\n  .logbox{margin-top:12px;max-height:460px;overflow-y:auto;\n    font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;\n    line-height:1.8;color:var(--muted);white-space:pre-wrap;overflow-wrap:anywhere;scrollbar-width:thin}\n  .toggle-row{display:flex;align-items:center;justify-content:space-between;gap:16px;\n    padding:16px 0;border-bottom:1px solid var(--border)}\n  .toggle-row:last-child{border-bottom:none}\n  .toggle-row b{display:block;font-size:14px;margin-bottom:3px}\n  .toggle-row p{color:var(--muted);font-size:13px;line-height:1.55;margin:0;max-width:560px}\n  .switch{position:relative;width:46px;height:27px;flex:none;cursor:pointer}\n  .switch input{opacity:0;width:0;height:0}\n  .track{position:absolute;inset:0;background:#2c2c30;border-radius:999px;transition:.2s}\n  .track:before{content:\"\";position:absolute;width:21px;height:21px;left:3px;top:3px;\n    background:#fafafa;border-radius:50%;transition:.2s}\n  .switch input:checked + .track{background:var(--green)}\n  .switch input:checked + .track:before{transform:translateX(19px)}\n  footer{margin-top:20px;color:var(--faint);font-size:12.5px;line-height:1.6}\n  .view{display:none}.view.active{display:block}\n  @media (max-width:1100px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}}\n  @media (max-width:820px){\n    .app{grid-template-columns:minmax(0,1fr)}\n    aside{position:static;height:auto;flex-direction:row;flex-wrap:wrap;align-items:center}\n    .brand{padding-bottom:6px}.search,.navlabel,.sidefoot{display:none}\n    .navitem{width:auto}\n    main{padding:20px 16px 40px}\n  }\n  @media (max-width:560px){.stats,.row2{grid-template-columns:minmax(0,1fr)}h1{font-size:23px}}\n</style>\n</head>\n<body>\n<div class=\"app\">\n  <aside>\n    <div class=\"brand\">\n      <span class=\"mark\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><rect x=\"4\" y=\"4\" width=\"16\" height=\"16\" rx=\"2\"/><rect x=\"9\" y=\"9\" width=\"6\" height=\"6\"/><path d=\"M9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2\"/></svg></span>\n      <b>Kaggle Monitor</b>\n    </div>\n    <div class=\"search\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><circle cx=\"11\" cy=\"11\" r=\"7\"/><path d=\"M21 21l-4.3-4.3\"/></svg>Search\u2026<kbd>\u2318K</kbd></div>\n    <div class=\"navlabel\">Platform</div>\n    <button class=\"navitem active\" data-view=\"dashboard\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><rect x=\"3\" y=\"3\" width=\"7\" height=\"9\" rx=\"1\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"5\" rx=\"1\"/><rect x=\"14\" y=\"12\" width=\"7\" height=\"9\" rx=\"1\"/><rect x=\"3\" y=\"16\" width=\"7\" height=\"5\" rx=\"1\"/></svg>Dashboard</button>\n    <button class=\"navitem\" data-view=\"logs\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z\"/><path d=\"M14 2v6h6M16 13H8M16 17H8\"/></svg>Logs</button>\n    <div class=\"navlabel\">System</div>\n    <button class=\"navitem\" data-view=\"settings\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.2 2.2M16.9 16.9l2.2 2.2M19.1 4.9l-2.2 2.2M7.1 16.9l-2.2 2.2\"/></svg>Settings</button>\n    <div class=\"sidefoot\">\n      <b>Auto-start endpoint</b>\n      <p>Wakes on authenticated request, idle shutdown after 30 min.</p>\n      <span class=\"chip\"><span class=\"pulse\"></span><span id=\"side-state\">checking\u2026</span></span>\n    </div>\n  </aside>\n\n  <main>\n    <div class=\"crumb\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><rect x=\"3\" y=\"3\" width=\"7\" height=\"9\" rx=\"1\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"5\" rx=\"1\"/><rect x=\"14\" y=\"12\" width=\"7\" height=\"9\" rx=\"1\"/><rect x=\"3\" y=\"16\" width=\"7\" height=\"5\" rx=\"1\"/></svg><span id=\"crumb\">Dashboard</span></div>\n\n    <section class=\"view active\" id=\"view-dashboard\">\n      <div class=\"headrow\">\n        <div>\n          <h1>Kaggle Monitor</h1>\n          <div class=\"sub\">Endpoint <code id=\"endpoint-url\">your endpoint</code></div>\n        </div>\n        <span class=\"chip\"><span class=\"pulse\"></span><span id=\"checked\">loading\u2026</span></span>\n      </div>\n\n      <div class=\"stats\">\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M22 12h-4l-3 9L9 3l-3 9H2\"/></svg>Endpoint</div>\n          <div class=\"big\"><span class=\"dot\" id=\"ep-dot\"></span><span id=\"ep-state\">\u2026</span></div>\n          <div class=\"detail\" id=\"ep-detail\"></div>\n        </div>\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><rect x=\"4\" y=\"4\" width=\"16\" height=\"16\" rx=\"2\"/><rect x=\"9\" y=\"9\" width=\"6\" height=\"6\"/><path d=\"M9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2\"/></svg>GPU session (kernel)</div>\n          <div class=\"big\" id=\"kernel-state\">\u2026</div>\n          <div class=\"detail\" id=\"kernel-detail\"></div>\n        </div>\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><rect x=\"2\" y=\"7\" width=\"16\" height=\"10\" rx=\"2\"/><path d=\"M22 11v2M6 11v2M10 11v2M14 11v2\"/></svg>GPU quota remaining</div>\n          <div class=\"big\" id=\"quota-big\">\u2026</div>\n          <div class=\"detail\" id=\"quota-detail\"></div>\n          <div class=\"bar\"><div id=\"quota-bar\" style=\"width:0%\"></div></div>\n        </div>\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 2a7 7 0 0 1 7 7c0 2.4-1.2 4.2-2.6 5.6-.9.9-1.4 2.1-1.4 3.4H9c0-1.3-.5-2.5-1.4-3.4C6.2 13.2 5 11.4 5 9a7 7 0 0 1 7-7z\"/><path d=\"M9 22h6\"/></svg>Model / slot</div>\n          <div class=\"big\" id=\"model-big\">\u2026</div>\n          <div class=\"detail\" id=\"model-detail\"></div>\n        </div>\n      </div>\n\n      <div class=\"row2\">\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3 3v18h18\"/><path d=\"M7 15l4-6 4 3 5-8\"/></svg>Server metrics (llama.cpp)</div>\n          <div class=\"detail\" id=\"metrics-detail\" style=\"margin-top:12px\">\u2026</div>\n        </div>\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.2 2.2M16.9 16.9l2.2 2.2M19.1 4.9l-2.2 2.2M7.1 16.9l-2.2 2.2\"/></svg>Server props</div>\n          <div class=\"detail\" id=\"props-detail\" style=\"margin-top:12px\">\u2026</div>\n        </div>\n      </div>\n\n      <div class=\"row2\">\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L19 3m-4 1 3 3\"/></svg>API key</div>\n          <div class=\"keyrow\">\n            <span class=\"key\" id=\"api-key\">\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022</span>\n            <button class=\"ghost\" id=\"key-toggle\" type=\"button\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/></svg><span>Show</span></button>\n            <button class=\"ghost\" id=\"key-copy\" type=\"button\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"9\" y=\"9\" width=\"13\" height=\"13\" rx=\"2\"/><path d=\"M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1\"/></svg><span>Copy</span></button>\n          </div>\n          <div class=\"detail\" style=\"margin-top:9px\">Hidden by default. Only served on this monitor's secret path.</div>\n        </div>\n        <div class=\"card\">\n          <div class=\"label\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 2l9 5-9 5-9-5 9-5z\"/><path d=\"M3 12l9 5 9-5\"/><path d=\"M3 17l9 5 9-5\"/></svg>Model ID</div>\n          <div class=\"keyrow\"><span class=\"key\" id=\"model-id\">\u2026</span>\n            <button class=\"ghost\" id=\"model-copy\" type=\"button\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"9\" y=\"9\" width=\"13\" height=\"13\" rx=\"2\"/><path d=\"M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1\"/></svg><span>Copy</span></button>\n          </div>\n          <div class=\"detail\" style=\"margin-top:9px\" id=\"model-id-detail\"></div>\n        </div>\n      </div>\n      <footer>Kaggle session cap 12h \u00b7 cold start returns 503 + Retry-After while the kernel boots.</footer>\n    </section>\n\n    <section class=\"view\" id=\"view-logs\">\n      <div class=\"headrow\"><div><h1>Logs</h1><div class=\"sub\">Recent API requests via the endpoint \u00b7 last 7 days</div></div></div>\n      <div class=\"card\"><div class=\"logbox\" id=\"requests-detail\" style=\"margin-top:0;max-height:640px\">\u2026</div></div>\n    </section>\n\n    <section class=\"view\" id=\"view-settings\">\n      <div class=\"headrow\"><div><h1>Settings</h1><div class=\"sub\">Turn public surfaces off completely. Changes apply immediately.</div></div></div>\n      <div class=\"card\">\n        <div class=\"toggle-row\">\n          <div><b>Monitor page</b><p>When off, this monitor URL returns 404 for everything. To turn it back on, send an authenticated request: <code>POST /&lt;secret-path&gt;/api/settings</code> with your API key and <code>{\"monitor_enabled\": true}</code> \u2014 or redeploy with <code>MONITOR_ENABLED=true</code>.</p></div>\n          <label class=\"switch\"><input type=\"checkbox\" id=\"toggle-monitor\" checked><span class=\"track\"></span></label>\n        </div>\n        <div class=\"toggle-row\">\n          <div><b>llama.cpp WebUI</b><p>When off, the endpoint domain serves only the API (<code>/v1/\u2026</code>); the WebUI and its assets return 404.</p></div>\n          <label class=\"switch\"><input type=\"checkbox\" id=\"toggle-webui\" checked><span class=\"track\"></span></label>\n        </div>\n        <div class=\"detail\" id=\"settings-status\" style=\"margin-top:14px\"></div>\n      </div>\n    </section>\n  </main>\n</div>\n<script>\nlet apiKey = null, keyShown = false;\nconst $ = id => document.getElementById(id);\nconst base = location.pathname.replace(/\\/?$/, '');\ndocument.querySelectorAll('.navitem').forEach(b => b.onclick = () => {\n  document.querySelectorAll('.navitem').forEach(x => x.classList.toggle('active', x === b));\n  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + b.dataset.view));\n  $('crumb').textContent = b.textContent.trim();\n});\nfunction renderKey() {\n  $('api-key').textContent = !apiKey ? 'not available on this path'\n    : keyShown ? apiKey : '\u2022'.repeat(Math.min(apiKey.length, 28));\n  $('key-toggle').querySelector('span').textContent = keyShown ? 'Hide' : 'Show';\n}\n$('key-toggle').onclick = () => { keyShown = !keyShown; renderKey(); };\nasync function copyBtn(btn, text) {\n  if (text) await navigator.clipboard.writeText(text);\n  btn.querySelector('span').textContent = 'Copied';\n  setTimeout(() => btn.querySelector('span').textContent = 'Copy', 1500);\n}\n$('key-copy').onclick = e => copyBtn(e.currentTarget, apiKey);\n$('model-copy').onclick = e => copyBtn(e.currentTarget, $('model-id').textContent);\nasync function setSetting(key, value) {\n  $('settings-status').textContent = 'saving\u2026';\n  const r = await fetch(base + '/api/settings', {\n    method: 'POST', headers: {'content-type': 'application/json'},\n    body: JSON.stringify({[key]: value})});\n  const d = await r.json().catch(() => ({}));\n  $('settings-status').textContent = r.ok\n    ? 'Saved. ' + (key === 'monitor_enabled' && !value ? 'Monitor is now OFF \u2014 this page will 404 on reload.' : 'Applied immediately.')\n    : 'Failed: ' + (d.error || r.status);\n  return r.ok;\n}\n$('toggle-monitor').onchange = async e => {\n  if (!e.target.checked && !confirm('Disable the monitor page completely? It will 404 until re-enabled with an authenticated API request or redeploy.')) {\n    e.target.checked = true; return;\n  }\n  if (!await setSetting('monitor_enabled', e.target.checked)) e.target.checked = !e.target.checked;\n};\n$('toggle-webui').onchange = async e => {\n  if (!await setSetting('webui_enabled', e.target.checked)) e.target.checked = !e.target.checked;\n};\nasync function refresh() {\n  try {\n    const r = await fetch(base + '/api/status', { cache: 'no-store' });\n    const d = await r.json();\n    $('checked').textContent = 'checked ' + new Date(d.checked_at).toLocaleTimeString();\n    if (d.endpoint?.url) $('endpoint-url').textContent = d.endpoint.url;\n    apiKey = d.api_key || null; renderKey();\n    if (d.settings) {\n      $('toggle-monitor').checked = d.settings.monitor_enabled !== false;\n      $('toggle-webui').checked = d.settings.webui_enabled !== false;\n    }\n    const up = d.endpoint.up;\n    $('ep-dot').className = 'dot ' + (up ? 'up' : 'down');\n    $('ep-state').textContent = up ? 'UP' : 'DOWN';\n    $('side-state').textContent = up ? 'Endpoint up' : 'Endpoint down';\n    $('ep-detail').textContent =\n      `origin health HTTP ${d.endpoint.origin_health_status} \u00b7 ${d.endpoint.origin_latency_ms} ms`;\n    $('kernel-state').textContent = (d.kernel.status || 'unknown').toUpperCase();\n    $('kernel-detail').textContent =\n      d.kernel.slug + (d.kernel.failure_message ? ' \u00b7 ' + d.kernel.failure_message : '') +\n      (d.build_kernel ? ` \u00b7 build cache: ${d.build_kernel.status}` : '');\n    if (d.gpu_quota) {\n      const q = d.gpu_quota;\n      $('quota-big').textContent = q.remaining_hours.toFixed(2) + ' h';\n      $('quota-detail').textContent =\n        `used ${q.used_hours.toFixed(2)} / ${q.total_hours.toFixed(0)} h this week \u00b7 refresh ${new Date(q.refresh_time).toLocaleString()}`;\n      const pct = q.total_seconds ? q.remaining_seconds / q.total_seconds * 100\n        : q.remaining_hours / q.total_hours * 100;\n      $('quota-bar').style.width = Math.max(0, Math.min(100, pct)) + '%';\n    }\n    if (d.model) {\n      $('model-big').textContent = (d.model.meta.n_ctx / 1024).toFixed(0) + 'k ctx';\n      $('model-id').textContent = d.model.id;\n      $('model-id-detail').textContent =\n        `${(d.model.meta.n_params/1e9).toFixed(1)}B params \u00b7 ${d.model.meta.ftype}`;\n      const s = d.slots && d.slots[0];\n      $('model-detail').textContent =\n        `${d.model.id} \u00b7 ${(d.model.meta.n_params/1e9).toFixed(1)}B params \u00b7 ${d.model.meta.ftype}` +\n        (s ? ` \u00b7 slot ${s.is_processing ? 'PROCESSING task '+s.id_task : 'idle'} \u00b7 prompt ${s.n_prompt_tokens} tok (cache ${s.n_prompt_tokens_cache}) \u00b7 decoded ${s.n_decoded ?? '\u2014'}` : '');\n    } else {\n      $('model-big').textContent = '\u2014';\n      $('model-detail').textContent = 'server not reachable';\n      if (d.model_id) $('model-id').textContent = d.model_id;\n    }\n    const md = $('metrics-detail');\n    if (d.metrics && !d.metrics.unavailable) {\n      md.innerHTML = Object.entries(d.metrics).map(([k,v]) => `${k}: <b>${v}</b>`).join('<br>');\n    } else {\n      md.textContent = d.metrics ? d.metrics.unavailable : 'server not reachable';\n    }\n    $('props-detail').textContent = d.props\n      ? `slots ${d.props.total_slots} \u00b7 build ${d.props.build_info || '\u2014'} \u00b7 model ${d.props.model_path || '\u2014'}`\n      : 'server not reachable';\n    $('requests-detail').textContent = (d.recent_requests && d.recent_requests.length)\n      ? d.recent_requests.map(r =>\n          `${new Date(r.t).toLocaleTimeString()}  ${r.method} ${r.path}  ${r.status}  ${r.ms}ms${r.event ? '  ['+r.event+']' : ''}`).join('\\n')\n      : 'no API requests logged yet (UI asset loads are not logged)';\n  } catch (e) {\n    $('checked').textContent = 'status fetch failed: ' + e;\n  }\n}\nrefresh();\nsetInterval(refresh, 30000);\n</script>\n</body>\n</html>\n";
// Settings live in KV (LOGS namespace, key "settings") so the monitor UI
// toggles apply immediately; MONITOR_ENABLED/WEBUI_ENABLED vars set the
// initial state at deploy time. Disabling the monitor 404s everything
// except an authenticated POST to /<secret-path>/api/settings (re-enable).
async function readSettings(env) {
  let s = {};
  try { s = (await env.LOGS.get("settings", "json")) || {}; } catch {}
  return {
    monitor_enabled: s.monitor_enabled ?? (env.MONITOR_ENABLED !== "false"),
    webui_enabled: s.webui_enabled ?? (env.WEBUI_ENABLED !== "false"),
  };
}
const KAGGLE = "https://www.kaggle.com/api/v1";
// Bindings: ORIGIN_HOST, PUBLIC_URL, KAGGLE_USERNAME, MONITOR_PATH,
// MONITOR_ENABLED, WEBUI_ENABLED (vars); KAGGLE_TOKEN, API_KEY (secrets); LOGS (KV).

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
      out.settings = await readSettings(env);
    } catch {}
  }
  return out;
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const prefix = env.MONITOR_PATH ? "/" + env.MONITOR_PATH.replace(/^\/+|\/+$/g, "") : "";
    if (prefix && url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) {
      return new Response("Not found", { status: 404 });
    }
    const path = prefix ? url.pathname.slice(prefix.length) || "/" : url.pathname;
    const settings = await readSettings(env);
    if (path === "/api/settings" && req.method === "POST") {
      // From the monitor UI (secret path) or with the API key (recovery).
      const authed = req.headers.get("authorization") === "Bearer " + env.API_KEY;
      if (!settings.monitor_enabled && !authed) return new Response("Not found", { status: 404 });
      let patch; try { patch = await req.json(); } catch { patch = {}; }
      const next = { ...settings };
      if (typeof patch.monitor_enabled === "boolean") next.monitor_enabled = patch.monitor_enabled;
      if (typeof patch.webui_enabled === "boolean") next.webui_enabled = patch.webui_enabled;
      await env.LOGS.put("settings", JSON.stringify(next));
      return new Response(JSON.stringify({ ok: true, settings: next }),
        { headers: {"content-type":"application/json","cache-control":"no-store"} });
    }
    if (!settings.monitor_enabled) return new Response("Not found", { status: 404 });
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
