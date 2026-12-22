import type { Env } from "../types";
import { jget } from "../lib/http";
import { normalizeKernelStatus } from "../lib/kernel-status";
import {
  BUILD_KERNEL_SLUG,
  KAGGLE,
  KERNEL_SLUG,
  fetchKernelStatus,
} from "../lib/kaggle";

export async function statusJson(env: Env): Promise<Record<string, any>> {
  const [quota, kernel, buildKernel, health] = await Promise.all([
    jget(`${KAGGLE}/kernels/quota`, {
      Authorization: `Bearer ${env.KAGGLE_TOKEN}`,
    }),
    fetchKernelStatus(env),
    fetchKernelStatus(env, BUILD_KERNEL_SLUG),
    jget(`https://${env.ORIGIN_HOST}/health`),
  ]);

  let models: any = null;
  let slots: any = null;
  let metrics: any = null;
  let props: any = null;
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
      metrics = {
        unavailable: "server started without --metrics; enabled from next cold start",
      };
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
      slots = s.body.map((x: any) => ({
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
  const used = g ? g.timeUsed?.seconds || 0 : null;
  const total = g ? g.totalTimeAllowed?.seconds || 0 : null;

  const out: Record<string, any> = {
    checked_at: new Date().toISOString(),
    endpoint: {
      url: env.PUBLIC_URL || "",
      origin_health_status: health.status,
      origin_latency_ms: health.ms,
      up: health.status === 200,
    },
    kernel: {
      slug: `${env.KAGGLE_USERNAME}/${KERNEL_SLUG}`,
      status: normalizeKernelStatus(kernel.body?.status),
      failure_message: kernel.body?.failureMessage || "",
    },
    build_kernel: {
      slug: `${env.KAGGLE_USERNAME}/${BUILD_KERNEL_SLUG}`,
      status: normalizeKernelStatus(buildKernel.body?.status),
    },
    gpu_quota: g
      ? {
          used_seconds: used,
          total_seconds: total,
          remaining_seconds: total - used,
          used_hours: +(used / 3600).toFixed(2),
          total_hours: +(total / 3600).toFixed(2),
          remaining_hours: +((total - used) / 3600).toFixed(2),
          refresh_time: quota.body.quotaRefreshTime,
        }
      : null,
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
      const keys = list.keys
        .map((k) => k.name)
        .sort()
        .slice(-50)
        .reverse();
      const vals = await Promise.all(keys.map((k) => env.LOGS!.get(k, "json")));
      out.recent_requests = vals.filter(Boolean);
    } catch {}
  }
  return out;
}
