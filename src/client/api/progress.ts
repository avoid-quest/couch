import { queryOptions } from "@tanstack/react-query";
import type { HistoryItem } from "../../shared/viewing";
import { apiJson, type ApiCredentials } from "./client";

// Keys are rooted in the "progress" session domain the server bumps.
export const historyQuery = (credentials: ApiCredentials, provider?: string) =>
  queryOptions({
    queryKey: ["progress", "history", provider ?? "all"] as const,
    queryFn: ({ signal }) =>
      apiJson<{ items: HistoryItem[] }>(
        credentials,
        `/api/progress/history?limit=40${provider ? `&provider=${provider}` : ""}`,
        { signal },
      ),
    staleTime: 30_000,
  });

/** The last hundred things played, for the page that shows them all. */
export const playedQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["progress", "history", "all", 100] as const,
    queryFn: ({ signal }) =>
      apiJson<{ items: HistoryItem[] }>(credentials, "/api/progress/history?limit=100", { signal }),
    staleTime: 30_000,
  });

/** Everything ever played that can answer `query`, latest first; more than a search shows of it. */
export const historySearchQuery = (credentials: ApiCredentials, query: string) =>
  queryOptions({
    queryKey: ["progress", "search", query] as const,
    queryFn: ({ signal }) =>
      apiJson<{ items: HistoryItem[] }>(
        credentials,
        `/api/progress/history?${new URLSearchParams({ q: query.slice(0, 200), limit: "50" })}`,
        { signal },
      ),
    staleTime: 30_000,
  });

/** What Continue holds, whatever was played since: the items Core counts as unfinished, latest first. */
export const continueQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["progress", "continue"] as const,
    queryFn: ({ signal }) =>
      apiJson<{ items: HistoryItem[] }>(credentials, "/api/progress/history?unfinished", {
        signal,
      }),
    staleTime: 30_000,
  });
