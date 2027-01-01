import { setImmediate } from "node:timers/promises";

import { Predicate } from "effect";
import { constVoid } from "effect/Function";

import type {
  PlaybackActor,
  QueueEntry,
  SessionState,
} from "../shared/protocol";
import { providerForUrl, providerNames } from "../shared/providers";
import { howItAnswers } from "../shared/search-words";
import { isVideoQuality } from "../shared/video-quality";
import {
  continueShown,
  type HistoryItem,
  type HistorySelection,
  type WatchingProfile,
} from "../shared/viewing";
import { playsSince, type createContinue } from "./continue";
import { ControllerError } from "./devices";
import { StatusError } from "./messages";
import { playbackMediaId, ViewingError } from "./progress";
import { RadioError, type createRadio } from "./radio";
import { publicPage } from "./series";
import type { Store } from "./store";
import { validProviderCollection } from "./validation";

type ViewingServices = {
  store: Store;
  session: Viewing;
  continuing: Pick<ReturnType<typeof createContinue>, "unfinished">;
  refreshHistory?: (items: HistoryItem[]) => void;
};
type Services = {
  radio: Pick<
    ReturnType<typeof createRadio>,
    | "search"
    | "favorites"
    | "favoritePlaces"
    | "saveFavorite"
    | "removeFavorite"
    | "playlistStations"
    | "getStation"
  >;
  viewing?: ViewingServices;
};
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

const isPosition = (value: unknown): value is number | undefined =>
  value === undefined ||
  (typeof value === "number" && Number.isFinite(value) && value >= 0);
const progressIdentity = /^media:[a-f0-9]{64}$/u;

class RequestError extends StatusError {
  override name = "RequestError";
}

function methodNotAllowed(methods: string) {
  return Response.json(
    { error: "Method not allowed." },
    { status: 405, headers: { Allow: methods } }
  );
}

async function body(request: Request): Promise<Record<string, unknown>> {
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

function queryText(params: URLSearchParams, key: string, maximum: number) {
  const value = params.get(key)?.trim() ?? "";
  if (value.length > maximum || /[\0\r\n]/u.test(value))
    throw new RequestError(`Invalid ${key} query.`);
  return value;
}

function queryInteger(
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

const searchHistory = async (
  store: Store,
  query: string,
  limit: number,
  signal: AbortSignal
) => {
  const answers = howItAnswers(query);
  const latest = new Map<string, number>();
  for await (const plays of playsSince(store, 0)) {
    if (signal.aborted) return [];
    for (const { mediaId, lastPlayedAt } of plays)
      latest.set(mediaId, Math.max(lastPlayedAt, latest.get(mediaId) ?? 0));
  }
  const plays = [...latest].toSorted(([, a], [, b]) => b - a);
  const found: { item: HistoryItem; answer: number }[] = [];
  let sure = 0;
  for (const [index, [mediaId]] of plays.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- lets Core answer others between two parts of a long history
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
const historyView = (
  { store, session }: ViewingServices,
  item: HistoryItem
): HistoryItem => {
  const { queue, currentEntryId } = session.state;
  const queueEntry =
    queue.find(
      (entry) =>
        entry.id === currentEntryId && playbackMediaId(entry) === item.mediaId
    ) ?? queue.findLast((entry) => playbackMediaId(entry) === item.mediaId);
  const saved = store.historySource(item.mediaId);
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
  const provider =
    source && providerForUrl(source.source.replace(/^web:/u, ""));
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

export function createCatalog({ radio, viewing }: Services) {
  return {
    async handle(
      request: Request,
      _trusted: boolean,
      authorize = constVoid,
      playedBy?: PlaybackActor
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
          return Response.json(
            { profile: viewing.session.createProfile(name) },
            { status: 201 }
          );
        }
        const { profileId, edit } =
          /^\/api\/profiles\/(?<profileId>[\w-]{1,80})\/(?<edit>rename|remove|person-name)$/u.exec(
            pathname
          )?.groups ?? {};
        if (viewing && profileId) {
          if (request.method !== "POST") return methodNotAllowed("POST");
          const changes = await body(request);
          authorize();
          const allowed =
            edit !== "remove" ? ["name", "expectedName"] : ["expectedName"];
          if (Object.keys(changes).some((key) => !allowed.includes(key)))
            throw new RequestError("Send only the watching profile change.");
          if (
            typeof changes.expectedName !== "string" ||
            !changes.expectedName ||
            changes.expectedName.length > 60 ||
            /[\u0000-\u001f\u007f]/u.test(changes.expectedName)
          )
            throw new RequestError("Reload watching profiles before editing.");
          return edit === "person-name"
            ? Response.json({
                profile: viewing.session.namePerson(
                  profileId,
                  changes.name,
                  changes.expectedName
                ),
              })
            : edit === "rename"
              ? Response.json({
                  profile: viewing.session.renameProfile(
                    profileId,
                    changes.name,
                    changes.expectedName
                  ),
                })
              : Response.json({
                  activeProfile: viewing.session.removeProfile(
                    profileId,
                    changes.expectedName
                  ),
                });
        }
        const selectedProfile =
          /^\/api\/profiles\/(?<id>[\w-]{1,80})\/select$/u.exec(pathname)
            ?.groups?.id;
        if (viewing && selectedProfile) {
          if (request.method !== "POST") return methodNotAllowed("POST");
          return Response.json({
            profile: viewing.session.selectProfile(selectedProfile),
          });
        }
        if (viewing && pathname === "/api/progress/history") {
          if (request.method !== "GET") return methodNotAllowed("GET");
          const { activeProfile, queue, currentEntryId } =
            viewing.session.state;
          const queued = new Map(
            queue.map((entry) => [playbackMediaId(entry), entry])
          );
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
            const unfinished = await viewing.continuing.unfinished(limit);
            const items = unfinished.map((item) => historyView(viewing, item));
            viewing.refreshHistory?.(items.slice(0, continueShown));
            return Response.json({ items, profile: activeProfile });
          }
          const query = searchParams.get("q")?.trim();
          if (query !== undefined) {
            if (!query || query.length > 200)
              throw new RequestError("Search with up to 200 letters.");
            const found = await searchHistory(
              viewing.store,
              query,
              limit,
              request.signal
            );
            return Response.json({
              items: found.map((item) => historyView(viewing, item)),
              profile: activeProfile,
            });
          }
          const items = viewing.store
            .sharedHistory(limit, (mediaId) => {
              if (!provider) return true;
              const source =
                queued.get(mediaId) ?? viewing.store.historySource(mediaId);
              return (
                !!source &&
                source.kind !== "radio" &&
                providerForUrl(source.source.replace(/^web:/u, "")) === provider
              );
            })
            .map((item) => historyView(viewing, item));
          viewing.refreshHistory?.(items);
          return Response.json({ items, profile: activeProfile });
        }
        const historyQueue = /^\/api\/progress\/(?<id>[^/]+)\/queue$/u.exec(
          pathname
        )?.groups?.id;
        if (viewing && historyQueue) {
          if (request.method !== "POST") return methodNotAllowed("POST");
          const changes = await body(request);
          authorize();
          if (
            Object.keys(changes).some(
              (key) => !["profileId", "placement"].includes(key)
            ) ||
            typeof changes.profileId !== "string" ||
            (changes.placement !== undefined && changes.placement !== "next")
          )
            throw new RequestError("Choose the current watching profile.");
          if (changes.profileId !== viewing.session.state.activeProfile.id)
            throw new RequestError(
              "Something changed meanwhile. Try again.",
              409
            );
          let mediaId: string;
          try {
            mediaId = decodeURIComponent(historyQueue);
          } catch {
            throw new RequestError("Invalid media identity.");
          }
          if (!progressIdentity.test(mediaId))
            throw new RequestError("Invalid media identity.");
          if (!viewing.store.sharedProgress(mediaId))
            throw new RequestError("It's no longer in Played.", 404);
          const saved =
            viewing.session.state.queue.find(
              (entry) => playbackMediaId(entry) === mediaId
            ) ?? viewing.store.historySource(mediaId);
          if (!saved || playbackMediaId(saved) !== mediaId)
            throw new RequestError(
              "Couch doesn't know this anymore. Search for it again.",
              409
            );
          viewing.session.loadQueue(
            [saved],
            "append",
            authorize,
            playedBy,
            changes.placement
          );
          return Response.json({ ok: true });
        }
        const historyPlay = /^\/api\/progress\/(?<id>[^/]+)\/play$/u.exec(
          pathname
        )?.groups?.id;
        if (viewing && historyPlay) {
          if (request.method !== "POST") return methodNotAllowed("POST");
          const changes = await body(request);
          authorize();
          if (
            Object.keys(changes).some(
              (key) =>
                !["fromStart", "position", "profileId", "selection"].includes(
                  key
                )
            ) ||
            typeof changes.profileId !== "string" ||
            (changes.fromStart !== undefined &&
              typeof changes.fromStart !== "boolean") ||
            !isPosition(changes.position)
          )
            throw new RequestError(
              "Choose resume, play from start or a position."
            );
          const unchangedSettings = () => {
            authorize();
            if (changes.profileId !== viewing.session.state.activeProfile.id)
              throw new RequestError(
                "Something changed meanwhile. Try again.",
                409
              );
          };
          unchangedSettings();
          let mediaId: string;
          try {
            mediaId = decodeURIComponent(historyPlay);
          } catch {
            throw new RequestError("Invalid media identity.");
          }
          if (!progressIdentity.test(mediaId))
            throw new RequestError("Invalid media identity.");
          let selection: HistorySelection | undefined;
          if (changes.selection !== undefined) {
            const item = viewing.store.sharedProgress(mediaId);
            if (!item) throw new ViewingError("It's no longer in Played.", 404);
            const url = historyView(viewing, item).url;
            const value = changes.selection;
            if (
              !url ||
              !Predicate.isObject(value) ||
              Object.keys(value).some(
                (key) => !["collection", "quality"].includes(key)
              ) ||
              !validProviderCollection(value.collection, providerForUrl(url)) ||
              !(value.quality === undefined || isVideoQuality(value.quality))
            )
              throw new RequestError(
                "Choose a collection from this item's source."
              );
            const {
              title,
              url: collectionUrl,
              index,
              parent,
            } = value.collection;
            selection = {
              collection: {
                title,
                url: collectionUrl,
                ...(index === undefined ? {} : { index }),
                ...(parent
                  ? { parent: { title: parent.title, url: parent.url } }
                  : {}),
              },
              ...(value.quality === undefined
                ? {}
                : { quality: value.quality }),
            };
          }
          viewing.session.playHistory(
            mediaId,
            changes.fromStart ? 0 : changes.position,
            unchangedSettings,
            playedBy,
            selection
          );
          return Response.json({ ok: true });
        }
        if (viewing && pathname.startsWith("/api/progress/")) {
          if (request.method !== "GET") return methodNotAllowed("GET");
          let mediaId: string;
          try {
            mediaId = decodeURIComponent(
              pathname.slice("/api/progress/".length)
            );
          } catch {
            throw new RequestError("Invalid media identity.");
          }
          if (!progressIdentity.test(mediaId))
            throw new RequestError("Invalid media identity.");
          const item = viewing.store.sharedProgress(mediaId);
          if (!item) throw new RequestError("It's no longer in Played.", 404);
          return Response.json({ item: historyView(viewing, item) });
        }
        const playlistId =
          /^\/api\/radio\/playlists\/(?<id>[\w-]{1,80})\/stations$/u.exec(
            pathname
          )?.groups?.id;
        if (playlistId) {
          if (request.method !== "GET") return methodNotAllowed("GET");
          return Response.json({
            stations: radio.playlistStations({
              playlistId,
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
        const radioStation =
          /^\/api\/radio\/stations\/(?<id>[\w-]{1,80})$/u.exec(pathname)?.groups
            ?.id;
        if (radioStation) {
          if (request.method !== "GET") return methodNotAllowed("GET");
          const station = await radio.getStation(radioStation);
          authorize();
          return Response.json({ station });
        }
        if (pathname === "/api/radio/favorites") {
          if (request.method === "GET")
            return Response.json({
              favorites: radio.favorites(),
              places: radio.favoritePlaces(),
            });
          if (request.method !== "POST") return methodNotAllowed("GET, POST");
          const input = await body(request);
          authorize();
          return Response.json(radio.saveFavorite(input.station));
        }
        const favorite = /^\/api\/radio\/favorites\/(?<id>[\w-]{1,80})$/u.exec(
          pathname
        )?.groups?.id;
        if (favorite) {
          if (request.method !== "DELETE") return methodNotAllowed("DELETE");
          radio.removeFavorite(favorite);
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
          return Response.json(
            { error: error.message },
            { status: error.status }
          );
        return Response.json(
          { error: "Couch couldn't load this. Try again." },
          { status: 500 }
        );
      }
    },
  };
}
