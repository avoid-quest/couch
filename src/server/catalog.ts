import { setImmediate } from "node:timers/promises";
import { Predicate } from "effect";
import { SecureRandom } from "effect/crypto";
import {
  mediaIdentity,
  providerForUrl,
  providerMediaPage,
  providerNames,
} from "../shared/providers";
import type { PlaybackActor, QueueEntry, SessionState } from "../shared/protocol";
import {
  continueShown,
  type HistoryItem,
  type HistorySelection,
  type WatchingProfile,
} from "../shared/viewing";
import type { VideoQuality } from "../shared/providers";
import { howItAnswers } from "../shared/search-words";
import { validProviderCollection } from "./validation";
import { RadioError, type createRadio } from "./radio";
import { playbackMediaId, ViewingError } from "./progress";
import type { ProgressSnapshot, Store } from "./store";
import { ControllerError } from "./devices";
import { StatusError } from "./messages";

type Services = {
  radio: Pick<
    ReturnType<typeof createRadio>,
    | "search"
    | "favorites"
    | "favoritesSavedAt"
    | "saveFavorite"
    | "removeFavorite"
    | "reorderFavorites"
    | "playlistStations"
    | "getStation"
  >;
  viewing?: { store: Store; session: Viewing; refreshHistory?: (items: HistoryItem[]) => void };
};
// Profiles and history are shared by every Playback; Play and Queue act for the Device that asks (#644 ticket 9).
export type Viewing = {
  readonly state: Pick<SessionState, "activeProfile" | "queue" | "currentEntryId">;
  createProfile(name: unknown): WatchingProfile;
  renameProfile(id: string, name: unknown, expectedName: string): WatchingProfile;
  namePerson(id: string, name: unknown, expectedName: string): WatchingProfile;
  removeProfile(id: string, expectedName: string): WatchingProfile;
  selectProfile(id: string): WatchingProfile;
  editProgress(
    mediaId: string,
    changes: { watched?: boolean; clearResume?: boolean },
    item: { title: string },
  ): void;
  removeHistory(mediaId: string): ProgressSnapshot;
  restoreProgress(removed: ProgressSnapshot, expected?: ProgressSnapshot): void;
  loadQueue(
    entries: QueueEntry[],
    mode: "append" | "replace" | "play",
    authorize: () => void,
    playedBy?: PlaybackActor,
    placement?: "next",
  ): void;
  playHistory(
    mediaId: string,
    startAt: number | undefined,
    authorize: () => void,
    playedBy?: PlaybackActor,
    selection?: HistorySelection,
  ): void;
};

const progressIdentity = /^media:[a-f0-9]{64}$/;

/** Its page on a provider, which a client may see: never a radio station's, a stream's or a direct link. */
const publicPage = (entry: QueueEntry) =>
  entry.source.startsWith("web:") && !entry.endless && entry.kind !== "radio"
    ? providerMediaPage(entry.source.slice(4))
    : undefined;

class RequestError extends StatusError {}

function methodNotAllowed(methods: string) {
  return Response.json(
    { error: "Method not allowed." },
    { status: 405, headers: { Allow: methods } },
  );
}

async function body(request: Request): Promise<Record<string, unknown>> {
  if (
    request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  ) {
    throw new RequestError("Send a JSON object.");
  }
  const value: unknown = await request.json().catch(() => {
    throw new RequestError("Invalid JSON body.");
  });
  if (!Predicate.isObject(value)) throw new RequestError("Send a JSON object.");
  return value;
}

function queryText(params: URLSearchParams, key: string, maximum: number) {
  const value = params.get(key)?.trim() ?? "";
  if (value.length > maximum || /[\0\r\n]/.test(value))
    throw new RequestError(`Invalid ${key} query.`);
  return value;
}

function queryInteger(
  params: URLSearchParams,
  key: string,
  fallback: number,
  minimum: number,
  maximum: number,
) {
  const value = params.get(key);
  if (value === null) return fallback;
  if (!/^\d+$/.test(value) || Number(value) < minimum || Number(value) > maximum)
    throw new RequestError(`Invalid ${key} query.`);
  return Number(value);
}

export function createCatalog({ radio, viewing }: Services) {
  type ProgressRows = ProgressSnapshot;
  const progressUndo = new Map<
    string,
    {
      rows: ProgressRows;
      expected: ProgressRows;
      expiresAt: number;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  const rememberProgress = (rows: ProgressRows, expected: ProgressRows = []) => {
    const undoToken = SecureRandom.uuidV4Unsafe();
    const expiresAt = Date.now() + 6_000;
    const timer = setTimeout(() => progressUndo.delete(undoToken), 6_000);
    timer.unref?.();
    progressUndo.set(undoToken, { rows, expected, expiresAt, timer });
    return { undoToken, expiresAt };
  };
  // A media ID is its source's hash, so its identity never changes. Kept, as Continue compares every play since its
  // oldest item on the thread that also sends Live's sound.
  const identities = new Map<string, string | undefined>();
  const identityOf = (mediaId: string) => {
    if (identities.has(mediaId)) return identities.get(mediaId);
    const source = viewing!.store.historySource(mediaId);
    const page = source && publicPage(source);
    const identity = page ? mediaIdentity(page) : undefined;
    if (source) identities.set(mediaId, identity);
    return identity;
  };
  // Every play since `time`, a few hundred at a time with a breath between, so Live's sound passes.
  const playsSince = async function* (time: number) {
    let after = 0;
    for (;;) {
      const plays = viewing!.store.playedSince(time, after);
      if (!plays.length) return;
      yield plays;
      after = plays.at(-1)?.row ?? after;
      await setImmediate();
    }
  };
  // One programme can be in history twice, under each form of link it played from (a share's ?si=, a moved catalogue):
  // only its latest play says whether it's unfinished.
  const unfinished = async (limit: number) => {
    const held = viewing!.store.unfinishedHistory(limit);
    const oldest = held.at(-1);
    if (!oldest) return [];
    const latest = new Map<string, number>();
    let unknown = 0;
    for await (const plays of playsSince(oldest.at))
      for (const play of plays) {
        // Core's first call works out every identity: about a millisecond's worth at a time, so Live's sound passes.
        if (!identities.has(play.mediaId) && ++unknown % 100 === 0) await setImmediate();
        const identity = identityOf(play.mediaId);
        if (identity) latest.set(identity, Math.max(play.lastPlayedAt, latest.get(identity) ?? 0));
      }
    return held.flatMap(({ item, at }) => {
      const identity = identityOf(item.mediaId);
      return identity && (latest.get(identity) ?? 0) > at ? [] : [item];
    });
  };
  // Everything ever played that can answer `query`: what has its words first, then what only nearly does, each latest
  // first, so many near ones never hide an old one that was meant. A long history is read a hundred plays at a time, about
  // a millisecond's worth, so Live's sound passes.
  const searchHistory = async (query: string, limit: number, signal: AbortSignal) => {
    const { store } = viewing!;
    const answers = howItAnswers(query);
    const latest = new Map<string, number>();
    for await (const plays of playsSince(0)) {
      if (signal.aborted) return [];
      for (const { mediaId, lastPlayedAt } of plays)
        latest.set(mediaId, Math.max(lastPlayedAt, latest.get(mediaId) ?? 0));
    }
    const plays = [...latest].toSorted(([, a], [, b]) => b - a);
    const found: { item: HistoryItem; answer: number }[] = [];
    let sure = 0;
    for (const [index, [mediaId]] of plays.entries()) {
      if (index && index % 100 === 0) await setImmediate();
      if (signal.aborted || sure === limit) break;
      const item = store.sharedProgress(mediaId),
        source = store.historySource(mediaId);
      const said = [
        item?.title,
        source?.creator?.title,
        source?.subtitle,
        source?.collection?.title,
        source?.collection?.parent?.title,
      ];
      const answer = answers(said.join(" "));
      if (!item || !answer) continue;
      found.push({ item, answer });
      if (answer === 3) sure++;
    }
    return found
      .toSorted((a, b) => b.answer - a.answer)
      .slice(0, limit)
      .map(({ item }) => item);
  };
  const historyView = (item: HistoryItem): HistoryItem => {
    const { queue, currentEntryId } = viewing!.session.state;
    const queueEntry =
      queue.find(
        (entry) => entry.id === currentEntryId && playbackMediaId(entry) === item.mediaId,
      ) ?? queue.findLast((entry) => playbackMediaId(entry) === item.mediaId);
    const saved = viewing!.store.historySource(item.mediaId);
    const source = queueEntry
      ? {
          ...queueEntry,
          ...(saved?.source === queueEntry.source
            ? {
                creator: saved.creator ?? queueEntry.creator,
                subtitle: saved.subtitle ?? queueEntry.subtitle,
                description: saved.description ?? queueEntry.description,
                thumbnail: saved.thumbnail ?? queueEntry.thumbnail,
                images: saved.images ?? queueEntry.images,
                collection:
                  queueEntry.collection ??
                  (saved.id === queueEntry.id ? saved.collection : undefined),
              }
            : {}),
        }
      : saved;
    const provider = source && providerForUrl(source.source.replace(/^web:/, ""));
    const sourceLabel = provider ? providerNames[provider] : "Online";
    const url = source && publicPage(source);
    return {
      ...item,
      ...(url ? { url } : {}),
      ...(queueEntry ? { queueEntryId: queueEntry.id } : {}),
      ...(source
        ? {
            playable: true,
            creator: source.creator,
            thumbnail: source.thumbnail,
            images: source.images,
            subtitle: source.subtitle,
            description: source.description,
            collection: source.collection,
            sourceLabel,
          }
        : {}),
    };
  };
  return {
    async handle(
      request: Request,
      _trusted: boolean,
      authorize = () => {},
      playedBy?: PlaybackActor,
    ): Promise<Response> {
      const { pathname, searchParams } = new URL(request.url);
      try {
        if (viewing && pathname === "/api/profiles") {
          if (request.method === "GET")
            return Response.json({
              profiles: viewing.store.profiles(),
              activeProfile: viewing.session.state.activeProfile,
            });
          if (request.method !== "POST") return methodNotAllowed("GET, POST");
          const { name } = await body(request);
          authorize();
          return Response.json({ profile: viewing.session.createProfile(name) }, { status: 201 });
        }
        const profileEdit = /^\/api\/profiles\/([\w-]{1,80})\/(rename|remove|person-name)$/.exec(
          pathname,
        );
        if (viewing && profileEdit) {
          if (request.method !== "POST") return methodNotAllowed("POST");
          const changes = await body(request);
          authorize();
          const allowed = profileEdit[2] !== "remove" ? ["name", "expectedName"] : ["expectedName"];
          if (Object.keys(changes).some((key) => !allowed.includes(key)))
            throw new RequestError("Send only the watching profile change.");
          if (
            typeof changes.expectedName !== "string" ||
            !changes.expectedName ||
            changes.expectedName.length > 60 ||
            /[\u0000-\u001f\u007f]/.test(changes.expectedName)
          )
            throw new RequestError("Reload watching profiles before editing.");
          return profileEdit[2] === "person-name"
            ? Response.json({
                profile: viewing.session.namePerson(
                  profileEdit[1]!,
                  changes.name,
                  changes.expectedName,
                ),
              })
            : profileEdit[2] === "rename"
              ? Response.json({
                  profile: viewing.session.renameProfile(
                    profileEdit[1]!,
                    changes.name,
                    changes.expectedName,
                  ),
                })
              : Response.json({
                  activeProfile: viewing.session.removeProfile(
                    profileEdit[1]!,
                    changes.expectedName,
                  ),
                });
        }
        const profileSelection = /^\/api\/profiles\/([\w-]{1,80})\/select$/.exec(pathname);
        if (viewing && profileSelection) {
          if (request.method !== "POST") return methodNotAllowed("POST");
          return Response.json({ profile: viewing.session.selectProfile(profileSelection[1]!) });
        }
        if (viewing && pathname === "/api/progress/history") {
          if (request.method !== "GET") return methodNotAllowed("GET");
          const { activeProfile, queue, currentEntryId } = viewing.session.state;
          const queued = new Map(queue.map((entry) => [playbackMediaId(entry), entry]));
          const current = queue.find((entry) => entry.id === currentEntryId);
          if (current) queued.set(playbackMediaId(current), current);
          const provider = searchParams.get("provider");
          if (
            provider !== null &&
            ![
              "youtube",
              "twitch",
              "raiplay",
              "bandcamp",
              "soundcloud",
              "streamingcommunity",
              "movies123",
              "animesaturn",
              "animeunity",
              "mixcloud",
              "archives",
              "spotify",
            ].includes(provider)
          )
            throw new RequestError("Invalid provider.");
          const limit = queryInteger(searchParams, "limit", 40, 1, 100);
          if (searchParams.has("unfinished")) {
            const items = (await unfinished(limit)).map(historyView);
            viewing.refreshHistory?.(items.slice(0, continueShown));
            return Response.json({ items, profile: activeProfile });
          }
          const query = searchParams.get("q")?.trim();
          if (query !== undefined) {
            if (!query || query.length > 200)
              throw new RequestError("Search with up to 200 letters.");
            const found = await searchHistory(query, limit, request.signal);
            return Response.json({ items: found.map(historyView), profile: activeProfile });
          }
          const items = viewing.store
            .sharedHistory(limit, (mediaId) => {
              if (!provider) return true;
              const source = queued.get(mediaId) ?? viewing.store.historySource(mediaId);
              return (
                !!source &&
                source.kind !== "radio" &&
                providerForUrl(source.source.replace(/^web:/, "")) === provider
              );
            })
            .map(historyView);
          viewing.refreshHistory?.(items);
          return Response.json({ items, profile: activeProfile });
        }
        if (viewing && pathname === "/api/progress/undo") {
          if (request.method !== "POST") return methodNotAllowed("POST");
          const changes = await body(request);
          authorize();
          if (Object.keys(changes).length !== 1 || typeof changes.token !== "string")
            throw new RequestError("Send the removal token.");
          const removal = progressUndo.get(changes.token);
          if (!removal || removal.expiresAt < Date.now())
            throw new RequestError("It's too late to undo this.", 410);
          viewing.session.restoreProgress(removal.rows, removal.expected);
          clearTimeout(removal.timer);
          progressUndo.delete(changes.token);
          return Response.json({ ok: true });
        }
        const historyQueue = /^\/api\/progress\/([^/]+)\/queue$/.exec(pathname);
        if (viewing && historyQueue) {
          if (request.method !== "POST") return methodNotAllowed("POST");
          const changes = await body(request);
          authorize();
          if (
            Object.keys(changes).some((key) => !["profileId", "placement"].includes(key)) ||
            typeof changes.profileId !== "string" ||
            (changes.placement !== undefined && changes.placement !== "next")
          )
            throw new RequestError("Choose the current watching profile.");
          if (changes.profileId !== viewing.session.state.activeProfile.id)
            throw new RequestError("Something changed meanwhile. Try again.", 409);
          let mediaId: string;
          try {
            mediaId = decodeURIComponent(historyQueue[1]!);
          } catch {
            throw new RequestError("Invalid media identity.");
          }
          if (!progressIdentity.test(mediaId)) throw new RequestError("Invalid media identity.");
          if (!viewing.store.sharedProgress(mediaId))
            throw new RequestError("It's no longer in Played.", 404);
          const saved =
            viewing.session.state.queue.find((entry) => playbackMediaId(entry) === mediaId) ??
            viewing.store.historySource(mediaId);
          if (!saved || playbackMediaId(saved) !== mediaId)
            throw new RequestError("Couch doesn't know this anymore. Search for it again.", 409);
          viewing.session.loadQueue([saved], "append", authorize, playedBy, changes.placement);
          return Response.json({ ok: true });
        }
        const historyPlay = /^\/api\/progress\/([^/]+)\/play$/.exec(pathname);
        if (viewing && historyPlay) {
          if (request.method !== "POST") return methodNotAllowed("POST");
          const changes = await body(request);
          authorize();
          if (
            Object.keys(changes).some(
              (key) => !["fromStart", "position", "profileId", "selection"].includes(key),
            ) ||
            typeof changes.profileId !== "string" ||
            (changes.fromStart !== undefined && typeof changes.fromStart !== "boolean") ||
            (changes.position !== undefined &&
              !(typeof changes.position === "number" && changes.position >= 0))
          )
            throw new RequestError("Choose resume, play from start or a position.");
          const unchangedSettings = () => {
            authorize();
            if (changes.profileId !== viewing.session.state.activeProfile.id)
              throw new RequestError("Something changed meanwhile. Try again.", 409);
          };
          unchangedSettings();
          let mediaId: string;
          try {
            mediaId = decodeURIComponent(historyPlay[1]!);
          } catch {
            throw new RequestError("Invalid media identity.");
          }
          if (!progressIdentity.test(mediaId)) throw new RequestError("Invalid media identity.");
          let selection: HistorySelection | undefined;
          if (changes.selection !== undefined) {
            const item = viewing.store.sharedProgress(mediaId);
            if (!item) throw new ViewingError("It's no longer in Played.", 404);
            const url = historyView(item).url;
            const value = changes.selection as Record<string, unknown> | null;
            if (
              !url ||
              !Predicate.isObject(value) ||
              Object.keys(value).some((key) => !["collection", "quality"].includes(key)) ||
              !validProviderCollection(value.collection, providerForUrl(url)) ||
              (value.quality !== undefined &&
                (typeof value.quality !== "string" ||
                  !["auto", "best", "1080p", "720p", "480p"].includes(value.quality)))
            )
              throw new RequestError("Choose a collection from this item's source.");
            const { title, url: collectionUrl, index, parent } = value.collection;
            selection = {
              collection: {
                title,
                url: collectionUrl,
                ...(index === undefined ? {} : { index }),
                ...(parent ? { parent: { title: parent.title, url: parent.url } } : {}),
              },
              ...(value.quality === undefined ? {} : { quality: value.quality as VideoQuality }),
            };
          }
          viewing.session.playHistory(
            mediaId,
            changes.fromStart ? 0 : (changes.position as number | undefined),
            unchangedSettings,
            playedBy,
            selection,
          );
          return Response.json({ ok: true });
        }
        if (viewing && pathname.startsWith("/api/progress/")) {
          if (!["GET", "POST", "DELETE"].includes(request.method))
            return methodNotAllowed("GET, POST, DELETE");
          let mediaId: string;
          try {
            mediaId = decodeURIComponent(pathname.slice("/api/progress/".length));
          } catch {
            throw new RequestError("Invalid media identity.");
          }
          if (!progressIdentity.test(mediaId)) throw new RequestError("Invalid media identity.");
          if (request.method === "GET") {
            const item = viewing.store.sharedProgress(mediaId);
            if (!item) throw new RequestError("It's no longer in Played.", 404);
            return Response.json({ item: historyView(item) });
          }
          if (request.method === "DELETE") {
            authorize();
            const rows = viewing.session.removeHistory(mediaId);
            return Response.json({ ok: true, ...rememberProgress(rows) });
          }
          const changes = await body(request);
          authorize();
          if (
            Object.keys(changes).some((key) => !["watched", "clearResume"].includes(key)) ||
            (changes.watched !== undefined && typeof changes.watched !== "boolean") ||
            (changes.clearResume !== undefined && changes.clearResume !== true) ||
            (changes.watched === undefined && changes.clearResume === undefined)
          )
            throw new RequestError("Choose a watched state or clear the resume position.");
          const item = viewing.store.sharedProgress(mediaId);
          if (!item)
            throw new RequestError("Couch doesn't know this anymore. Search for it again.", 404);
          const before = changes.clearResume ? viewing.store.sharedProgressRows(mediaId) : null;
          viewing.session.editProgress(
            mediaId,
            changes as { watched?: boolean; clearResume?: boolean },
            { title: item.title },
          );
          return Response.json({
            progress: viewing.store.sharedProgress(mediaId),
            ...(before?.length
              ? rememberProgress(before, viewing.store.sharedProgressRows(mediaId))
              : {}),
          });
        }
        const playlist = /^\/api\/radio\/playlists\/([\w-]{1,80})\/stations$/.exec(pathname);
        if (playlist) {
          if (request.method !== "GET") return methodNotAllowed("GET");
          return Response.json({
            stations: radio.playlistStations({
              playlistId: playlist[1]!,
              q: queryText(searchParams, "q", 100),
            }),
          });
        }
        if (pathname === "/api/radio/stations") {
          if (request.method !== "GET") return methodNotAllowed("GET");
          return Response.json({
            stations: await radio.search({
              q: queryText(searchParams, "q", 100),
              countrycode: queryText(searchParams, "countrycode", 2),
            }),
          });
        }
        const radioStation = /^\/api\/radio\/stations\/([\w-]{1,80})$/.exec(pathname);
        if (radioStation) {
          if (request.method !== "GET") return methodNotAllowed("GET");
          const station = await radio.getStation(radioStation[1]!);
          authorize();
          return Response.json({ station });
        }
        if (pathname === "/api/radio/favorites") {
          if (request.method === "GET")
            return Response.json({
              favorites: radio.favorites(),
              savedAt: radio.favoritesSavedAt(),
            });
          if (request.method !== "POST") return methodNotAllowed("GET, POST");
          const input = await body(request);
          authorize();
          return Response.json({ station: radio.saveFavorite(input.station, input.savedAt) });
        }
        if (pathname === "/api/radio/favorites/reorder") {
          if (request.method !== "POST") return methodNotAllowed("POST");
          const input = await body(request);
          authorize();
          radio.reorderFavorites(input.order);
          return Response.json({ ok: true });
        }
        const favorite = /^\/api\/radio\/favorites\/([\w-]{1,80})$/.exec(pathname);
        if (favorite) {
          if (request.method !== "DELETE") return methodNotAllowed("DELETE");
          radio.removeFavorite(favorite[1]!);
          return new Response(null, { status: 204 });
        }
        return Response.json({ error: "Not found." }, { status: 404 });
      } catch (error) {
        if (
          error instanceof RequestError ||
          error instanceof RadioError ||
          error instanceof ViewingError ||
          error instanceof ControllerError
        )
          return Response.json({ error: error.message }, { status: error.status });
        return Response.json({ error: "Couch couldn't load this. Try again." }, { status: 500 });
      }
    },
  };
}
