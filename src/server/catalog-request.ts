import { Predicate } from "effect";

import type {
  PlaybackActor,
  QueueEntry,
  SessionState,
} from "../shared/protocol";
import type {
  HistoryItem,
  HistorySelection,
  WatchingProfile,
} from "../shared/viewing";
import type { createContinue } from "./continue";
import { StatusError } from "./messages";
import type { Store } from "./store";

export type Viewing = {
  readonly state: Pick<
    SessionState,
    "activeProfile" | "queue" | "currentEntryId"
  >;
  createProfile(name: unknown): WatchingProfile;
  renameProfile(
    id: string,
    name: unknown,
    expectedName: string
  ): WatchingProfile;
  namePerson(id: string, name: unknown, expectedName: string): WatchingProfile;
  removeProfile(id: string, expectedName: string): WatchingProfile;
  selectProfile(id: string): WatchingProfile;
  loadQueue(
    entries: QueueEntry[],
    mode: "append" | "replace" | "play",
    authorize: () => void,
    playedBy?: PlaybackActor,
    placement?: "next"
  ): void;
  playHistory(
    mediaId: string,
    startAt: number | undefined,
    authorize: () => void,
    playedBy?: PlaybackActor,
    selection?: HistorySelection
  ): void;
};

export type ViewingServices = {
  store: Store;
  session: Viewing;
  continuing: Pick<ReturnType<typeof createContinue>, "unfinished">;
  refreshHistory?: (items: HistoryItem[]) => void;
};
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
