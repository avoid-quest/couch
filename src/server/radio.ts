import { setTimeout as sleep } from "node:timers/promises";

import {
  isSourceError,
  Session,
  SourceRequestConfig,
  type SourceError,
  type SourceServices,
} from "@avoid.quest/sources";
import { Radio } from "@avoid.quest/sources/radio";
import {
  RadioBrowser,
  type RadioBrowserMedia,
} from "@avoid.quest/sources/radio-browser";
import { Effect, Predicate } from "effect";
import { constVoid } from "effect/Function";
import { FetchHttpClient } from "effect/http";

import {
  avoidRadioPlaylistId,
  type AvoidRadioCatalog,
  type RadioPlaylist,
  type RadioStation,
  type RadioGuide,
  type RadioScheduleEntry,
  radioLabels,
  radioNow,
  radioNext,
  radioMatches,
} from "../shared/radio";
import { guideUrl } from "./iptv-feeds";
import { makeRoom } from "./make-room";
import { StatusError } from "./messages";
import { createRadioGuides } from "./radio-guides";
import { createRadioMetadata, type RadioShows } from "./radio-metadata";
import {
  radioHttpUrl as httpUrl,
  radioId,
  readRadioSource,
} from "./radio-playlists";
import { runtime } from "./runtime";
import { takeRows, type Take } from "./saved";
import { openSaved, placesIn, topPlace } from "./saved-order";
import { createTurns } from "./turns";

const SLOW_STATION_MS = 1_000;

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;

export class RadioError extends StatusError {
  override name = "RadioError";
}

function stationMetadata(value: Record<string, unknown>) {
  const metadata: Partial<RadioStation> = {};
  if (value.logoUrl !== undefined) {
    const logoUrl = httpUrl(value.logoUrl);
    if (!logoUrl) throw new RadioError("Couch can't load this station's logo.");
    metadata.logoUrl = logoUrl;
  }
  for (const key of ["groupTitle", "tvgId"] as const) {
    if (value[key] === undefined) continue;
    if (
      typeof value[key] !== "string" ||
      value[key].length > 200 ||
      /[\u0000-\u001f\u007f]/u.test(value[key])
    )
      throw new RadioError("Invalid station metadata.");
    metadata[key] = key === "tvgId" ? value[key] : value[key].trim();
  }
  if (value.tags !== undefined) {
    if (
      !Array.isArray(value.tags) ||
      value.tags.length > 100 ||
      value.tags.some((tag) => typeof tag !== "string" || tag.length > 500)
    )
      throw new RadioError("Invalid station tags.");
    metadata.tags = radioLabels(value.tags);
  }
  if (value.sourceId !== undefined) {
    if (typeof value.sourceId !== "string" || !uuid.test(value.sourceId))
      throw new RadioError("Invalid radio playlist ID.");
    metadata.sourceId = value.sourceId.toLowerCase();
  }
  return metadata;
}

function station(value: unknown): RadioStation {
  if (
    !Predicate.isObject(value) ||
    typeof value.id !== "string" ||
    !uuid.test(value.id) ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name.length > 200 ||
    typeof value.countryCode !== "string" ||
    !/^(?:[A-Z]{2})?$/u.test(value.countryCode) ||
    typeof value.codec !== "string" ||
    value.codec.length > 40 ||
    typeof value.bitrate !== "number" ||
    !Number.isInteger(value.bitrate) ||
    value.bitrate < 0 ||
    value.bitrate > 1_000_000
  ) {
    throw new RadioError("Invalid radio station.");
  }
  const url = httpUrl(value.url);
  const homepage = value.homepage === null ? null : httpUrl(value.homepage);
  if (!url || (value.homepage !== null && !homepage))
    throw new RadioError("Couch can't play this station's link.");
  return {
    id: value.id.toLowerCase(),
    name: value.name.trim(),
    url,
    homepage,
    countryCode: value.countryCode,
    codec: value.codec,
    bitrate: value.bitrate,
    ...stationMetadata(value),
  };
}

function givenGuide(link: unknown): string | null | undefined {
  if (link === undefined) return undefined;
  if (link === null || (typeof link === "string" && !link.trim())) return null;
  try {
    return guideUrl(link);
  } catch {
    throw new RadioError(
      "Enter a guide link that starts with http:// or https://, without a name or password in it."
    );
  }
}

function directoryStation({
  station: value,
}: RadioBrowserMedia): RadioStation | null {
  try {
    return station({
      id: value.stationUuid,
      tags: radioLabels(value.tags).slice(0, 100),
      name: value.name.slice(0, 200),
      url: value.streamUrl,
      homepage: httpUrl(value.homepage),
      countryCode: /^[A-Z]{2}$/u.test(value.countryCode)
        ? value.countryCode
        : "",
      codec: value.codec.slice(0, 40),
      bitrate: value.bitrate,
    });
  } catch {
    return null;
  }
}

const avoidRadioRowUrl = "https://radio.avoid.quest/playlist.m3u";

const avoidStations = (): RadioStation[] =>
  Radio.stations
    .toSorted((a, b) => a.order - b.order)
    .map((curated) => ({
      id: radioId(`${avoidRadioPlaylistId}\0tvg:${curated.publicId}`),
      sourceId: avoidRadioPlaylistId,
      name: curated.shortName ?? curated.name,
      url: curated.streamUrl,
      homepage: null,
      countryCode: "",
      codec: "",
      bitrate: 0,
      tvgId: curated.publicId,
      groupTitle: "avoid radio",
      logoUrl: curated.logoUrl,
    }));

const uniqueStations = (stations: (RadioStation | null)[]) => [
  ...new Map(
    stations.filter((value) => value !== null).map((value) => [value.id, value])
  ).values(),
];

const unavailable = (cause: unknown) =>
  new RadioError(
    "The Radio directory didn't answer. Try again shortly. Your saved stations still work.",
    503,
    { cause }
  );

export function createRadio({
  databasePath,
  fetch: given,
  servers: mirrors,
  onChange = constVoid,
}: {
  databasePath: string;
  fetch?: typeof globalThis.fetch;
  servers?: string[];
  onChange?: () => void;
}) {
  const request = given ?? globalThis.fetch;
  const kit = <A>(
    read: Effect.Effect<A, SourceError, SourceServices>,
    timeoutMs: number,
    signal?: AbortSignal
  ) => {
    const effect = read.pipe(
      Effect.updateService(SourceRequestConfig, (config) => ({
        ...config,
        timeoutMs,
        userAgent: "Couch/0.1",
      }))
    );
    return runtime.runPromise(
      given
        ? Effect.provideService(effect, FetchHttpClient.Fetch, given)
        : effect,
      { signal }
    );
  };
  const radioBrowser = <A>(
    read: Effect.Effect<A, SourceError, SourceServices>
  ) => kit(read, 3_000);
  const mirrorOptions = mirrors ? { servers: mirrors } : {};
  const db = openSaved(databasePath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS radio_playlists (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL UNIQUE, updated_at INTEGER, error TEXT);
    CREATE TABLE IF NOT EXISTS radio_playlist_stations (id TEXT PRIMARY KEY, source_id TEXT NOT NULL, position INTEGER NOT NULL, station TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS radio_playlist_order ON radio_playlist_stations(source_id, position);
  `);
  for (const column of ["guide_url", "discovered_guide_url"]) {
    if (
      !db
        .query<{ name: string }, []>("PRAGMA table_info(radio_playlists)")
        .all()
        .some((row) => row.name === column)
    )
      db.exec(`ALTER TABLE radio_playlists ADD COLUMN ${column} TEXT`);
  }
  const cache = new Map<
    string,
    { expires: number; stations: RadioStation[] }
  >();
  const pending = new Map<string, Promise<RadioStation[]>>();
  const refreshes = new Map<
    string,
    { promise: Promise<RadioPlaylist>; controller: AbortController }
  >();
  const shutdown = new AbortController();
  const session = runtime.runSync(Session.make);
  const liveMetadata = createRadioMetadata((id) =>
    kit(
      Radio.getLiveStatus(id, { includeProgrammes: true }).pipe(
        Effect.updateService(
          SourceRequestConfig,
          ({ cacheTtlMs: _own, ...config }) => config
        ),
        Effect.provideService(Session.Session, session)
      ),
      10_000,
      AbortSignal.any([shutdown.signal, AbortSignal.timeout(10_000)])
    )
  );
  const guides = createRadioGuides({ fetch: request, signal: shutdown.signal });
  let avoidRetryAt = 0;
  let closed = false;
  const assertOpen = () => {
    if (closed) throw new RadioError("The radio catalog is closing.", 503);
  };
  const playlistSelect =
    "SELECT p.id, p.name, p.url, p.updated_at AS updatedAt, p.error, p.guide_url AS guideUrl, p.discovered_guide_url AS discoveredGuideUrl, (SELECT COUNT(*) FROM radio_playlist_stations s WHERE s.source_id = p.id) AS stationCount FROM radio_playlists p";
  const getPlaylist = (id: string) =>
    db
      .query<RadioPlaylist, [string]>(`${playlistSelect} WHERE p.id = ?`)
      .get(id);
  const keptPlaylist = (id: string) =>
    db
      .query<RadioPlaylist, [string]>(`${playlistSelect} WHERE p.id = ?`)
      .one(id);
  const listed = (id: string) =>
    db
      .query<{ station: string }, [string]>(
        "SELECT station FROM radio_playlist_stations WHERE id = ?"
      )
      .get(id);
  const known = (id: string) =>
    listed(id) ??
    db
      .query<{ station: string }, [string]>(
        "SELECT station FROM radio_favorites WHERE id = ?"
      )
      .get(id);
  const sourceStations = (id: string) =>
    db
      .query<{ station: string }, [string]>(
        "SELECT station FROM radio_playlist_stations WHERE source_id = ? ORDER BY position"
      )
      .all(id)
      .map((row) => station(JSON.parse(row.station)));
  const requirePlaylist = (id: string) => {
    assertOpen();
    if (!uuid.test(id)) throw new RadioError("Invalid radio playlist ID.");
    const playlist = getPlaylist(id.toLowerCase());
    if (!playlist) throw new RadioError("That list is gone.", 404);
    return playlist;
  };

  function refreshPlaylist(
    asked: string,
    authorize = constVoid
  ): Promise<RadioPlaylist> {
    authorize();
    const playlist = requirePlaylist(asked);
    const { id } = playlist;
    const running = refreshes.get(id);
    if (running) return running.promise;
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      shutdown.signal,
      AbortSignal.timeout(10_000),
    ]);
    const promise = (async () => {
      try {
        const { stations, discoveredGuideUrl } =
          id === avoidRadioPlaylistId
            ? { stations: avoidStations(), discoveredGuideUrl: null }
            : await readRadioSource(playlist.url, id, request, signal);
        authorize();
        assertOpen();
        signal.throwIfAborted();
        db.transaction(() => {
          db.query(
            "DELETE FROM radio_playlist_stations WHERE source_id = ?"
          ).run(id);
          const insert = db.query(
            "INSERT INTO radio_playlist_stations VALUES (?, ?, ?, ?)"
          );
          const updateFavorite = db.query(
            "UPDATE radio_favorites SET station = ? WHERE id = ?"
          );
          for (const [index, one] of stations.entries()) {
            const json = JSON.stringify(one);
            insert.run(one.id, id, index, json);
            updateFavorite.run(json, one.id);
          }
          db.query(
            "UPDATE radio_playlists SET updated_at = ?, discovered_guide_url = ?, error = NULL WHERE id = ?"
          ).run(Date.now(), discoveredGuideUrl, id);
        })();
        onChange();
        return keptPlaylist(id);
      } catch (error) {
        authorize();
        if (closed) throw new RadioError("The radio catalog is closing.", 503);
        if (controller.signal.aborted)
          throw new RadioError("That list is gone.", 404);
        const message = signal.aborted
          ? "The website took too long to answer."
          : error instanceof Error
            ? error.message.slice(0, 300)
            : "Couldn't load this list.";
        db.query("UPDATE radio_playlists SET error = ? WHERE id = ?").run(
          message,
          id
        );
        onChange();
        throw new RadioError(message, 502);
      }
    })().finally(() => {
      if (refreshes.get(id)?.controller === controller) refreshes.delete(id);
    });
    refreshes.set(id, { promise, controller });
    return promise;
  }

  async function avoid(refresh = false): Promise<AvoidRadioCatalog> {
    assertOpen();
    db.query(
      "INSERT OR IGNORE INTO radio_playlists (id, name, url) VALUES (?, ?, ?)"
    ).run(avoidRadioPlaylistId, "avoid radio", avoidRadioRowUrl);
    let playlist = keptPlaylist(avoidRadioPlaylistId);
    if (
      refreshes.has(avoidRadioPlaylistId) ||
      ((refresh ||
        !playlist.updatedAt ||
        playlist.updatedAt < Date.now() - 60 * 60_000) &&
        (refresh || avoidRetryAt <= Date.now()))
    ) {
      avoidRetryAt = Date.now() + 60_000;
      try {
        playlist = await refreshPlaylist(avoidRadioPlaylistId);
      } catch {
        assertOpen();
        playlist = keptPlaylist(avoidRadioPlaylistId);
      }
    }
    const stations = sourceStations(avoidRadioPlaylistId);
    const {
      url: _url,
      guideUrl: _guide,
      discoveredGuideUrl: _discovered,
      ...summary
    } = playlist;
    return { playlist: summary, stations };
  }

  async function searchDirectory(key: string, q: string, countrycode: string) {
    const read = (name: string, tag?: string) =>
      radioBrowser(
        RadioBrowser.search(name, {
          ...(tag ? { tag } : {}),
          ...(countrycode ? { countryCode: countrycode } : {}),
          httpsOnly: false,
          limit: 50,
          ...mirrorOptions,
        })
      );
    let whole = true;
    const byGenre = () =>
      read("", q).catch(() => {
        whole = false;
        return { items: [] };
      });
    try {
      const pages = await Promise.all(q ? [read(q), byGenre()] : [read("")]);
      const stations = uniqueStations(
        pages.flatMap((page) => page.items.map(directoryStation))
      );
      if (whole) {
        makeRoom(cache, 50);
        cache.set(key, { stations, expires: Date.now() + 5 * 60_000 });
      }
      return stations;
    } catch (error) {
      throw unavailable(error);
    }
  }

  async function stationGuide(
    current: RadioStation
  ): Promise<{ guide: RadioGuide; retryAt: number }> {
    const source = current.sourceId ? getPlaylist(current.sourceId) : null;
    if (source?.id === avoidRadioPlaylistId && current.tvgId) {
      const live = await liveMetadata.get(current.tvgId);
      return {
        guide: { programmes: live.programmes, live: live.programme },
        retryAt: live.retryAt,
      };
    }
    const schedule = source
      ? await guides.get(source, sourceStations(source.id))
      : {
          programmes: new Map<string, RadioScheduleEntry[]>(),
          retryAt: Date.now() + 60_000,
        };
    return {
      guide: {
        programmes: schedule.programmes.get(current.id) ?? [],
        live: null,
      },
      retryAt: Math.min(schedule.retryAt, Date.now() + 60_000),
    };
  }

  async function readAvoidShows(
    stations: RadioStation[],
    result: Record<string, RadioGuide>
  ) {
    let answered = false;
    const add = (
      current: RadioStation,
      { programme, programmes: shown }: RadioShows
    ) => {
      if (!programme && !shown.length) return false;
      if (!answered)
        result[current.id] = { programmes: shown, live: programme };
      return answered;
    };
    const waiting = new Set(stations);
    const inTurn = createTurns();
    const reads = Promise.all(
      stations.map(async (current) => {
        await inTurn();
        const live = current.tvgId
          ? await liveMetadata.get(current.tvgId)
          : null;
        waiting.delete(current);
        return live !== null && add(current, live);
      })
    );
    await Promise.race([reads, sleep(SLOW_STATION_MS)]);
    for (const current of waiting)
      if (current.tvgId) add(current, liveMetadata.known(current.tvgId));
    answered = true;
    void reads.then((late) => {
      if (!closed && late.includes(true)) onChange();
    });
  }

  async function programmes(callerSignal?: AbortSignal) {
    const result: Record<string, RadioGuide> = {};
    const signal = AbortSignal.any([
      shutdown.signal,
      callerSignal ?? shutdown.signal,
      AbortSignal.timeout(30_000),
    ]);
    await avoid();
    const sources = db.query<RadioPlaylist, []>(playlistSelect).all();
    let index = 0;
    await Promise.all(
      Array.from({ length: Math.min(3, sources.length) }, async () => {
        for (
          let source = sources[index++];
          source && !signal.aborted;
          source = sources[index++]
        ) {
          const stations = sourceStations(source.id);
          if (source.id === avoidRadioPlaylistId) {
            // oxlint-disable-next-line no-await-in-loop -- reads three lists at a time
            await readAvoidShows(stations, result);
            continue;
          }
          // oxlint-disable-next-line no-await-in-loop -- reads three lists at a time
          const schedule = await guides.get(source, stations);
          if (closed || signal.aborted) return;
          for (const current of stations) {
            const entries = schedule.programmes.get(current.id);
            if (entries?.length)
              result[current.id] = { programmes: entries, live: null };
          }
        }
      })
    );
    return result;
  }

  return {
    metadata: {
      async get(id: string, streamUrl: string, signal?: AbortSignal) {
        if (closed || signal?.aborted)
          return { programme: null, retryAt: Date.now() + 60_000 };
        const row = listed(id);
        if (!row) return { programme: null, retryAt: Date.now() + 60_000 };
        const current = station(JSON.parse(row.station));
        if (current.url !== streamUrl)
          return { programme: null, retryAt: Date.now() + 60_000 };
        const { guide, retryAt } = await stationGuide(current);
        if (closed || signal?.aborted)
          return { programme: null, retryAt: Date.now() + 60_000 };
        const latest = listed(id);
        if (!latest || station(JSON.parse(latest.station)).url !== streamUrl)
          return { programme: null, retryAt: Date.now() + 60_000 };
        const programme = radioNow(guide, current.id),
          next = radioNext(guide);
        return {
          programme,
          retryAt: Math.min(
            retryAt,
            programme?.expiresAt ?? Infinity,
            next?.start ?? Infinity
          ),
        };
      },
    },
    programmes,
    avoid,
    retryNow() {
      avoidRetryAt = 0;
      guides.expire();
      liveMetadata.expire();
      onChange();
    },
    async avoidProgrammes(signal?: AbortSignal) {
      return Object.fromEntries(
        Object.entries(await programmes(signal)).flatMap(([id, guide]) => {
          const current = radioNow(guide, id);
          return current ? [[id, current]] : [];
        })
      );
    },
    async search(asked: { q?: string; countrycode?: string } = {}) {
      assertOpen();
      const q = (asked.q ?? "").trim();
      const countrycode = (asked.countrycode ?? "").trim().toUpperCase();
      if (q.length > 100 || !/^(?:[A-Z]{2})?$/u.test(countrycode))
        throw new RadioError(
          "Use a station name of up to 100 characters and a two-letter country code."
        );
      const key = `${countrycode}:${q}`;
      const cached = cache.get(key);
      if (cached && cached.expires > Date.now()) return cached.stations;
      let result = pending.get(key);
      if (!result) {
        result = searchDirectory(key, q, countrycode).finally(() =>
          pending.delete(key)
        );
        pending.set(key, result);
      }
      return result;
    },
    async getStation(asked: string): Promise<RadioStation> {
      assertOpen();
      if (!uuid.test(asked)) throw new RadioError("Invalid radio station ID.");
      const id = asked.toLowerCase();
      const row = known(id);
      if (row) return station(JSON.parse(row.station));
      for (const { stations, expires } of [...cache.values()].toReversed()) {
        const found =
          expires > Date.now() && stations.find((one) => one.id === id);
        if (found) return found;
      }
      const current = await radioBrowser(
        RadioBrowser.get(id, mirrorOptions)
      ).then(directoryStation, (error: unknown) => {
        if (isSourceError(error) && error._tag === "NotFound") return null;
        throw unavailable(error);
      });
      if (current?.id !== id)
        throw new RadioError(
          "That station is gone. Refresh its list or add it again.",
          404
        );
      return current;
    },
    takeFavorites(this: void, asked: Parameters<Take>[0]) {
      const taken = takeRows(db, "radio_favorites", asked);
      if (!taken) return;
      onChange();
      return {
        count: taken.count,
        putBack: () => {
          taken.putBack();
          onChange();
        },
      };
    },
    favorites(): RadioStation[] {
      assertOpen();
      return db
        .query<{ station: string }, []>(
          "SELECT station FROM radio_favorites ORDER BY position, id"
        )
        .all()
        .flatMap((row) => {
          try {
            return [station(JSON.parse(row.station))];
          } catch {
            return [];
          }
        });
    },
    favoritePlaces: () => placesIn(db, "radio"),
    saveFavorite(value: unknown) {
      assertOpen();
      let favorite = station(value);
      const current = listed(favorite.id);
      if (current) favorite = station(JSON.parse(current.station));
      const isNew = !db
        .query("SELECT 1 FROM radio_favorites WHERE id = ?")
        .get(favorite.id);
      db.query(
        "INSERT INTO radio_favorites (id, station, position) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET station = excluded.station"
      ).run(favorite.id, JSON.stringify(favorite), topPlace(db));
      onChange();
      return { station: favorite, isNew };
    },
    removeFavorite(id: string) {
      assertOpen();
      if (!uuid.test(id)) throw new RadioError("Invalid radio station ID.");
      const result = db
        .query("DELETE FROM radio_favorites WHERE id = ?")
        .run(id.toLowerCase());
      if (result.changes) onChange();
    },
    playlists(): RadioPlaylist[] {
      assertOpen();
      return db
        .query<RadioPlaylist, []>(`${playlistSelect} ORDER BY p.rowid`)
        .all();
    },
    async addPlaylist(
      {
        name,
        url: link,
        guideUrl: guideLink,
      }: { name: string; url: string; guideUrl?: unknown },
      authorize = constVoid
    ): Promise<RadioPlaylist> {
      authorize();
      assertOpen();
      if (
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 200 ||
        /[\u0000-\u001f\u007f]/u.test(name)
      )
        throw new RadioError("Use a name with 1 to 200 characters.");
      const parsed = httpUrl(typeof link === "string" ? link.trim() : link);
      if (!parsed)
        throw new RadioError(
          "Enter a link that starts with http:// or https://, without a name or password in it."
        );
      const canonical = new URL(parsed);
      canonical.hash = "";
      const url = canonical.href;
      const id = radioId(`playlist:${url}`);
      if (
        id !== avoidRadioPlaylistId &&
        !getPlaylist(id) &&
        db
          .query<{ count: number }, [string]>(
            "SELECT COUNT(*) AS count FROM radio_playlists WHERE id != ?"
          )
          .one(avoidRadioPlaylistId).count >= 30
      )
        throw new RadioError(
          "Couch keeps up to 30 radio lists. Remove one first."
        );
      const explicitGuide = givenGuide(guideLink);
      db.query(
        "INSERT INTO radio_playlists (id, name, url) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name"
      ).run(id, name.trim(), url);
      if (explicitGuide !== undefined)
        db.query("UPDATE radio_playlists SET guide_url = ? WHERE id = ?").run(
          explicitGuide,
          id
        );
      return refreshPlaylist(id, authorize);
    },
    refreshPlaylist,
    removePlaylist(id: string) {
      const playlist = requirePlaylist(id);
      if (playlist.id === avoidRadioPlaylistId)
        throw new RadioError(
          "avoid radio is included with Couch and cannot be removed."
        );
      refreshes.get(playlist.id)?.controller.abort();
      refreshes.delete(playlist.id);
      db.transaction(() => {
        db.query("DELETE FROM radio_playlist_stations WHERE source_id = ?").run(
          playlist.id
        );
        db.query("DELETE FROM radio_playlists WHERE id = ?").run(playlist.id);
      })();
      onChange();
    },
    playlistStations({
      playlistId,
      q = "",
    }: {
      playlistId: string;
      q?: string;
    }): RadioStation[] {
      const playlist = requirePlaylist(playlistId);
      if (typeof q !== "string" || q.length > 100)
        throw new RadioError("Use a station name of up to 100 characters.");
      const query = q.trim().toLocaleLowerCase();
      return sourceStations(playlist.id).filter(
        (one) => !query || radioMatches(one, query)
      );
    },
    programmeStation(source: string): { id: string; streamUrl: string } | null {
      assertOpen();
      if (!source.startsWith("radio:")) return null;
      const row = listed(source.slice(6));
      const current = row ? station(JSON.parse(row.station)) : null;
      return current ? { id: current.id, streamUrl: current.url } : null;
    },
    getPlayable(id: string): {
      source: string;
      title: string;
      metadata?: { thumbnail: string };
    } {
      assertOpen();
      if (!uuid.test(id)) throw new RadioError("Invalid radio station ID.");
      const row = known(id.toLowerCase());
      if (!row)
        throw new RadioError(
          "That station is gone. Refresh its list or add it again.",
          404
        );
      const current = station(JSON.parse(row.station));
      return {
        source: current.url,
        title: current.name,
        ...(current.logoUrl
          ? { metadata: { thumbnail: current.logoUrl } }
          : {}),
      };
    },
    close() {
      if (closed) return;
      closed = true;
      shutdown.abort();
      db.close();
    },
  };
}
