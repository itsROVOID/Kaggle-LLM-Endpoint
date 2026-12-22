import faviconSvg from "virtual:favicon-svg";
import faviconIcoBase64 from "virtual:favicon-ico-b64";

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const faviconIco = decodeBase64(faviconIcoBase64);
const CACHE_CONTROL = "public, max-age=86400";

export function faviconResponse(path: string): Response | null {
  if (path === "/favicon.svg") {
    return new Response(faviconSvg, {
      headers: {
        "content-type": "image/svg+xml; charset=utf-8",
        "cache-control": CACHE_CONTROL,
      },
    });
  }
  if (path === "/favicon.ico") {
    return new Response(faviconIco, {
      headers: {
        "content-type": "image/x-icon",
        "cache-control": CACHE_CONTROL,
      },
    });
  }
  return null;
}
