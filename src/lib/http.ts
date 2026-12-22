export interface JGetResult {
  status: number;
  body: any;
  ms: number;
  error?: string;
}

export async function jget(
  url: string,
  headers: Record<string, string> = {},
  timeout = 12000,
): Promise<JGetResult> {
  const t0 = Date.now();
  try {
    const r = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(timeout),
    });
    const text = await r.text();
    let body: any = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    return { status: r.status, body, ms: Date.now() - t0 };
  } catch (e) {
    return { status: 0, body: null, ms: Date.now() - t0, error: String(e) };
  }
}

export function jsonResponse(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export function htmlResponse(body: string): Response {
  return new Response(body, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
