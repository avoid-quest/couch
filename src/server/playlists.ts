import { Predicate } from "effect";
import { SecureRandom } from "effect/crypto";
import { constVoid } from "effect/Function";

import { oneOf } from "../shared/one-of";
import type {
  PlaylistLoadMode,
  PlaylistSource,
  SavedPlaylist,
  SavedPlaylistSummary,
} from "../shared/playlists";
import type { PlaybackActor, QueueEntry } from "../shared/protocol";
import { isVideoQuality } from "../shared/video-quality";
import { ControllerError } from "./devices";
import { CHANGED_ELSEWHERE, QUEUE_FULL, StatusError } from "./messages";
import { ProviderError } from "./providers/http";
import { takeRows, type Take } from "./saved";
import { openSaved, placeList, placesIn } from "./saved-order";
import { savedEntries, savedJson } from "./saved-state";

type Options = {
  databasePath: string;
  onChange: () => void;
  queue: (playedBy?: PlaybackActor) => readonly QueueEntry[];
  evening?: (playedBy?: PlaybackActor) => readonly QueueEntry[];
  upNext?: (playedBy?: PlaybackActor) => readonly QueueEntry[];
  loadQueue: (
    entries: QueueEntry[],
    mode: PlaylistLoadMode,
    authorize?: () => void,
    playedBy?: PlaybackActor,
    contextTitle?: string
  ) => void;
  resolveSource?: (
    source: PlaylistSource
  ) => Promise<{ name: string; entries: QueueEntry[] }>;
};
type Row = Omit<SavedPlaylist, "entries" | "source"> & {
  entries: string;
  source: string | null;
};

class PlaylistError extends StatusError {
  override name = "PlaylistError";
}

const identifier = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{1,80}$/u.test(value);
const methods = (allow: string) =>
  Response.json(
    { error: "Method not allowed." },
    { status: 405, headers: { Allow: allow } }
  );
const columns = "id, name, revision, updatedAt, source, entries";
const isSourceProvider = oneOf([
  "youtube",
  "raiplay",
  "bandcamp",
  "soundcloud",
  "streamingcommunity",
  "movies123",
  "animesaturn",
  "animeunity",
]);
const isLoadMode = oneOf(["append", "next", "replace", "play"]);

function playlistName(value: unknown) {
  if (typeof value !== "string" || /[\u0000-\u001f\u007f]/u.test(value))
    throw new PlaylistError("Use a name with 1 to 80 characters.");
  const name = value.trim().normalize("NFC");
  if (!name || name.length > 80)
    throw new PlaylistError("Use a name with 1 to 80 characters.");
  return name;
}

const eveningDay = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
});
eveningDay.format();
function eveningName(now: Date) {
  const began = new Date(now);
  began.setHours(began.getHours() - 5);
  return eveningDay.format(began);
}

async function body(request: Request) {
  if (
    request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  )
    throw new PlaylistError("Send a JSON object.");
  if (Number(request.headers.get("Content-Length")) > 8192)
    throw new PlaylistError("The playlist command is too large.", 413);
  const text = await request.text().catch(() => {
    throw new PlaylistError("Couldn't read the playlist command.");
  });
  if (text.length > 8192)
    throw new PlaylistError("The playlist command is too large.", 413);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new PlaylistError("Invalid JSON body.");
  }
  if (!Predicate.isObject(value))
    throw new PlaylistError("Send a JSON object.");
  return value;
}

function fields(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw new PlaylistError("Invalid playlist command.");
}

function httpUrl(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length > 8192 ||
    /[\u0000-\u0020\u007f\\]/u.test(value)
  )
    return false;
  try {
    const url = new URL(value);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function originalSource(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 8192) return false;
  return (
    /^iptv:[a-f0-9]{64}$/u.test(value) ||
    /^radio:[\w-]{1,80}$/u.test(value) ||
    httpUrl(value.startsWith("web:") ? value.slice(4) : value)
  );
}

function playlistSource(value: unknown): PlaylistSource {
  if (
    !Predicate.isObject(value) ||
    !isSourceProvider(value.provider) ||
    typeof value.url !== "string" ||
    !value.url ||
    value.url.length > 2048
  ) {
    throw new PlaylistError(
      "Choose a YouTube playlist, RaiPlay programme, StreamingCommunity film or series, 123MoviesFree film or season, AnimeSaturn or AnimeUnity anime, Bandcamp album, or SoundCloud set or profile to save."
    );
  }
  fields(value, ["provider", "url"]);
  return {
    provider: value.provider,
    url: value.url,
  };
}

function resolvedSource(
  resolve: Options["resolveSource"],
  source: PlaylistSource
): Promise<{ name: string; entries: QueueEntry[] }> {
  if (!resolve)
    return Promise.reject(
      new PlaylistError("Saving from sources is not available on this TV.", 503)
    );
  return resolve(source).catch((reason: unknown) => {
    if (reason instanceof PlaylistError) throw reason;
    if (reason instanceof ProviderError)
      throw new PlaylistError(reason.message, reason.status, { cause: reason });
    throw new PlaylistError(
      reason instanceof Error && reason.message
        ? reason.message
        : "Couldn't read this list. Try again.",
      502,
      { cause: reason }
    );
  });
}

const unsavable = () =>
  new PlaylistError("Something in Up next can't be saved. Queue it again.");

export function capturePlaylistEntry(entry: QueueEntry): QueueEntry {
  if (
    !identifier(entry.id) ||
    typeof entry.title !== "string" ||
    !entry.title.trim() ||
    entry.title.length > 300 ||
    !originalSource(entry.source)
  )
    throw unsavable();
  return {
    id: entry.id,
    title: entry.title,
    source: entry.source,
    ...(httpUrl(entry.thumbnail) ? { thumbnail: entry.thumbnail } : {}),
    ...(typeof entry.duration === "number" &&
    Number.isFinite(entry.duration) &&
    entry.duration >= 0
      ? { duration: entry.duration }
      : {}),
    ...(typeof entry.endless === "boolean" ? { endless: entry.endless } : {}),
    ...(entry.kind === "radio" ? { kind: entry.kind } : {}),
    ...(typeof entry.station?.id === "string" &&
    /^[\w-]{1,80}$/u.test(entry.station.id) &&
    typeof entry.station.name === "string"
      ? {
          station: {
            id: entry.station.id,
            name: entry.station.name.slice(0, 300),
          },
        }
      : {}),
    ...(isVideoQuality(entry.quality) ? { quality: entry.quality } : {}),
    ...(typeof entry.automaticTitle === "boolean"
      ? { automaticTitle: entry.automaticTitle }
      : {}),
    ...(typeof entry.subtitle === "string"
      ? { subtitle: entry.subtitle.slice(0, 300) }
      : {}),
    ...(typeof entry.description === "string"
      ? { description: entry.description.slice(0, 2000) }
      : {}),
    ...(entry.creator
      ? { creator: { title: entry.creator.title, url: entry.creator.url } }
      : {}),
    ...(entry.collection
      ? {
          collection: {
            title: entry.collection.title,
            url: entry.collection.url,
            ...(entry.collection.parent
              ? { parent: { ...entry.collection.parent } }
              : {}),
            ...(entry.collection.index === undefined
              ? {}
              : { index: entry.collection.index }),
          },
        }
      : {}),
  };
}

export function capturePlaylistEntries(
  entries: readonly QueueEntry[]
): QueueEntry[] {
  const queue = entries.filter((entry) => !entry.liveSourceId);
  if (!queue.length)
    throw new PlaylistError("Up next is empty. Add something first.");
  if (queue.length > 500) throw new PlaylistError("A list holds up to 500.");
  const ids = new Set(queue.map((entry) => entry.id));
  if (ids.size !== queue.length) throw unsavable();
  return queue.map(capturePlaylistEntry);
}

function sourceOf(value: string | null): PlaylistSource | null {
  const source = savedJson(value);
  return Predicate.isObject(source) &&
    isSourceProvider(source.provider) &&
    typeof source.url === "string"
    ? { provider: source.provider, url: source.url }
    : null;
}

function entriesOf({ entries }: Row): QueueEntry[] {
  const saved = savedEntries(entries);
  if (!saved) throw new Error("This list can't be read.");
  return saved;
}

function view(row: Row): SavedPlaylist {
  return {
    ...row,
    source: sourceOf(row.source),
    entries: entriesOf(row).map(
      ({ source: _source, automaticTitle: _automaticTitle, ...entry }) => entry
    ),
  };
}

const requireRevision = (row: Row, revision: unknown) => {
  if (!Number.isSafeInteger(revision) || Number(revision) < 1)
    throw new PlaylistError("Somebody changed this list meanwhile. Try again.");
  if (row.revision !== revision)
    throw new PlaylistError(CHANGED_ELSEWHERE, 409);
};

export function createPlaylists({
  databasePath,
  onChange,
  queue,
  evening = queue,
  upNext,
  loadQueue,
  resolveSource,
}: Options) {
  const db = openSaved(databasePath);
  db.exec(
    `UPDATE saved_playlists SET entries = replace(entries, '"live":true', '"endless":true') WHERE entries LIKE '%"live":true%'`
  );
  const get = (id: string) => {
    const row = db
      .query<Row, [string]>(
        `SELECT ${columns} FROM saved_playlists WHERE id = ?`
      )
      .get(id);
    if (!row) throw new PlaylistError("That list is gone.", 404);
    return row;
  };
  const isTaken = (name: string, id = "") =>
    !!db
      .query("SELECT 1 FROM saved_playlists WHERE name_key = ? AND id != ?")
      .get(name.toLowerCase(), id);
  const uniqueName = (name: string, id?: string) => {
    if (isTaken(name, id))
      throw new PlaylistError("Another list has that name.", 409);
  };
  type Size = Pick<SavedPlaylistSummary, "entryCount" | "totalDuration">;
  const sizeOf = (id: string): Size => {
    const items = entriesOf(get(id));
    return {
      entryCount: items.length,
      totalDuration: items.every(
        (item) => !item.endless && Number.isFinite(item.duration)
      )
        ? items.reduce((total, item) => total + (item.duration ?? 0), 0)
        : null,
    };
  };
  let sizes = new Map<string, Size>();
  const summaries = () => {
    const known = new Map<string, Size>();
    const lists = db
      .query<Omit<Row, "entries">, []>(
        "SELECT id, name, revision, updatedAt, source FROM saved_playlists ORDER BY name_key, id"
      )
      .all()
      .flatMap(({ source, ...list }): SavedPlaylistSummary[] => {
        const state = `${list.id} ${list.revision} ${list.updatedAt}`;
        try {
          const size = sizes.get(state) ?? sizeOf(list.id);
          known.set(state, size);
          return [{ ...list, source: sourceOf(source), ...size }];
        } catch {
          return [];
        }
      });
    sizes = known;
    return lists;
  };
  const freeName = (wanted: string) => {
    let name = wanted;
    for (let number = 2; isTaken(name); number++)
      name = `${wanted.slice(0, 75)} ${number}`;
    return name;
  };
  const selectedQueue = (scope: unknown, playedBy?: PlaybackActor) => {
    if (scope !== undefined && scope !== "upNext")
      throw new PlaylistError("Choose a valid queue scope.");
    if (scope !== "upNext")
      return evening(playedBy)
        .filter((entry) => !entry.liveSourceId)
        .slice(0, 500);
    if (!upNext)
      throw new PlaylistError("Up next is not available on this TV.", 503);
    return upNext(playedBy);
  };

  const queuedEntry = (
    entryId: unknown,
    playedBy?: PlaybackActor
  ): QueueEntry => {
    const entry = queue(playedBy).find(({ id }) => id === entryId);
    if (!entry) throw new PlaylistError("This isn't playing anymore.", 404);
    if (entry.liveSourceId)
      throw new PlaylistError("What a device shares can't be saved.");
    return { ...entry, id: SecureRandom.uuidV4Unsafe() };
  };

  return {
    take(asked: Parameters<Take>[0]) {
      const taken = takeRows(db, "saved_playlists", asked, (row) => {
        const name = freeName(String(row.name));
        return { ...row, name, name_key: name.toLowerCase() };
      });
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
    async handle(
      request: Request,
      authorize = constVoid,
      playedBy?: PlaybackActor
    ): Promise<Response> {
      const { pathname } = new URL(request.url);
      try {
        if (pathname === "/api/playlists") {
          if (request.method === "GET")
            return Response.json({
              playlists: summaries(),
              places: placesIn(db, "list"),
            });
          if (request.method !== "POST") return methods("GET, POST");
          const input = await body(request);
          authorize();
          const source =
            input.source === undefined
              ? undefined
              : playlistSource(input.source);
          const starts = input.entryId !== undefined;
          fields(
            input,
            source
              ? ["source"]
              : starts
                ? ["name", "entryId"]
                : ["name", "scope"]
          );
          const resolution = source
            ? await resolvedSource(resolveSource, source)
            : {
                name: input.name,
                entries: starts
                  ? [queuedEntry(input.entryId, playedBy)]
                  : selectedQueue(input.scope, playedBy),
              };
          if (source) authorize();
          const chosen =
            source || input.name !== undefined
              ? playlistName(resolution.name)
              : undefined;
          const entries = JSON.stringify(
            capturePlaylistEntries(resolution.entries)
          );
          const row = db.transaction(() => {
            const same =
              !chosen &&
              db
                .query<Row, [string]>(
                  `SELECT ${columns} FROM saved_playlists WHERE entries = ?`
                )
                .get(entries);
            if (same) return same;
            if (
              db
                .query<{ count: number }, []>(
                  "SELECT COUNT(*) AS count FROM saved_playlists"
                )
                .one().count >= 100
            )
              throw new PlaylistError(
                "Couch keeps up to 100 lists. Remove one first."
              );
            if (chosen) uniqueName(chosen);
            const name = chosen ?? freeName(eveningName(new Date()));
            const saved: Row = {
              id: SecureRandom.uuidV4Unsafe(),
              name,
              revision: 1,
              updatedAt: Date.now(),
              entries,
              source: source ? JSON.stringify(source) : null,
            };
            db.query(
              "INSERT INTO saved_playlists VALUES (?, ?, ?, ?, ?, ?, ?)"
            ).run(
              saved.id,
              name,
              name.toLowerCase(),
              saved.revision,
              saved.updatedAt,
              saved.entries,
              saved.source
            );
            placeList(db, saved.id);
            return saved;
          })();
          onChange();
          return Response.json({ playlist: view(row) }, { status: 201 });
        }
        const { id, load } =
          /^\/api\/playlists\/(?<id>[\w-]{1,80})(?:\/(?<load>load))?$/u.exec(
            pathname
          )?.groups ?? {};
        if (!id) throw new PlaylistError("Playlist endpoint not found.", 404);
        if (load) {
          if (request.method !== "POST") return methods("POST");
          const input = await body(request);
          authorize();
          fields(input, ["revision", "mode"]);
          const { mode } = input;
          if (!isLoadMode(mode))
            throw new PlaylistError(
              "Choose whether to add, replace or play the playlist."
            );
          const row = get(id);
          requireRevision(row, input.revision);
          const entries = entriesOf(row);
          if (!entries.length) throw new PlaylistError("This list is empty.");
          if (
            (mode === "append" || mode === "next") &&
            queue(playedBy).length + entries.length > 500
          )
            throw new PlaylistError(QUEUE_FULL);
          loadQueue(entries, mode, authorize, playedBy, row.name);
          return Response.json({ ok: true });
        }
        if (request.method === "GET")
          return Response.json({ playlist: view(get(id)) });
        if (!["POST", "DELETE"].includes(request.method))
          return methods("GET, POST, DELETE");
        const input = await body(request);
        authorize();
        const result = db.transaction(() => {
          const row = get(id);
          requireRevision(row, input.revision);
          if (request.method === "DELETE") {
            fields(input, ["revision"]);
            db.query("DELETE FROM saved_playlists WHERE id = ?").run(id);
            return { changed: true, playlist: null };
          }
          const entries = entriesOf(row);
          switch (input.operation) {
            case "rename":
              fields(input, ["revision", "operation", "name"]);
              row.name = playlistName(input.name);
              uniqueName(row.name, id);
              break;
            case "saveQueue":
              fields(input, ["revision", "operation", "scope"]);
              row.entries = JSON.stringify(
                capturePlaylistEntries(selectedQueue(input.scope, playedBy))
              );
              break;
            case "add": {
              fields(input, ["revision", "operation", "entryId"]);
              const added = queuedEntry(input.entryId, playedBy);
              if (entries.some((entry) => entry.source === added.source))
                throw new PlaylistError("It's already in this list.", 409);
              row.entries = JSON.stringify(
                capturePlaylistEntries([...entries, added])
              );
              break;
            }
            case "remove":
            case "move": {
              fields(
                input,
                input.operation === "remove"
                  ? ["revision", "operation", "entryId"]
                  : ["revision", "operation", "entryId", "beforeEntryId"]
              );
              if (!identifier(input.entryId))
                throw new PlaylistError("Choose a playlist entry.");
              const index = entries.findIndex(
                (entry) => entry.id === input.entryId
              );
              if (index < 0)
                throw new PlaylistError("It's no longer in this list.", 404);
              if (input.operation === "move") {
                if (
                  input.beforeEntryId !== null &&
                  !identifier(input.beforeEntryId)
                )
                  throw new PlaylistError("Choose a valid playlist position.");
                if (
                  input.beforeEntryId !== null &&
                  !entries.some((entry) => entry.id === input.beforeEntryId)
                )
                  throw new PlaylistError(
                    "This list changed. Try the move again.",
                    404
                  );
                if (input.entryId === input.beforeEntryId) break;
              }
              const [entry] = entries.splice(index, 1);
              if (entry && input.operation === "move")
                entries.splice(
                  input.beforeEntryId === null
                    ? entries.length
                    : entries.findIndex(
                        (other) => other.id === input.beforeEntryId
                      ),
                  0,
                  entry
                );
              row.entries = JSON.stringify(entries);
              break;
            }
            default:
              throw new PlaylistError("Choose a valid playlist operation.");
          }
          const previous = get(id);
          if (row.name === previous.name && row.entries === previous.entries)
            return { changed: false, playlist: view(row) };
          row.revision++;
          row.updatedAt = Date.now();
          db.query(
            "UPDATE saved_playlists SET name = ?, name_key = ?, revision = ?, updatedAt = ?, entries = ? WHERE id = ?"
          ).run(
            row.name,
            row.name.toLowerCase(),
            row.revision,
            row.updatedAt,
            row.entries,
            id
          );
          return { changed: true, playlist: view(row) };
        })();
        if (result.changed) onChange();
        return Response.json(
          result.playlist ? { playlist: result.playlist } : { ok: true }
        );
      } catch (error) {
        return Response.json(
          {
            error:
              error instanceof PlaylistError || error instanceof ControllerError
                ? error.message
                : "Couldn't save the list. Try again.",
          },
          {
            status:
              error instanceof PlaylistError || error instanceof ControllerError
                ? error.status
                : 500,
          }
        );
      }
    },
    close() {
      db.close();
    },
  };
}
