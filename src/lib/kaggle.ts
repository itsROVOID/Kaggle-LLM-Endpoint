import type { Env } from "../types";
import { jget } from "./http";
import { normalizeKernelStatus } from "./kernel-status";
import { renderServingScript } from "./script";

export const KAGGLE = "https://www.kaggle.com/api/v1";
export const KERNEL_SLUG = "loyal-6gb-server";
export const BUILD_KERNEL_SLUG = "loyal-build-cache";

export interface KernelActionResult {
  ok: boolean;
  status: number;
  message: string;
}

export function fetchKernelStatus(
  env: Env,
  slug = KERNEL_SLUG,
  timeout = 12000,
) {
  return jget(
    `${KAGGLE}/kernels/status?userName=${encodeURIComponent(env.KAGGLE_USERNAME)}&kernelSlug=${encodeURIComponent(slug)}`,
    { Authorization: `Bearer ${env.KAGGLE_TOKEN}` },
    timeout,
  );
}

export async function pushKernel(env: Env): Promise<KernelActionResult> {
  if (!env.TUNNEL_TOKEN) {
    return {
      ok: false,
      status: 500,
      message:
        "Start/restart needs TUNNEL_TOKEN on the Worker. Redeploy with scripts/setup.ts.",
    };
  }
  try {
    const script = renderServingScript(env);
    const r = await fetch(`${KAGGLE}/kernels/push`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.KAGGLE_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        slug: `${env.KAGGLE_USERNAME}/${KERNEL_SLUG}`,
        newTitle: KERNEL_SLUG,
        text: script,
        language: "python",
        kernelType: "script",
        isPrivate: true,
        enableGpu: true,
        enableInternet: true,
        machineShape: "NvidiaTeslaT4",
        datasetDataSources: [`${env.KAGGLE_USERNAME}/loyal-cache`],
      }),
      signal: AbortSignal.timeout(30000),
    });
    const text = await r.text();
    let body: any = null;
    try {
      body = JSON.parse(text);
    } catch {}
    if (r.ok) {
      const st = normalizeKernelStatus(
        body?.status || body?.kernel?.status || "pushed",
      );
      return {
        ok: true,
        status: 200,
        message: `Start requested (${st}). The kernel is booting.`,
      };
    }
    const detail =
      body?.message || body?.error || text.slice(0, 300) || `HTTP ${r.status}`;
    return {
      ok: false,
      status: r.status,
      message: `Kaggle rejected start: ${detail}`,
    };
  } catch (e) {
    return { ok: false, status: 502, message: `Start failed: ${e}` };
  }
}

export async function deleteKernel(env: Env): Promise<KernelActionResult> {
  try {
    const r = await fetch(
      `${KAGGLE}/kernels/${encodeURIComponent(env.KAGGLE_USERNAME)}/${KERNEL_SLUG}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${env.KAGGLE_TOKEN}` },
        signal: AbortSignal.timeout(30000),
      },
    );
    const text = await r.text();
    let body: any = null;
    try {
      body = JSON.parse(text);
    } catch {}
    if (r.ok) {
      return {
        ok: true,
        status: 200,
        message: "Stop requested. Kernel session deleted.",
      };
    }
    const detail =
      body?.message || body?.error || text.slice(0, 300) || `HTTP ${r.status}`;
    return {
      ok: false,
      status: r.status,
      message: `Kaggle rejected stop: ${detail}`,
    };
  } catch (e) {
    return { ok: false, status: 502, message: `Stop failed: ${e}` };
  }
}

export async function kernelStatusText(env: Env): Promise<string> {
  const r = await fetchKernelStatus(env);
  return normalizeKernelStatus(r.body?.status);
}

export async function restartKernel(env: Env): Promise<KernelActionResult> {
  const stop = await deleteKernel(env);
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const st = await kernelStatusText(env);
    if (!/RUNNING|QUEUED|PENDING|STARTING/i.test(st)) break;
  }
  const start = await pushKernel(env);
  return {
    ok: start.ok,
    status: start.ok ? 200 : start.status,
    message: start.ok
      ? `${stop.ok ? "Old session stopped. " : ""}${start.message}`
      : start.message,
  };
}
