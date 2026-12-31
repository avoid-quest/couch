import { queryOptions } from "@tanstack/react-query";
import type { ForLaterItem } from "../../shared/for-later";
import { playOnQuery, type PlayOutput } from "../../shared/play-on";
import { apiJson, apiSend, type ApiCredentials } from "./client";

export const forLaterQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["for-later"],
    staleTime: 30_000,
    queryFn: ({ signal }) =>
      apiJson<{ items: ForLaterItem[]; savedAt?: Record<string, number> }>(
        credentials,
        "/api/for-later",
        { signal },
      ),
  });

/** Plays (on the Devices Play on names) or queues a saved item, from its Details, its tile and its Home tile. */
export const loadForLater = (
  credentials: ApiCredentials,
  id: string,
  mode: "play" | "append" | "next",
  on?: PlayOutput[],
) =>
  apiSend(
    credentials,
    `/api/for-later/${encodeURIComponent(id)}/load${playOnQuery(on)}`,
    { mode },
    "POST",
    30_000,
  );
