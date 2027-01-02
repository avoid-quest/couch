import { queryOptions } from "@tanstack/react-query";

import {
  avoidRadioPlaylistId,
  type AvoidRadioCatalog,
  type RadioPlaylist,
  type RadioPlaylistSummary,
  type RadioGuide,
  type RadioStation,
} from "../../shared/radio";
import { errorText } from "../error-text";
import { apiJson, type ApiCredentials } from "./client";

export const radioStationQuery = (credentials: ApiCredentials, id: string) =>
  queryOptions({
    queryKey: ["radio", "item", id],
    staleTime: 30_000,
    retry: false,
    queryFn: ({ signal }) =>
      apiJson<{ station: RadioStation }>(
        credentials,
        `/api/radio/stations/${encodeURIComponent(id)}`,
        { signal }
      ).then((result) => result.station),
  });

export const radioFavoritesListQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["radio", "favorites"],
    staleTime: 30_000,
    queryFn: ({ signal }) =>
      apiJson<{ favorites: RadioStation[]; places: Record<string, number> }>(
        credentials,
        "/api/radio/favorites",
        { signal }
      ),
  });

export const radioSourcesQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["radio", "sources"],
    queryFn: ({ signal }) =>
      apiJson<{ sources: RadioPlaylist[] }>(credentials, "/api/radio/sources", {
        signal,
      }),
  });

export const radioProgrammesQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["radio", "programmes"] as const,
    queryFn: ({ signal }) =>
      apiJson<{ programmes: Record<string, RadioGuide> }>(
        credentials,
        "/api/radio/programmes",
        { signal }
      ).then((result) => result.programmes),
    staleTime: 30_000,
  });

export const radioSearchQuery = (
  credentials: ApiCredentials,
  source: "avoid radio" | "Radio playlists" | "Radio directory",
  query: string,
  refresh = false
) =>
  queryOptions({
    queryKey: [
      source === "Radio directory" ? "radio-directory" : "radio",
      "search",
      source,
      source === "Radio directory" ? query : "",
    ] as const,
    staleTime: 30_000,
    select: (data: { stations: RadioStation[]; error?: string }) => {
      if (query.length > 100)
        throw new Error("Search radio with at most 100 characters.");
      return data;
    },
    retry: false,
    queryFn: async ({
      signal,
    }): Promise<{ stations: RadioStation[]; error?: string }> => {
      if (source !== "avoid radio" && query.length > 100)
        throw new Error("Search radio with at most 100 characters.");
      const read = <T>(path: string) =>
        apiJson<T>(credentials, path, { signal }, 30_000);
      const search = new URLSearchParams({ q: query });
      if (source === "avoid radio") {
        const { playlist, stations } = await read<AvoidRadioCatalog>(
          `/api/radio/avoid${refresh ? "?refresh=true" : ""}`
        );
        return {
          stations,
          ...(playlist?.error ? { error: playlist.error } : {}),
        };
      }
      if (source === "Radio directory")
        return read<{ stations: RadioStation[] }>(
          `/api/radio/stations?${search}`
        );
      const { playlists: all } = await read<{
        playlists: RadioPlaylistSummary[];
      }>("/api/radio/playlists");
      const playlists = all.filter(
        (playlist) => playlist.id !== avoidRadioPlaylistId
      );
      const results: RadioStation[][] = Array.from(
        { length: playlists.length },
        () => []
      );
      const failures: string[] = [];
      const waiting = playlists.entries();
      await Promise.all(
        Array.from({ length: Math.min(3, playlists.length) }, async () => {
          for (const [index, playlist] of waiting) {
            if (signal.aborted) return;
            try {
              // oxlint-disable-next-line no-await-in-loop -- Three lists are read at a time, and the next one when one of them is there.
              const { stations } = await read<{ stations: RadioStation[] }>(
                `/api/radio/playlists/${encodeURIComponent(playlist.id)}/stations`
              );
              results[index] = stations;
            } catch (reason) {
              failures.push(`${playlist.name}: ${errorText(reason)}`);
            }
          }
        })
      );
      signal.throwIfAborted();
      return {
        stations: [
          ...new Map(
            results.flat().map((station) => [station.id, station])
          ).values(),
        ],
        ...(failures.length ? { error: failures.join(" ") } : {}),
      };
    },
  });
