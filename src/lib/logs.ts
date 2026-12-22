import type { Env, ExecutionContext, RequestLogEntry } from "../types";

export function logRequest(
  env: Env,
  ctx: ExecutionContext,
  entry: RequestLogEntry,
): void {
  if (!env.LOGS) return;
  const key =
    "req:" +
    String(Date.now()).padStart(14, "0") +
    ":" +
    Math.random().toString(36).slice(2, 8);
  ctx.waitUntil(
    env.LOGS.put(key, JSON.stringify(entry), { expirationTtl: 604800 }).catch(
      () => {},
    ),
  );
}
