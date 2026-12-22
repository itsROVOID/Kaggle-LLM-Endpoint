import servingRuntime from "virtual:serving-runtime";
import { wrapRuntimeForKaggle } from "../kaggle/python-shim";

export function buildServingScript(options: {
  apiKey: string;
  tunnelToken: string;
  idleSeconds: number;
}): string {
  return wrapRuntimeForKaggle(servingRuntime, {
    filename: "serving-runtime.mjs",
    env: {
      KAGGLE_API_KEY: options.apiKey,
      KAGGLE_TUNNEL_TOKEN: options.tunnelToken,
      KAGGLE_IDLE_SECONDS: String(options.idleSeconds),
    },
  });
}
