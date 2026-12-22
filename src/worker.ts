import type { Env, ExecutionContext } from "./types";
import { handleEndpoint } from "./endpoint/proxy";
import { handleMonitor } from "./monitor/router";
import { matchesPrefix, normalizePrefix } from "./lib/paths";

function isMonitorRequest(url: URL, env: Env): boolean {
  if (env.MONITOR_HOST) {
    return url.hostname === env.MONITOR_HOST;
  }
  const prefix = normalizePrefix(env.MONITOR_PATH);
  return prefix !== "" && matchesPrefix(url.pathname, prefix);
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    if (isMonitorRequest(url, env)) {
      return handleMonitor(request, env);
    }
    return handleEndpoint(request, env, ctx);
  },
};
