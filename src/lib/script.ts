import type { Env } from "../types";
import { buildServingScript } from "../serving/kernel";

export function renderServingScript(
  env: Pick<Env, "API_KEY" | "TUNNEL_TOKEN">,
): string {
  return buildServingScript({
    apiKey: env.API_KEY || "",
    tunnelToken: env.TUNNEL_TOKEN || "",
    idleSeconds: 1800,
  });
}
