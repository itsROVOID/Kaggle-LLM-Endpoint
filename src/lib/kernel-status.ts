const STOPPED_STATUSES = new Set(["cancelacknowledged", "cancelled", "canceled"]);
const STOPPING_STATUSES = new Set(["cancelrequested", "cancelling", "canceling"]);

function statusKey(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

export function normalizeKernelStatus(value: unknown): string {
  if (typeof value !== "string") return "unknown";
  const raw = value.trim();
  const key = statusKey(raw);
  if (!key) return "unknown";
  if (STOPPED_STATUSES.has(key)) return "stopped";
  if (STOPPING_STATUSES.has(key)) return "stopping";
  return raw;
}
