import { queryOptions } from "@tanstack/react-query";
import type { IdentifiedSong } from "../../shared/identified-song";
import { apiFetch, type ApiCredentials } from "./client";

const path = "/api/identified-songs";

// Core listens for up to 12 seconds before it looks the song up, longer than a normal request's deadline.
export const identifySong = (
  credentials: ApiCredentials,
  playbackId: string,
  signal: AbortSignal,
) =>
  apiFetch(
    credentials,
    path,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playbackId }),
      signal,
    },
    60_000,
  ).then((response) => response.json() as Promise<IdentifiedSong>);

export const identifiedSongsQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["identified", credentials.origin, credentials.token] as const,
    queryFn: ({ signal }) =>
      apiFetch(credentials, path, { signal }).then(
        (response) => response.json() as Promise<{ items: IdentifiedSong[] }>,
      ),
  });
