interface LogRow {
  t: string;
  method?: string;
  path?: string;
  status: number;
  ms?: number | null;
  event?: string;
  authed?: boolean;
  kernel_status?: string;
}

interface ModelMeta {
  n_ctx: number;
  n_params: number;
  ftype: string;
}

interface StatusPayload {
  checked_at: string;
  endpoint?: { url?: string };
  kernel?: { slug?: string; status?: string; failure_message?: string };
  build_kernel?: { status?: string };
  gpu_quota?: {
    remaining_hours: number;
    used_hours: number;
    total_hours: number;
    refresh_time: string;
    total_seconds?: number;
    remaining_seconds?: number;
  } | null;
  model?: { id: string; meta: ModelMeta } | null;
  slots?: Array<{
    is_processing: boolean;
    id_task: number | null;
    n_prompt_tokens: number | null;
    n_prompt_tokens_cache: number | null;
    n_decoded: number | null;
  }> | null;
  metrics?: Record<string, number | string> | null;
  props?: {
    total_slots?: number;
    build_info?: string;
    model_path?: string;
    chat_template?: string;
  } | null;
  recent_requests?: LogRow[] | null;
  api_key?: string | null;
  model_id?: string;
}

let apiKey: string | null = null;
let keyShown = false;
let actionPending = false;
let refreshing = false;
let logRows: LogRow[] = [];

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

let base = location.pathname;
if (base.length > 1 && base.charAt(base.length - 1) === "/") {
  base = base.slice(0, -1);
}
if (base === "/") base = "";

const ICON_EYE =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>';
const ICON_EYE_OFF =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></svg>';
const ICON_CHECK =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
const ICON_SUN =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2.2M12 19.8V22M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2 12h2.2M19.8 12H22M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/></svg>';
const ICON_MOON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.6 6.6 0 0 0 10.7 10.7z"/></svg>';

type ThemePref = "dark" | "light";
const THEME_KEY = "km_theme";

function applyTheme(theme: ThemePref): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {}
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  const toggle = $<HTMLButtonElement>("theme-toggle");
  const dark = theme === "dark";
  toggle.setAttribute("aria-checked", String(dark));
  const title = dark ? "Switch to light theme" : "Switch to dark theme";
  toggle.title = title;
  toggle.setAttribute("aria-label", title);
  $("theme-mark").innerHTML = dark ? ICON_MOON : ICON_SUN;
  const themeMenu = $("dd-theme");
  setDropdownValue(themeMenu, theme, dark ? "Dark" : "Light");
}

function setDropdownValue(
  dd: HTMLElement,
  value: string,
  label: string,
): void {
  dd.dataset.value = value;
  const valueEl = dd.querySelector<HTMLElement>(".dropdown-value");
  if (valueEl) valueEl.textContent = label;
  dd.querySelectorAll<HTMLButtonElement>(".dropdown-option").forEach(
    function (opt) {
      const selected = (opt.dataset.value ?? "") === value;
      opt.classList.toggle("selected", selected);
      opt.setAttribute("aria-selected", String(selected));
    },
  );
}

function closeAllDropdowns(except?: HTMLElement): void {
  document.querySelectorAll<HTMLElement>(".dropdown.open").forEach(function (dd) {
    if (dd === except) return;
    dd.classList.remove("open");
    const trigger = dd.querySelector<HTMLButtonElement>(".dropdown-trigger");
    if (trigger) trigger.setAttribute("aria-expanded", "false");
  });
}

function setupDropdowns(): void {
  document.querySelectorAll<HTMLElement>(".dropdown").forEach(function (dd) {
    const trigger = dd.querySelector<HTMLButtonElement>(".dropdown-trigger");
    const menu = dd.querySelector<HTMLElement>(".dropdown-menu");
    if (!trigger || !menu) return;
    const options = Array.from(
      menu.querySelectorAll<HTMLButtonElement>(".dropdown-option"),
    );

    trigger.addEventListener("click", function (e) {
      e.stopPropagation();
      const willOpen = !dd.classList.contains("open");
      closeAllDropdowns();
      dd.classList.toggle("open", willOpen);
      trigger.setAttribute("aria-expanded", String(willOpen));
      if (willOpen) {
        const selected =
          options.find((o) => o.classList.contains("selected")) || options[0];
        selected?.focus();
      }
    });

    trigger.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        closeAllDropdowns();
        dd.classList.add("open");
        trigger.setAttribute("aria-expanded", "true");
        const selected =
          options.find((o) => o.classList.contains("selected")) || options[0];
        selected?.focus();
      }
    });

    options.forEach(function (opt, index) {
      opt.addEventListener("click", function (e) {
        e.stopPropagation();
        const value = opt.dataset.value ?? "";
        const label = (opt.textContent || "").trim();
        setDropdownValue(dd, value, label);
        closeAllDropdowns();
        trigger.focus();
        if (dd.dataset.dropdown === "theme") {
          applyTheme((value === "light" ? "light" : "dark") as ThemePref);
        } else {
          renderLogs();
        }
      });
      opt.addEventListener("keydown", function (e) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const dir = e.key === "ArrowDown" ? 1 : -1;
          options[(index + dir + options.length) % options.length]?.focus();
        } else if (e.key === "Escape") {
          e.preventDefault();
          closeAllDropdowns();
          trigger.focus();
        }
      });
    });

    menu.addEventListener("keydown", function (e) {
      if (e.key === "Tab") closeAllDropdowns();
    });
  });

  document.addEventListener("click", function () {
    closeAllDropdowns();
  });
}

function initTheme(): void {
  let theme: ThemePref = "dark";
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === "light") theme = "light";
    else if (stored === "system") {
      theme = window.matchMedia("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark";
    }
  } catch {}
  applyTheme(theme);
  $<HTMLButtonElement>("theme-toggle").addEventListener(
    "click",
    function () {
      applyTheme(
        document.documentElement.dataset.theme === "light" ? "dark" : "light",
      );
    },
  );
}

/* sidebar / mobile drawer */
function setCollapsed(v: boolean): void {
  $("app").classList.toggle("collapsed", v);
  const toggle = $<HTMLButtonElement>("side-toggle");
  toggle.title = v ? "Expand sidebar" : "Collapse sidebar";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.setAttribute("aria-expanded", String(!v));
  try {
    localStorage.setItem("km_sidebar_collapsed", v ? "1" : "0");
  } catch {}
}
try {
  if (localStorage.getItem("km_sidebar_collapsed") === "1") setCollapsed(true);
} catch {}

$("side-toggle").onclick = function () {
  setCollapsed(!$("app").classList.contains("collapsed"));
};

function openDrawer(open: boolean): void {
  $("app").classList.toggle("drawer-open", open);
  document.body.classList.toggle("no-scroll", open);
  $("menu-btn").setAttribute("aria-expanded", String(open));
}
$("menu-btn").onclick = function () {
  openDrawer(true);
};
$("scrim").onclick = function () {
  openDrawer(false);
};
$("sidebar-close").onclick = function () {
  openDrawer(false);
};
document.addEventListener("keydown", function (e) {
  if (e.key === "Escape") {
    closeAllDropdowns();
    openDrawer(false);
  }
});

document.querySelectorAll<HTMLButtonElement>(".navitem").forEach(function (b) {
  b.onclick = function () {
    document.querySelectorAll(".navitem").forEach(function (x) {
      x.classList.toggle("active", x === b);
    });
    document.querySelectorAll(".view").forEach(function (v) {
      v.classList.toggle("active", v.id === "view-" + b.dataset.view);
    });
    const heading = document.querySelector(
      "#view-" + b.dataset.view + " h1",
    );
    $("mobile-title").textContent =
      heading?.textContent?.trim() || b.textContent?.trim() || "Kaggle Monitor";
    openDrawer(false);
  };
});

/* api key / copy icon buttons */
function setIcon(btn: HTMLButtonElement, html: string, title: string): void {
  btn.innerHTML = html;
  btn.title = title;
  btn.setAttribute("aria-label", title);
}
function renderKey(): void {
  $("api-key").textContent = !apiKey
    ? "not available on this path"
    : keyShown
      ? apiKey
      : "•".repeat(Math.min(apiKey.length, 28));
  setIcon(
    $<HTMLButtonElement>("key-toggle"),
    keyShown ? ICON_EYE_OFF : ICON_EYE,
    keyShown ? "Hide API key" : "Show API key",
  );
}
$("key-toggle").onclick = function () {
  keyShown = !keyShown;
  renderKey();
};

const copyTimers = new WeakMap<HTMLButtonElement, number>();
const copyOriginals = new WeakMap<
  HTMLButtonElement,
  { html: string; title: string }
>();
function flashCopy(
  btn: HTMLButtonElement,
  text: string | null | undefined,
): void {
  if (!text) return;
  let original = copyOriginals.get(btn);
  if (!original) {
    original = { html: btn.innerHTML, title: btn.title };
    copyOriginals.set(btn, original);
  }
  navigator.clipboard
    .writeText(text)
    .then(function () {
      const previous = copyTimers.get(btn);
      if (previous) clearTimeout(previous);
      setIcon(btn, ICON_CHECK, "Copied");
      btn.classList.add("copied");
      const timer = window.setTimeout(function () {
        const o = copyOriginals.get(btn);
        if (o) setIcon(btn, o.html, o.title);
        btn.classList.remove("copied");
        copyTimers.delete(btn);
      }, 1400);
      copyTimers.set(btn, timer);
    })
    .catch(function () {});
}
$("endpoint-copy").onclick = function () {
  flashCopy($<HTMLButtonElement>("endpoint-copy"), $("endpoint-url").textContent);
};
$("key-copy").onclick = function () {
  flashCopy($<HTMLButtonElement>("key-copy"), apiKey);
};
$("model-copy").onclick = function () {
  flashCopy($<HTMLButtonElement>("model-copy"), $("model-id").textContent);
};

/* metrics */
const METRIC_DEFS = [
  { k: "prompt_tokens_total", label: "Prompt tokens", fmt: "int" },
  { k: "prompt_tokens_cached_total", label: "Prompt cached", fmt: "int" },
  { k: "prompt_seconds_total", label: "Prompt time", fmt: "sec" },
  { k: "prompt_tokens_seconds", label: "Prompt tok/s", fmt: "num" },
  { k: "tokens_predicted_total", label: "Predicted tokens", fmt: "int" },
  { k: "tokens_predicted_seconds_total", label: "Predicted time", fmt: "sec" },
  { k: "predicted_tokens_seconds", label: "Predicted tok/s", fmt: "num" },
  { k: "n_decode_total", label: "Decode runs", fmt: "int" },
  { k: "n_tokens_max", label: "Max tokens", fmt: "int" },
  { k: "spec_decode_num_drafts_total", label: "Spec drafts", fmt: "int" },
  {
    k: "spec_decode_num_draft_tokens_total",
    label: "Spec draft tokens",
    fmt: "int",
  },
  {
    k: "spec_decode_num_accepted_tokens_total",
    label: "Spec accepted tokens",
    fmt: "int",
  },
  { k: "requests_processing", label: "Processing requests", fmt: "int" },
  { k: "requests_deferred", label: "Deferred requests", fmt: "int" },
  { k: "n_busy_slots_per_decode", label: "Busy slots / decode", fmt: "num" },
];
function formatMetric(v: number | string, fmt: string): string {
  if (typeof v !== "number" || !isFinite(v)) return String(v);
  if (fmt === "int")
    return v.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (fmt === "sec")
    return (
      v.toLocaleString(undefined, { maximumFractionDigits: 2 }) + " s"
    );
  return v.toLocaleString(undefined, { maximumFractionDigits: 2 });
}
function metricTile(label: string, value: string, title: string): HTMLElement {
  const d = document.createElement("div");
  d.className = "metric-tile";
  const a = document.createElement("div");
  a.className = "mk";
  a.textContent = label;
  a.title = title || label;
  const b = document.createElement("div");
  b.className = "mv";
  b.textContent = value;
  d.appendChild(a);
  d.appendChild(b);
  return d;
}
function renderMetrics(
  metrics: Record<string, number | string> | null | undefined,
): void {
  const grid = $("metrics-grid");
  grid.innerHTML = "";
  if (!metrics || metrics.unavailable) {
    const em = document.createElement("div");
    em.className = "empty";
    em.textContent =
      (typeof metrics?.unavailable === "string" && metrics.unavailable) ||
      "server not reachable";
    grid.appendChild(em);
    return;
  }
  const used: Record<string, boolean> = {};
  METRIC_DEFS.forEach(function (def) {
    if (!(def.k in metrics)) return;
    used[def.k] = true;
    grid.appendChild(
      metricTile(def.label, formatMetric(metrics[def.k], def.fmt), def.k),
    );
  });
  Object.keys(metrics).forEach(function (k) {
    if (used[k]) return;
    grid.appendChild(
      metricTile(k.split("_").join(" "), formatMetric(metrics[k], "num"), k),
    );
  });
  if (!grid.children.length) {
    const em2 = document.createElement("div");
    em2.className = "empty";
    em2.textContent = "no metrics reported";
    grid.appendChild(em2);
  }
}
function renderProps(
  props: {
    total_slots?: number;
    build_info?: string;
    model_path?: string;
    chat_template?: string;
  } | null | undefined,
): void {
  const el = $("props-detail");
  el.innerHTML = "";
  if (!props) {
    const em = document.createElement("div");
    em.className = "empty";
    em.textContent = "server not reachable";
    el.appendChild(em);
    return;
  }
  const facts: Array<[string, string, boolean]> = [
    ["Slots", props.total_slots == null ? "—" : String(props.total_slots), false],
    ["Build", props.build_info || "—", true],
    ["Model", props.model_path || "—", true],
  ];
  if (props.chat_template)
    facts.push(["Chat template", props.chat_template, true]);
  facts.forEach(function (f) {
    const d = document.createElement("div");
    d.className = "fact";
    const k = document.createElement("div");
    k.className = "mk";
    k.textContent = f[0];
    const v = document.createElement("div");
    v.className = "mv" + (f[2] ? " mono" : "");
    v.textContent = f[1];
    d.appendChild(k);
    d.appendChild(v);
    el.appendChild(d);
  });
}

/* logs */
function filteredLogs(): LogRow[] {
  const q = ($<HTMLInputElement>("log-search").value || "")
    .trim()
    .toLowerCase();
  const m = $("dd-log-method").dataset.value || "";
  const s = $("dd-log-status").dataset.value || "";
  const ev = $("dd-log-event").dataset.value || "";
  return logRows.filter(function (r) {
    if (!r) return false;
    if (m && r.method !== m) return false;
    if (s) {
      const st = Number(r.status);
      if (Math.floor(st / 100) + "xx" !== s) return false;
    }
    const e = r.event || "request";
    if (ev && e !== ev) return false;
    if (q) {
      const hay = [
        r.t,
        r.method,
        r.path,
        r.status,
        r.ms,
        e,
        r.authed ? "authed yes" : "",
        r.kernel_status || "",
      ]
        .join(" ")
        .toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
}
function renderLogs(): void {
  const rows = filteredLogs();
  const tbody = $("log-rows");
  tbody.innerHTML = "";
  $("log-count").textContent =
    rows.length + " of " + logRows.length + " requests";
  if (!rows.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
    td.className = "empty";
    td.textContent = logRows.length
      ? "No requests match the current filters"
      : "no API requests logged yet (UI asset loads are not logged)";
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }
  rows.forEach(function (r) {
    const tr = document.createElement("tr");
    const t = new Date(r.t);
    const timeStr = isNaN(t.getTime()) ? String(r.t) : t.toLocaleTimeString();
    let ev = r.event || "request";
    if (r.event === "cold_start" && r.kernel_status)
      ev += " (" + r.kernel_status + ")";
    const cells = [
      timeStr,
      r.method || "",
      r.path || "",
      String(r.status),
      r.ms == null ? "—" : r.ms + " ms",
      ev,
      r.authed ? "yes" : "no",
    ];
    cells.forEach(function (txt, idx) {
      const td = document.createElement("td");
      td.textContent = txt;
      if (idx === 0) td.className = "mono muted";
      else if (idx === 1 || idx === 4) td.className = "mono";
      else if (idx === 2) {
        td.className = "mono pathcell";
        td.title = txt;
      } else if (idx === 3) {
        const st = Number(r.status);
        const sp = document.createElement("span");
        sp.className =
          "statuspill " + (st >= 500 ? "err" : st >= 400 ? "warn" : "ok");
        sp.textContent = txt;
        td.textContent = "";
        td.appendChild(sp);
      } else if (idx === 5) td.className = "muted";
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
}
$("log-search").addEventListener("input", renderLogs);
$("log-reset").onclick = function () {
  $<HTMLInputElement>("log-search").value = "";
  $("dd-log-method").dataset.value = "";
  $("dd-log-status").dataset.value = "";
  $("dd-log-event").dataset.value = "";
  setDropdownValue($("dd-log-method"), "", "All methods");
  setDropdownValue($("dd-log-status"), "", "All statuses");
  setDropdownValue($("dd-log-event"), "", "All events");
  renderLogs();
};
function downloadFile(name: string, text: string, type: string): void {
  const blob = new Blob([text], { type: type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () {
    URL.revokeObjectURL(url);
  }, 1000);
}
function stamp(): string {
  const d = new Date();
  function p(n: number): string {
    return String(n).padStart(2, "0");
  }
  return (
    "" +
    d.getFullYear() +
    p(d.getMonth() + 1) +
    p(d.getDate()) +
    "-" +
    p(d.getHours()) +
    p(d.getMinutes()) +
    p(d.getSeconds())
  );
}
function csvCell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (
    s.indexOf('"') >= 0 ||
    s.indexOf(",") >= 0 ||
    s.indexOf(String.fromCharCode(10)) >= 0 ||
    s.indexOf(String.fromCharCode(13)) >= 0
  ) {
    s = '"' + s.split('"').join('""') + '"';
  }
  return s;
}
$("log-export-csv").onclick = function () {
  const rows = filteredLogs();
  const lines = ["time,method,path,status,latency_ms,event,authed,kernel_status"];
  rows.forEach(function (r) {
    lines.push(
      [
        r.t,
        r.method,
        r.path,
        r.status,
        r.ms,
        r.event || "",
        r.authed ? "yes" : "no",
        r.kernel_status || "",
      ]
        .map(csvCell)
        .join(","),
    );
  });
  downloadFile(
    "kaggle-monitor-logs-" + stamp() + ".csv",
    lines.join(String.fromCharCode(13) + String.fromCharCode(10)),
    "text/csv;charset=utf-8",
  );
};
$("log-export-json").onclick = function () {
  downloadFile(
    "kaggle-monitor-logs-" + stamp() + ".json",
    JSON.stringify(filteredLogs(), null, 2),
    "application/json",
  );
};

/* kaggle kernel controls */
async function runAction(action: "start" | "stop" | "restart"): Promise<void> {
  if (actionPending) return;
  if (
    action === "stop" &&
    !confirm("Stop the Kaggle kernel now? Running requests will be cut off.")
  )
    return;
  if (
    action === "restart" &&
    !confirm(
      "Restart the Kaggle kernel? The current session is stopped, then a new one is started.",
    )
  )
    return;
  actionPending = true;
  const msg = $("kernel-action-msg");
  msg.className = "action-msg";
  msg.textContent =
    { start: "Starting…", stop: "Stopping…", restart: "Restarting…" }[action] ||
    "Working…";
  ["btn-start", "btn-restart", "btn-stop"].forEach(function (id) {
    $<HTMLButtonElement>(id).disabled = true;
  });
  try {
    const r = await fetch(base + "/api/kaggle/" + action, { method: "POST" });
    const d = await r.json().catch(function () {
      return {};
    });
    if (r.ok && d.ok) {
      msg.className = "action-msg ok";
      msg.textContent = d.message || action + " requested";
    } else {
      msg.className = "action-msg err";
      msg.textContent =
        d.message || d.error || "Action failed (HTTP " + r.status + ")";
    }
  } catch (e) {
    msg.className = "action-msg err";
    msg.textContent = "Action failed: " + (e as Error).message;
  }
  actionPending = false;
  setTimeout(refresh, 1500);
}
$("btn-start").onclick = function () {
  runAction("start");
};
$("btn-restart").onclick = function () {
  runAction("restart");
};
$("btn-stop").onclick = function () {
  runAction("stop");
};

/* status refresh */
async function refresh(): Promise<void> {
  if (refreshing) return;
  refreshing = true;
  try {
    const r = await fetch(base + "/api/status", { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const d: StatusPayload = await r.json();
    $("checked").textContent =
      "checked " + new Date(d.checked_at).toLocaleTimeString();
    if (d.endpoint?.url) $("endpoint-url").textContent = d.endpoint.url;
    apiKey = d.api_key || null;
    renderKey();

    const ks = ((d.kernel && d.kernel.status) || "unknown").toUpperCase();
    $("kernel-state").textContent = ks;
    const buildStatus = d.build_kernel?.status;
    const kernelMetaText = d.kernel?.failure_message
      ? d.kernel.failure_message
      : buildStatus
        ? "build: " + buildStatus
        : "";
    $("kernel-meta").textContent = kernelMetaText;
    $("kernel-meta").title = d.kernel
      ? (d.kernel.slug || "") +
        (d.kernel.failure_message ? " · " + d.kernel.failure_message : "") +
        (d.build_kernel ? " · build cache: " + d.build_kernel.status : "")
      : "";
    const busy = /RUNNING|QUEUED|STARTING|PENDING/i.test(ks);
    const startBtn = $<HTMLButtonElement>("btn-start");
    const stopBtn = $<HTMLButtonElement>("btn-stop");
    const restartBtn = $<HTMLButtonElement>("btn-restart");
    startBtn.hidden = busy;
    stopBtn.hidden = !busy;
    startBtn.disabled = actionPending;
    stopBtn.disabled = actionPending;
    restartBtn.disabled = actionPending;

    if (d.gpu_quota) {
      const q = d.gpu_quota;
      $("quota-big").textContent = q.remaining_hours.toFixed(2) + " h";
      $("quota-meta").textContent =
        "used " +
        q.used_hours.toFixed(2) +
        " / " +
        q.total_hours.toFixed(0) +
        " h this week";
      $("quota-meta").title =
        "refresh " + new Date(q.refresh_time).toLocaleString();
      const pct = q.total_seconds
        ? ((q.remaining_seconds || 0) / q.total_seconds) * 100
        : (q.remaining_hours / q.total_hours) * 100;
      $("quota-bar").style.width = Math.max(0, Math.min(100, pct)) + "%";
    } else {
      $("quota-big").textContent = "—";
      $("quota-meta").textContent = "";
      $("quota-meta").title = "";
      $("quota-bar").style.width = "0%";
    }

    if (d.model) {
      const meta = d.model.meta;
      const s = d.slots && d.slots[0];
      const slotState = s ? (s.is_processing ? "PROCESSING" : "idle") : "";
      $("model-big").textContent = (meta.n_ctx / 1024).toFixed(0) + "k ctx";
      $("model-id").textContent = d.model.id;
      $("model-meta").textContent = [
        (meta.n_params / 1e9).toFixed(1) + "B",
        meta.ftype,
        slotState,
      ]
        .filter(Boolean)
        .join(" · ");
      $("model-meta").title =
        d.model.id +
        " · " +
        (meta.n_params / 1e9).toFixed(1) +
        "B params · " +
        meta.ftype +
        (s
          ? " · slot " +
            (s.is_processing ? "PROCESSING task " + s.id_task : "idle") +
            " · prompt " +
            s.n_prompt_tokens +
            " tok (cache " +
            s.n_prompt_tokens_cache +
            ")" +
            " · decoded " +
            (s.n_decoded == null ? "—" : s.n_decoded)
          : "");
    } else {
      $("model-big").textContent = "—";
      $("model-meta").textContent = "";
      $("model-meta").title = "";
      if (d.model_id) $("model-id").textContent = d.model_id;
    }

    renderMetrics(d.metrics);
    renderProps(d.props);
    logRows = Array.isArray(d.recent_requests) ? d.recent_requests : [];
    renderLogs();
  } catch (e) {
    $("checked").textContent = "status fetch failed: " + (e as Error).message;
  } finally {
    refreshing = false;
  }
}
setupDropdowns();
initTheme();
renderLogs();
refresh();
setInterval(refresh, 15000);
document.addEventListener("visibilitychange", function () {
  if (!document.hidden) refresh();
});
window.addEventListener("focus", function () {
  refresh();
});
