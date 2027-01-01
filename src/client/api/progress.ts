import { queryOptions } from "@tanstack/react-query";

import type { HistoryItem } from "../../shared/viewing";
import { apiJson, type ApiCredentials } from "./client";

export const historyQuery = (credentials: ApiCredentials, provider?: string) =>
  queryOptions({
    queryKey: ["progress", "history", provider ?? "all"] as const,
    queryFn: ({ signal }) =>
      apiJson<{ items: HistoryItem[] }>(
        credentials,
        `/api/progress/history?limit=40${provider ? `&provider=${provider}` : ""}`,
        { signal }
      ),
    staleTime: 30_000,
  });

export const playedQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["progress", "history", "all", 100] as const,
    queryFn: ({ signal }) =>
      apiJson<{ items: HistoryItem[] }>(
        credentials,
        "/api/progress/history?limit=100",
        { signal }
      ),
    staleTime: 30_000,
  });

export const historySearchQuery = (
  credentials: ApiCredentials,
  query: string
) =>
  queryOptions({
    queryKey: ["progress", "search", query] as const,
    queryFn: ({ signal }) =>
      apiJson<{ items: HistoryItem[] }>(
        credentials,
        `/api/progress/history?${new URLSearchParams({ q: query.slice(0, 200), limit: "50" })}`,
        { signal }
      ),
    staleTime: 30_000,
  });

export const continueQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["progress", "continue"] as const,
    queryFn: ({ signal }) =>
      apiJson<{ items: HistoryItem[] }>(
        credentials,
        "/api/progress/history?unfinished",
        {
          signal,
        }
      ),
    staleTime: 30_000,
  });
