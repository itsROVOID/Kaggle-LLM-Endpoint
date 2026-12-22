import type { Env, ExecutionContext } from "../types";
import { aggregateChat, keepaliveJson } from "../lib/chat";
import { pushKernel, kernelStatusText } from "../lib/kaggle";
import { logRequest } from "../lib/logs";
import { matchesPrefix, normalizePrefix, stripPrefix } from "../lib/paths";
import { faviconResponse } from "../ui/favicon";

const SERVABLE_API_PATH_RE =
  /^\/(v1\/|completion|chat|embeddings|tokenize|health|props|slots|metrics)/;
const LOGGED_API_PATH_RE = /^\/(v1\/|completion|chat|embeddings|tokenize)/;
const NOT_RUNNING_RE = /RUNNING|QUEUED/i;

let lastTrigger = 0;

export async function handleEndpoint(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const t0 = Date.now();
  const url = new URL(request.url);
  const prefix = normalizePrefix(env.PUBLIC_PATH);
  const prefixed = prefix !== "" && matchesPrefix(url.pathname, prefix);
  const path = prefixed ? stripPrefix(url.pathname, prefix) : url.pathname;
  const favicon = faviconResponse(path);
  if (favicon) return favicon;
  if (prefix && !prefixed) {
    return new Response("Not found", { status: 404 });
  }
  const auth = request.headers.get("Authorization") || "";
  const authed = auth === `Bearer ${env.API_KEY}`;

  try {
    // WEBUI_ENABLED is a deploy-time binding: only API paths are served
    // when it is "false"; everything else 404s.
    const isApi = SERVABLE_API_PATH_RE.test(path);
    if (!isApi && env.WEBUI_ENABLED === "false") {
      return new Response("Not found", { status: 404 });
    }

    // Non-stream chat: force upstream streaming + aggregate (524 fix).
    let aggregate = false;
    let originReq: Request | null = null;
    if (request.method === "POST" && path === "/v1/chat/completions") {
      try {
        const body = (await request.clone().json()) as Record<string, any>;
        if (!body.stream) {
          aggregate = true;
          body.stream = true;
          body.stream_options = {
            ...(body.stream_options || {}),
            include_usage: true,
          };
          originReq = new Request(
            `https://${env.ORIGIN_HOST}${path}${url.search}`,
            {
              method: "POST",
              headers: request.headers,
              body: JSON.stringify(body),
            },
          );
        }
      } catch {}
    }

    if (aggregate && originReq) {
      const aggregatedOriginReq = originReq;
      // Return the keepalive stream immediately: waiting for origin
      // response headers (queued behind a busy slot / long prompt
      // processing) is what triggered Cloudflare 524s. Quick health
      // check first so cold starts still get the proper 503 contract.
      let warm = false;
      try {
        const h = await fetch(`https://${env.ORIGIN_HOST}/health`, {
          signal: AbortSignal.timeout(5000),
        });
        warm = h.status !== 530 && h.status !== 502;
      } catch {}
      if (warm) {
        logRequest(env, ctx, {
          t: new Date().toISOString(),
          method: request.method,
          path,
          status: 200,
          ms: Date.now() - t0,
          authed,
          event: "aggregated",
        });
        return keepaliveJson(
          (async () => {
            // Single slot: if a generation is running, llama-server holds
            // our request without sending bytes and Cloudflare 524s the
            // origin fetch after ~100s. Wait for the slot to free up
            // first (client is kept alive by whitespace keepalives).
            for (let i = 0; i < 150; i++) {
              try {
                const sr = await fetch(`https://${env.ORIGIN_HOST}/slots`, {
                  headers: { Authorization: `Bearer ${env.API_KEY}` },
                  signal: AbortSignal.timeout(10000),
                });
                const slots = await sr.json().catch(() => []);
                if (!slots.some((x: any) => x.is_processing)) break;
              } catch {
                break;
              }
              await new Promise((r) => setTimeout(r, 10000));
            }
            const r = await fetch(aggregatedOriginReq);
            if (!r.ok) {
              const t = await r.text().catch(() => "");
              return {
                error: {
                  message: t.slice(0, 500) || `origin HTTP ${r.status}`,
                  type: "origin_error",
                  status: r.status,
                },
              };
            }
            return aggregateChat(r);
          })(),
        );
      }
      // Cold: fall through to the normal proxy/wake logic below.
      originReq = new Request(
        `https://${env.ORIGIN_HOST}${path}${url.search}`,
        request,
      );
    }

    if (!originReq) {
      originReq = new Request(
        `https://${env.ORIGIN_HOST}${path}${url.search}`,
        request,
      );
    }
    const resp = await fetch(originReq); // no timeout: non-streaming generations take minutes; tunnel-down returns 530 quickly
    if (resp.status !== 530 && resp.status !== 502) {
      // 503 from llama-server = busy/loading, pass through.
      if (LOGGED_API_PATH_RE.test(path)) {
        logRequest(env, ctx, {
          t: new Date().toISOString(),
          method: request.method,
          path,
          status: resp.status,
          ms: Date.now() - t0,
          authed,
        });
      }
      return resp;
    }
    // Tunnel down (530) or origin unreachable: fall through to wake logic.
    if (!authed) return resp;
  } catch (e) {
    if (!authed) {
      return new Response(JSON.stringify({ error: "unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  // Cold path: make sure a kernel is starting, then tell client to retry.
  const now = Date.now();
  let status = "unknown";
  if (now - lastTrigger > 120000) {
    status = await kernelStatusText(env);
    if (!NOT_RUNNING_RE.test(status)) {
      lastTrigger = now;
      ctx.waitUntil(pushKernel(env));
      status = "starting";
    }
  } else {
    status = "starting";
  }
  logRequest(env, ctx, {
    t: new Date().toISOString(),
    method: request.method,
    path,
    status: 503,
    ms: Date.now() - t0,
    authed,
    event: "cold_start",
    kernel_status: status,
  });
  return new Response(
    JSON.stringify({
      error: {
        message: "Model server is starting on Kaggle. Retry in 60 seconds.",
        type: "server_starting",
        kernel_status: status,
      },
    }),
    {
      status: 503,
      headers: { "Content-Type": "application/json", "Retry-After": "60" },
    },
  );
}
