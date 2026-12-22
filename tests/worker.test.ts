import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import worker from "../dist/worker.js";
import { normalizeKernelStatus } from "../src/lib/kernel-status";

const originalFetch = globalThis.fetch;

function requestUrl(input) {
  return typeof input === "string" || input instanceof URL ? String(input) : input.url;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const baseEnv = {
  ORIGIN_HOST: "origin.test",
  PUBLIC_HOST: "api.test",
  MONITOR_HOST: "monitor.test",
  PUBLIC_URL: "https://api.test/v1",
  KAGGLE_USERNAME: "user",
  KAGGLE_TOKEN: "kaggle-token",
  API_KEY: "sk-test",
  TUNNEL_TOKEN: "tunnel-token",
  MONITOR_ENABLED: "true",
  WEBUI_ENABLED: "true",
};

const ctx = { waitUntil() {} };

test("monitor page includes the redesigned layout and no settings UI", async () => {
  const res = await worker.fetch(
    new Request("https://monitor.test/"),
    baseEnv,
    ctx,
  );
  assert.equal(res.status, 200);
  const html = await res.text();

  assert.match(html, /DM Sans/);
  assert.match(html, /endpoint-copy/);
  assert.doesNotMatch(html, /view-settings|toggle-monitor|toggle-webui|api\/settings/);
  assert.doesNotMatch(html, /id="(?:kernel|quota|model)-detail"/);
  assert.match(html, /id="kernel-meta"/);
  assert.match(html, /id="quota-meta"/);
  assert.match(html, /id="model-meta"/);
  assert.match(html, /id="btn-restart"/);
  assert.ok(html.indexOf('id="btn-start"') < html.indexOf('id="btn-restart"'));
  assert.ok(html.indexOf('id="btn-stop"') < html.indexOf('id="btn-restart"'));
  assert.doesNotMatch(html, /<select\b/);
  assert.doesNotMatch(html, /Kaggle session cap 12h/);
  assert.match(html, /class="theme-switch"/);
  assert.match(html, /id="theme-toggle"/);
  assert.match(html, /id="theme-menu-trigger"/);
  assert.match(html, /id="dd-theme"/);
  assert.match(html, /github\.com\/itsROVOID\/Kaggle-LLM-Endpoint/);
  assert.match(html, /id="sidebar-close"/);
  assert.match(html, /id="mobile-title"/);
  assert.match(html, /class="data-grid" id="metrics-grid"/);
  assert.match(html, /class="data-grid" id="props-detail"/);
  assert.match(html, /@keyframes viewIn/);
  assert.ok(html.indexOf('class="stats"') < html.indexOf('id="endpoint-url"'));
  assert.match(html, /class="server-grid"[\s\S]*metrics-grid[\s\S]*props-detail/);
  assert.match(html, /@media \(max-width:640px\)[\s\S]*\.stats\{grid-template-columns:repeat\(2/);
  assert.match(html, /@media \(max-width:640px\)[\s\S]*\.stats > \.card:last-child\{grid-column:1\/-1\}/);
  assert.match(html, /\.icon-btn\.side-toggle\{[\s\S]*?background:transparent;border:none/);
  assert.match(html, /\.app\.collapsed \.navitem\{width:40px;height:40px/);
  assert.match(html, /::selection\{/);
  assert.match(html, /--focus:#55555b/);
  assert.match(html, /<link rel="icon" href="\/favicon\.ico" sizes="any">/);
  assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg">/);
});

test("monitor host serves the KLE favicon", async () => {
  const svg = await worker.fetch(
    new Request("https://monitor.test/favicon.svg"),
    baseEnv,
    ctx,
  );
  assert.equal(svg.status, 200);
  assert.match(svg.headers.get("content-type") || "", /image\/svg\+xml/);
  assert.match(await svg.text(), /KLE — Kaggle LLM Endpoint/);

  const ico = await worker.fetch(
    new Request("https://monitor.test/favicon.ico"),
    baseEnv,
    ctx,
  );
  assert.equal(ico.status, 200);
  assert.equal(ico.headers.get("content-type"), "image/x-icon");
  const bytes = new Uint8Array(await ico.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 4)], [0, 0, 1, 0]);
});

test("MONITOR_PATH still serves favicon at root and under the prefix", async () => {
  const env = { ...baseEnv, MONITOR_PATH: "/secret" };
  const root = await worker.fetch(
    new Request("https://monitor.test/favicon.ico"),
    env,
    ctx,
  );
  assert.equal(root.status, 200);
  const prefixed = await worker.fetch(
    new Request("https://monitor.test/secret/favicon.svg"),
    env,
    ctx,
  );
  assert.equal(prefixed.status, 200);
  const page = await worker.fetch(
    new Request("https://monitor.test/"),
    env,
    ctx,
  );
  assert.equal(page.status, 404);
});

test("endpoint host serves favicon without waking or proxying upstream", async () => {
  const calls: string[] = [];
  globalThis.fetch = async (input) => {
    calls.push(requestUrl(input));
    throw new Error("favicon must not reach the origin");
  };
  for (const url of [
    "https://api.test/favicon.ico",
    "https://api.test/favicon.svg",
    "https://api.test/secret/favicon.ico",
  ]) {
    const env = { ...baseEnv, PUBLIC_PATH: "/secret" };
    const res = await worker.fetch(new Request(url), env, ctx);
    assert.equal(res.status, 200, url);
  }
  assert.equal(calls.length, 0);
});

test("settings endpoint is removed", async () => {
  const res = await worker.fetch(
    new Request("https://monitor.test/api/settings", {
      method: "POST",
      headers: { Authorization: "Bearer sk-test" },
      body: JSON.stringify({ monitor_enabled: false }),
    }),
    baseEnv,
    ctx,
  );
  assert.equal(res.status, 404);
});

test("MONITOR_ENABLED=false disables the monitor host", async () => {
  const res = await worker.fetch(
    new Request("https://monitor.test/"),
    { ...baseEnv, MONITOR_ENABLED: "false" },
    ctx,
  );
  assert.equal(res.status, 404);
});

test("WEBUI_ENABLED=false only serves API paths", async () => {
  const calls = [];
  globalThis.fetch = async (input) => {
    calls.push(requestUrl(input));
    return new Response(JSON.stringify({ data: [{ id: "m" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const env = { ...baseEnv, WEBUI_ENABLED: "false" };

  const ui = await worker.fetch(new Request("https://api.test/"), env, ctx);
  assert.equal(ui.status, 404);
  assert.equal(calls.length, 0);

  const api = await worker.fetch(
    new Request("https://api.test/v1/models"),
    env,
    ctx,
  );
  assert.equal(api.status, 200);
  assert.equal(calls[0], "https://origin.test/v1/models");
});

test("PUBLIC_PATH gates the endpoint host", async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ data: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  const env = { ...baseEnv, PUBLIC_PATH: "/secret/" };

  const hidden = await worker.fetch(
    new Request("https://api.test/v1/models"),
    env,
    ctx,
  );
  assert.equal(hidden.status, 404);

  const visible = await worker.fetch(
    new Request("https://api.test/secret/v1/models"),
    env,
    ctx,
  );
  assert.equal(visible.status, 200);
});

test("non-stream chat completions are aggregated", async () => {
  const sse = [
    'data: {"id":"chatcmpl-1","model":"m","created":1,"choices":[{"delta":{"content":"hi"}}]}\n\n',
    'data: {"id":"chatcmpl-1","choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
    "data: [DONE]\n\n",
  ].join("");

  globalThis.fetch = async (input) => {
    const url = requestUrl(input);
    if (url.endsWith("/health")) return new Response("ok", { status: 200 });
    if (url.endsWith("/slots")) return Response.json([]);
    if (url.includes("/v1/chat/completions")) {
      return new Response(sse, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  const res = await worker.fetch(
    new Request("https://api.test/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: "Bearer sk-test",
      },
      body: JSON.stringify({ model: "m", messages: [], stream: false }),
    }),
    baseEnv,
    ctx,
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.choices[0].message.content, "hi");
  assert.equal(data.choices[0].finish_reason, "stop");
});

test("status API omits settings and reports merged status data", async () => {
  globalThis.fetch = async (input) => {
    const url = requestUrl(input);
    if (url.includes("/kernels/quota")) {
      return Response.json({
        gpuQuota: {
          timeUsed: { seconds: 3600 },
          totalTimeAllowed: { seconds: 108000 },
        },
        quotaRefreshTime: "2026-12-22T00:00:00Z",
      });
    }
    if (url.includes("kernelSlug=loyal-6gb-server")) {
      return Response.json({ status: "complete" });
    }
    if (url.includes("kernelSlug=loyal-build-cache")) {
      return Response.json({ status: "complete" });
    }
    if (url === "https://origin.test/health") {
      return Response.json({ status: "ok" });
    }
    if (url === "https://origin.test/v1/models") {
      return Response.json({
        data: [
          {
            id: "test-model",
            meta: { n_ctx: 262144, n_params: 26900000000, ftype: "Q8_0" },
          },
        ],
      });
    }
    if (url === "https://origin.test/slots") {
      return Response.json([
        {
          is_processing: false,
          id_task: null,
          n_prompt_tokens: 0,
          n_prompt_tokens_cache: 0,
          next_token: [{ n_decoded: 0 }],
        },
      ]);
    }
    if (url === "https://origin.test/metrics") {
      return new Response("llamacpp:prompt_tokens_total 12\n", { status: 200 });
    }
    if (url === "https://origin.test/props") {
      return Response.json({
        total_slots: 1,
        model_path: "test-model.gguf",
        build_info: "b1",
        chat_template: "{{ prompt }}",
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  const res = await worker.fetch(
    new Request("https://monitor.test/api/status"),
    baseEnv,
    ctx,
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal("settings" in data, false);
  assert.equal(data.endpoint.url, "https://api.test/v1");
  assert.equal(data.model.id, "test-model");
  assert.equal(data.metrics.prompt_tokens_total, 12);
  assert.equal(data.props.total_slots, 1);
  assert.equal(data.api_key, null);
});

test("status API normalizes cancelAcknowledged kernel state", async () => {
  globalThis.fetch = async (input) => {
    const url = requestUrl(input);
    if (url.includes("/kernels/quota")) {
      return Response.json({});
    }
    if (url.includes("kernelSlug=loyal-6gb-server")) {
      return Response.json({ status: "cancelAcknowledged" });
    }
    if (url.includes("kernelSlug=loyal-build-cache")) {
      return Response.json({ status: "cancelAcknowledged" });
    }
    if (url === "https://origin.test/health") {
      return new Response("tunnel down", { status: 530 });
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  const res = await worker.fetch(
    new Request("https://monitor.test/api/status"),
    baseEnv,
    ctx,
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.kernel.status, "stopped");
  assert.equal(data.build_kernel.status, "stopped");
});

test("start action normalizes raw Kaggle status in its message", async () => {
  globalThis.fetch = async (input, init) => {
    const url = requestUrl(input);
    if (url.includes("/kernels/push") && init?.method === "POST") {
      return Response.json({ status: "cancelAcknowledged" });
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  const res = await worker.fetch(
    new Request("https://monitor.test/api/kaggle/start", { method: "POST" }),
    baseEnv,
    ctx,
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.match(data.message, /Start requested \(stopped\)/);
});

test("README stays in sync with the TypeScript layout", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const pkg = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.match(readme, /scripts\/setup\.ts/);
  assert.match(readme, /npm run setup/);
  assert.equal(typeof pkg.scripts?.setup, "string");
  assert.doesNotMatch(
    readme,
    /scripts\/setup\.py|src\/serving_template\.py|src\/autostart-worker\.js|src\/monitor-worker\.js/,
  );
});

test("normalizeKernelStatus maps cancelled Kaggle states", () => {
  assert.equal(normalizeKernelStatus("cancelAcknowledged"), "stopped");
  assert.equal(normalizeKernelStatus("CANCEL_ACKNOWLEDGED"), "stopped");
  assert.equal(normalizeKernelStatus("  cancel acknowledged  "), "stopped");
  assert.equal(normalizeKernelStatus("canceled"), "stopped");
  assert.equal(normalizeKernelStatus("cancelRequested"), "stopping");
  assert.equal(normalizeKernelStatus("cancelling"), "stopping");
  assert.equal(normalizeKernelStatus("stopped"), "stopped");
  assert.equal(normalizeKernelStatus("running"), "running");
  assert.equal(normalizeKernelStatus("queued"), "queued");
  assert.equal(normalizeKernelStatus("error"), "error");
  assert.equal(normalizeKernelStatus("complete"), "complete");
  assert.equal(normalizeKernelStatus(""), "unknown");
  assert.equal(normalizeKernelStatus(null), "unknown");
  assert.equal(normalizeKernelStatus(42), "unknown");
});

test("cold endpoint requests return the 503 contract and start the kernel", async () => {
  const pending = [];
  const testCtx = {
    waitUntil(promise) {
      pending.push(promise);
    },
  };
  let pushed = false;
  globalThis.fetch = async (input, init) => {
    const url = requestUrl(input);
    if (url === "https://origin.test/v1/models") {
      return new Response("tunnel down", { status: 530 });
    }
    if (url.includes("/kernels/status")) {
      return Response.json({ status: "complete" });
    }
    if (url.includes("/kernels/push") && init?.method === "POST") {
      pushed = true;
      const body = JSON.parse(init.body);
      assert.match(body.text, /sk-test/);
      return Response.json({ status: "queued" });
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  const res = await worker.fetch(
    new Request("https://api.test/v1/models", {
      headers: { Authorization: "Bearer sk-test" },
    }),
    baseEnv,
    testCtx,
  );
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("Retry-After"), "60");
  const data = await res.json();
  assert.equal(data.error.type, "server_starting");
  assert.equal(data.error.kernel_status, "starting");
  await Promise.all(pending);
  assert.equal(pushed, true);
});
