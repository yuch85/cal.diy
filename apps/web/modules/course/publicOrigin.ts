// The origin shown to people and agents in links we print. Behind a reverse
// proxy the request URL carries the internal bind address, and the Host header
// is client-controlled, so neither is trusted when a public URL is configured.
// A configured URL always wins; the request origin is only the fallback.
export function publicOrigin(
  requestUrl: string,
  configured: string | undefined = process.env.NEXT_PUBLIC_WEBAPP_URL
): string {
  const raw = (configured ?? "").trim();
  if (raw) {
    try {
      const u = new URL(/^https?:\/\//.test(raw) ? raw : `https://${raw}`);
      if (u.protocol === "http:" || u.protocol === "https:") return u.origin;
    } catch {
      // fall through to the request origin
    }
  }
  return new URL(requestUrl).origin;
}
