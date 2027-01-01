import { queryOptions } from "@tanstack/react-query";

import type { IdentifiedSong } from "../../shared/identified-song";
import { apiJson, type ApiCredentials } from "./client";

const path = "/api/identified-songs";

export const identifySong = (
  credentials: ApiCredentials,
  playbackId: string,
  signal: AbortSignal
) =>
  apiJson<IdentifiedSong>(
    credentials,
    path,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playbackId }),
      signal,
    },
    60_000
  );

export const identifiedSongsQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["identified", credentials.origin, credentials.token] as const,
    queryFn: ({ signal }) =>
      apiJson<{ items: IdentifiedSong[] }>(credentials, path, { signal }),
  });
