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
  const prefix = normalizePrefix(env.MONITOR_PATH);
  if (prefix && !matchesPrefix(url.pathname, prefix)) {
    return new Response("Not found", { status: 404 });
  }
  if (env.MONITOR_ENABLED === "false") {
    return new Response("Not found", { status: 404 });
  }

  const path = stripPrefix(url.pathname, prefix);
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
