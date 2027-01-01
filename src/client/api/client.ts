import { logWarning } from "@/log";

import { tabHeader } from "../../shared/play-on";
import { UNEXPLAINED } from "../error-text";
import { fieldsOf } from "../fields-of";

export type ApiCredentials = { origin: string; token: string };
export const unpaired: ApiCredentials = { origin: "", token: "" };

// @effect-diagnostics-next-line extendsNativeError:off -- thrown and caught outside the Effect failure channel
export class ApiError extends Error {
  override name = "ApiError";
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
  // oxlint-disable-next-line typescript/consistent-type-assertions -- It observes resources alone, and the browser's list is typed for all there is.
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
    const body = fieldsOf(await response.json().catch(() => null));
    const error = typeof body.error === "string" ? body.error : undefined;
    if (!error) logWarning(`${path} answered ${response.status}`);
    throw new ApiError(error ?? UNEXPLAINED, response.status, body);
  }
  return response;
}

export async function answerOf<T>(response: Response): Promise<T> {
  const answer: unknown =
    response.status === 204 ? undefined : await response.json();
  // oxlint-disable-next-line typescript/consistent-type-assertions -- Core and its page are of one build, and another build is sent away before it asks for more: the types they share say what Core answers.
  return answer as T;
}

export const apiJson = <T>(
  credentials: ApiCredentials,
  path: string,
  init?: RequestInit,
  timeoutMs?: number
) => apiFetch(credentials, path, init, timeoutMs).then(answerOf<T>);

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
