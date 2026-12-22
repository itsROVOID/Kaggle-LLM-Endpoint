export function normalizePrefix(value?: string): string {
  const trimmed = (value || "").replace(/^\/+|\/+$/g, "");
  return trimmed ? `/${trimmed}` : "";
}

export function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function stripPrefix(pathname: string, prefix: string): string {
  if (!prefix) return pathname;
  return pathname.slice(prefix.length) || "/";
}
