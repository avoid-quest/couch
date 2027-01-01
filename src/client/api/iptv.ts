import { queryOptions } from "@tanstack/react-query";

import type { GuidePage, GuideSource } from "../../shared/iptv";
import { ApiError, apiFetch, apiJson, type ApiCredentials } from "./client";

export async function iptvRequest(
  credentials: ApiCredentials,
  path: string,
  init: Omit<RequestInit, "headers"> = {}
) {
  try {
    return await apiFetch(
      credentials,
      `/api/iptv/${path}`,
      {
        ...init,
        headers: { "Content-Type": "application/json" },
      },
      25_000
    );
  } catch (error) {
    init.signal?.throwIfAborted();
    if (error instanceof DOMException && error.name === "TimeoutError")
      throw new Error("This list took too long to answer. Try again.", {
        cause: error,
      });
    throw error;
  }
}

export const iptvSourcesQuery = (credentials: ApiCredentials) =>
  queryOptions({
    staleTime: 30_000,
    queryKey: ["iptv", "sources"],
    queryFn: ({ signal }) =>
      apiJson<{ sources: GuideSource[] }>(credentials, "/api/iptv/sources", {
        signal,
      }),
  });

export const iptvGuideQuery = (
  credentials: ApiCredentials,
  search: { offset: number; group: string; q: string }
) =>
  queryOptions({
    staleTime: 30_000,
    queryKey: ["iptv", "guide", search],
    queryFn: ({ signal }) =>
      apiJson<GuidePage>(
        credentials,
        `/api/iptv/guide?${new URLSearchParams({ offset: String(search.offset), group: search.group, q: search.q })}`,
        { signal }
      ),
  });

export const iptvLogoQuery = (credentials: ApiCredentials, channelId: string) =>
  queryOptions({
    queryKey: ["iptv-logo", channelId],
    queryFn: ({ signal }) =>
      apiFetch(credentials, `/api/iptv/channels/${channelId}/logo`, {
        signal,
      }).then((response) => response.blob()),
    staleTime: 5 * 60_000,
    retry: (attempt, error) =>
      attempt < 3 && (!(error instanceof ApiError) || error.status >= 500),
  });
