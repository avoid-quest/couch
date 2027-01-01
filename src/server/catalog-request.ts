import { Predicate } from "effect";

import type { PlaybackActor } from "../shared/protocol";
import { StatusError } from "./messages";

export type Asked = {
  request: Request;
  pathname: string;
  searchParams: URLSearchParams;
  authorize: () => void;
  playedBy?: PlaybackActor;
};

export class RequestError extends StatusError {
  override name = "RequestError";
}

export function methodNotAllowed(methods: string) {
  return Response.json(
    { error: "Method not allowed." },
    { status: 405, headers: { Allow: methods } }
  );
}

export async function body(request: Request): Promise<Record<string, unknown>> {
  if (
    request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    throw new RequestError("Send a JSON object.");
  }
  const value: unknown = await request.json().catch(() => {
    throw new RequestError("Invalid JSON body.");
  });
  if (!Predicate.isObject(value)) throw new RequestError("Send a JSON object.");
  return value;
}

export function queryText(
  params: URLSearchParams,
  key: string,
  maximum: number
) {
  const value = params.get(key)?.trim() ?? "";
  if (value.length > maximum || /[\0\r\n]/u.test(value))
    throw new RequestError(`Invalid ${key} query.`);
  return value;
}

export function queryInteger(
  params: URLSearchParams,
  key: string,
  fallback: number,
  minimum: number,
  maximum: number
) {
  const value = params.get(key);
  if (value === null) return fallback;
  if (
    !/^\d+$/u.test(value) ||
    Number(value) < minimum ||
    Number(value) > maximum
  )
    throw new RequestError(`Invalid ${key} query.`);
  return Number(value);
}
