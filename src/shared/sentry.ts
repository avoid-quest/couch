import type { ErrorEvent } from "@sentry/react";

import { version } from "../../package.json";
import { redact } from "../../packaging/tv/redact.js";
import { frontendPaths } from "./page-paths";

declare const COUCH_SENTRY_DSN: string;
declare const COUCH_SENTRY_ENVIRONMENT: string;

export const sentryDsn =
  typeof COUCH_SENTRY_DSN === "undefined" ? "" : COUCH_SENTRY_DSN;
const environment =
  typeof COUCH_SENTRY_ENVIRONMENT === "undefined"
    ? "development"
    : COUCH_SENTRY_ENVIRONMENT;

export const tracedApiPaths = new Set([
  "/api/appearance",
  "/api/artwork",
  "/api/autoplay",
  "/api/bluetooth",
  "/api/build",
  "/api/connection",
  "/api/devices",
  "/api/display",
  "/api/for-later",
  "/api/health",
  "/api/hidden",
  "/api/playback-preview",
  "/api/playlists",
  "/api/profiles",
  "/api/settings",
  "/api/sound",
  "/api/subtitles",
  "/api/updates",
  "/api/ws",
]);

const ipv6 =
  "(?:(?:[\\da-f]{1,4}:){7}[\\da-f]{1,4}|[\\da-f]{1,4}(?::[\\da-f]{1,4})*::(?:[\\da-f]{1,4}(?::[\\da-f]{1,4})*)?|::[\\da-f]{1,4}(?::[\\da-f]{1,4})*)(?:%\\w+)?";
// oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and some secrets next to them would stay
const address = new RegExp(
  `(?:::ffff:)?\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b|\\[${ipv6}\\]|(?<![\\w:])${ipv6}(?::\\d{1,5})?(?![\\w:])`,
  "gi"
);

export const scrub = (value: unknown) =>
  redact(
    String(value instanceof Error ? value.message : value).replace(
      address,
      "[address]"
    )
  );

function spanRoute(value: string) {
  return value.replace(
    /(?<prefix>^|\s)(?<url>(?:https?:\/\/|\/).*)/iu,
    (_match, prefix: string, url: string) => {
      const path =
        url
          .replace(/^https?:\/\/[^/?#]*/iu, "")
          .split(/[?#]/u, 1)[0]
          ?.replace(/\/$/u, "") || "/";
      return (
        prefix +
        (frontendPaths.includes(path) || tracedApiPaths.has(path)
          ? path
          : "[Filtered]")
      );
    }
  );
}

export const sentryOptions = {
  environment,
  release: `couch@${version}`,
  tracesSampleRate: environment === "development" ? 1 : 0.1,
  maxBreadcrumbs: 0,
  sendClientReports: false,
  beforeSend<T extends Pick<ErrorEvent, "request" | "message" | "exception">>(
    event: T
  ) {
    delete event.request;
    if (event.message) event.message = scrub(event.message);
    for (const error of event.exception?.values ?? []) {
      if (error.value) error.value = scrub(error.value);
    }
    return event;
  },
  beforeSendSpan<
    T extends { name: string; attributes: Record<string, unknown> },
  >(span: T) {
    span.name = spanRoute(span.name);
    for (const [key, value] of Object.entries(span.attributes)) {
      if (
        key.endsWith(".address") ||
        key.endsWith(".port") ||
        key === "url.fragment" ||
        key === "url.query" ||
        key === "user_agent.original"
      )
        delete span.attributes[key];
      else if (typeof value === "string")
        span.attributes[key] = spanRoute(value);
    }
    return span;
  },
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    stackFrameVariables: false,
    databaseQueryData: false,
  },
};

export function setReportingEnabled(
  client:
    | {
        getOptions(): {
          enabled?: boolean;
          sampleRate?: number;
          tracesSampleRate?: number;
        };
        flush(): PromiseLike<boolean>;
      }
    | undefined,
  enabled: boolean,
  start: () => void
) {
  if (!client) {
    if (enabled) start();
    return;
  }
  const options = client.getOptions();
  if ((options.enabled !== false) === enabled) return;
  options.enabled = enabled;
  options.sampleRate = enabled ? 1 : 0;
  options.tracesSampleRate = enabled ? sentryOptions.tracesSampleRate : 0;
  if (!enabled) void client.flush();
}
