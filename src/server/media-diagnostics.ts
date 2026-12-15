// @effect-diagnostics globalConsole:off globalDate:off nodeBuiltinImport:off -- Core module in plain Node code, outside the Effect runtime. Its media lines print from Core's Node request and resolver callbacks; couch.log keeps Core's stdout as printed (app/main.ts).
import { Predicate } from "effect";
import { createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";

// Per-run fingerprints compare request context without recording header values or IPs.
const key = randomBytes(32);
const fingerprint = (value: string | null) =>
  value ? createHmac("sha256", key).update(value).digest("hex").slice(0, 12) : null;
const googlevideoClients = new Set([
  "WEB",
  "WEB_EMBEDDED_PLAYER",
  "WEB_REMIX",
  "WEB_CREATOR",
  "ANDROID",
  "ANDROID_VR",
  "IOS",
  "VISIONOS",
  "MWEB",
  "TVHTML5",
  "TVHTML5_SIMPLY",
]);

export function mediaAddress(source: string) {
  const url = URL.parse(source);
  if (!url) return { host: "unknown" };
  const expires = Number(url.searchParams.get("expire"));
  const ip = url.searchParams.get("ip");
  const hostFamily = isIP(url.hostname.replace(/^\[|\]$/g, ""));
  const client = url.searchParams.get("c");
  return {
    host: hostFamily ? `IPv${hostFamily}` : url.hostname,
    itag: /^\d{1,5}$/.test(url.searchParams.get("itag") ?? "")
      ? url.searchParams.get("itag")
      : null,
    client:
      (url.hostname === "googlevideo.com" || url.hostname.endsWith(".googlevideo.com")) &&
      client &&
      googlevideoClients.has(client)
        ? client
        : null,
    expiresInSeconds:
      Number.isSafeInteger(expires) && expires > 0 ? Math.round(expires - Date.now() / 1000) : null,
    ipFamily: ip ? isIP(ip) : 0,
    ip: fingerprint(ip),
    n: url.searchParams.has("n"),
    pot: url.searchParams.has("pot"),
  };
}

export function mediaHeaders(value: unknown) {
  const entries = Predicate.isObject(value)
    ? Object.entries(value)
        .filter((pair): pair is [string, string] => typeof pair[1] === "string")
        .map(([name, field]) => [name.toLowerCase(), field])
    : [];
  const fields = Object.fromEntries(entries);
  const ua = fields["user-agent"] ?? "";
  const agent = /\b(Chrome|Chromium|Firefox|Version)\//.exec(ua)?.[1];
  return {
    agent:
      agent === "Version" ? "Safari" : (agent ?? (ua === "Couch" ? "Couch" : ua ? "other" : null)),
    platform: /Windows|Android|iPhone|iPad|Macintosh|Linux/.exec(ua)?.[0] ?? null,
    // Even Referer and Origin can carry credentials. Compare, never print their values.
    context: Object.fromEntries(
      ["user-agent", "referer", "origin", "accept", "accept-language", "sec-fetch-mode"].map(
        (name) => [name, fingerprint(fields[name] ?? null)],
      ),
    ),
    cookie: !!fields.cookie,
    authorization: !!fields.authorization,
    encoding:
      fields["accept-encoding"] === "identity"
        ? "identity"
        : fields["accept-encoding"]
          ? "other"
          : null,
  };
}

export function logMediaDiagnostic(event: string, attempt: string | undefined, detail: object) {
  console.log(
    `${new Date().toISOString()} media ${event} ${attempt?.slice(0, 8) ?? "unknown"} ${JSON.stringify(detail)}`,
  );
}
