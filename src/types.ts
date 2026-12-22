export interface KVNamespaceLike {
  get(key: string, type?: "text" | "json"): Promise<unknown>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void>;
  list(options?: {
    prefix?: string;
    limit?: number;
  }): Promise<{ keys: Array<{ name: string }> }>;
}

export interface Env {
  ORIGIN_HOST: string;
  PUBLIC_URL?: string;
  PUBLIC_HOST?: string;
  MONITOR_HOST?: string;
  PUBLIC_PATH?: string;
  MONITOR_PATH?: string;
  KAGGLE_USERNAME: string;
  KAGGLE_TOKEN: string;
  API_KEY: string;
  TUNNEL_TOKEN?: string;
  MONITOR_ENABLED?: string;
  WEBUI_ENABLED?: string;
  LOGS?: KVNamespaceLike;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface RequestLogEntry {
  t: string;
  method: string;
  path: string;
  status: number;
  ms: number;
  authed: boolean;
  event?: string;
  kernel_status?: string;
}

export interface KernelActionResult {
  ok: boolean;
  status: number;
  message: string;
}
