import { UNEXPLAINED } from "../error-text";
import { tabHeader } from "../../shared/play-on";

export type ApiCredentials = { origin: string; token: string };

// @effect-diagnostics-next-line extendsNativeError:off -- thrown and caught outside the Effect failure channel
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: Record<string, unknown> = {}
  ) {
    super(message);
  }
}

let quickestMs = Infinity,
  connectedAt = 0;
export const coreAnswerMs = () => quickestMs;
export const forgetCoreAnswers = () => {
  quickestMs = Infinity;
  connectedAt = performance.now();
};
new PerformanceObserver((requests) => {
  for (const request of requests.getEntries() as PerformanceResourceTiming[]) {
    const {
      name,
      startTime,
      requestStart,
      responseStart,
      responseStatus,
      transferSize,
    } = request;
    if (startTime < connectedAt || !transferSize || responseStatus >= 400)
      continue;
    if (new URL(name).pathname.startsWith("/api/"))
      quickestMs = Math.min(quickestMs, responseStart - requestStart);
  }
}).observe({ type: "resource" });

export const thisTab = Math.random().toString(36).slice(2);

export async function apiFetch(
  { origin, token }: ApiCredentials,
  path: string,
  init: RequestInit = {},
  timeoutMs = 15_000
) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (origin === globalThis.location?.origin) headers.set(tabHeader, thisTab);
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = init.signal
    ? AbortSignal.any([init.signal, timeout])
    : timeout;
  signal.throwIfAborted();
  const response = await fetch(`${origin}${path}`, {
    ...init,
    headers,
    signal,
  });
  signal.throwIfAborted();
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    if (!body.error) console.warn(`${path} answered ${response.status}`);
    throw new ApiError(body.error ?? UNEXPLAINED, response.status, body);
  }
  return response;
}

export const apiJson = <T>(
  credentials: ApiCredentials,
  path: string,
  init?: RequestInit,
  timeoutMs?: number
) =>
  apiFetch(credentials, path, init, timeoutMs).then(
    (response) =>
      (response.status === 204 ? undefined : response.json()) as Promise<T>
  );

export const apiSend = <T = unknown>(
  credentials: ApiCredentials,
  path: string,
  body?: unknown,
  method = "POST",
  timeoutMs?: number
) =>
  apiJson<T>(
    credentials,
    path,
    {
      method,
      ...(body === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
    },
    timeoutMs
  );
