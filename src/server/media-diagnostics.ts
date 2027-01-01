import { createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";

import { Predicate } from "effect";

import { logLine } from "./log";

const key = randomBytes(32);
const fingerprint = (value: string | null) =>
  value
    ? createHmac("sha256", key).update(value).digest("hex").slice(0, 12)
    : null;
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
  const hostFamily = isIP(url.hostname.replace(/^\[|\]$/gu, ""));
  const client = url.searchParams.get("c");
  return {
    host: hostFamily ? `IPv${hostFamily}` : url.hostname,
    itag: /^\d{1,5}$/u.test(url.searchParams.get("itag") ?? "")
      ? url.searchParams.get("itag")
      : null,
    client:
      (url.hostname === "googlevideo.com" ||
        url.hostname.endsWith(".googlevideo.com")) &&
      client &&
      googlevideoClients.has(client)
        ? client
        : null,
    expiresInSeconds:
      Number.isSafeInteger(expires) && expires > 0
        ? Math.round(expires - Date.now() / 1000)
        : null,
    ipFamily: ip ? isIP(ip) : 0,
    ip: fingerprint(ip),
    n: url.searchParams.has("n"),
    pot: url.searchParams.has("pot"),
  };
}

export function mediaHeaders(value: unknown) {
  const fields = new Map(
    (Predicate.isObject(value) ? Object.entries(value) : []).flatMap(
      ([name, field]) =>
        typeof field === "string" ? [[name.toLowerCase(), field]] : []
    )
  );
  const ua = fields.get("user-agent") ?? "";
  const encoding = fields.get("accept-encoding");
  const agent = /\b(?<browser>Chrome|Chromium|Firefox|Version)\//u.exec(ua)
    ?.groups?.browser;
  return {
    agent:
      agent === "Version"
        ? "Safari"
        : (agent ?? (ua === "Couch" ? "Couch" : ua ? "other" : null)),
    platform:
      /Windows|Android|iPhone|iPad|Macintosh|Linux/u.exec(ua)?.[0] ?? null,
    context: Object.fromEntries(
      [
        "user-agent",
        "referer",
        "origin",
        "accept",
        "accept-language",
        "sec-fetch-mode",
      ].map((name) => [name, fingerprint(fields.get(name) ?? null)])
    ),
    cookie: !!fields.get("cookie"),
    authorization: !!fields.get("authorization"),
    encoding: encoding === "identity" ? "identity" : encoding ? "other" : null,
  };
}

export function logMediaDiagnostic(
  event: string,
  attempt: string | undefined,
  detail: object
) {
  logLine(
    `media ${event} ${attempt?.slice(0, 8) ?? "unknown"} ${JSON.stringify(detail)}`
  );
}
