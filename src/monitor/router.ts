import type { Env, KernelActionResult } from "../types";
import { htmlResponse, jsonResponse } from "../lib/http";
import {
  deleteKernel,
  pushKernel,
  restartKernel,
} from "../lib/kaggle";
import { matchesPrefix, normalizePrefix, stripPrefix } from "../lib/paths";
import { statusJson } from "./status";
import { renderUiPage } from "../ui/page";
import { faviconResponse } from "../ui/favicon";

function actionResponse(res: KernelActionResult): Response {
  return jsonResponse(
    res,
    res.ok ? 200 : res.status >= 400 && res.status < 600 ? res.status : 502,
  );
}

export async function handleMonitor(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);
  if (env.MONITOR_ENABLED === "false") {
    return new Response("Not found", { status: 404 });
  }
  const prefix = normalizePrefix(env.MONITOR_PATH);
  const prefixed = prefix !== "" && matchesPrefix(url.pathname, prefix);
  const path = prefixed ? stripPrefix(url.pathname, prefix) : url.pathname;
  const favicon = faviconResponse(path);
  if (favicon) return favicon;
  if (prefix && !prefixed) {
    return new Response("Not found", { status: 404 });
  }
  if (path === "/api/status") {
    return jsonResponse(await statusJson(env));
  }
  if (path === "/api/kaggle/start" && request.method === "POST") {
    return actionResponse(await pushKernel(env));
  }
  if (path === "/api/kaggle/stop" && request.method === "POST") {
    return actionResponse(await deleteKernel(env));
  }
  if (path === "/api/kaggle/restart" && request.method === "POST") {
    return actionResponse(await restartKernel(env));
  }
  if (path === "/" || path === "") {
    return htmlResponse(renderUiPage());
  }
  return new Response("Not found", { status: 404 });
}
