import { Predicate } from "effect";
import { SecureRandom } from "effect/crypto";
import { constVoid } from "effect/Function";

import type {
  PlaylistLoadMode,
  PlaylistSource,
  SavedPlaylist,
  SavedPlaylistSummary,
} from "../shared/playlists";
import type { PlaybackActor, QueueEntry } from "../shared/protocol";
import { ControllerError } from "./devices";
import { CHANGED_ELSEWHERE, methodNotAllowed, QUEUE_FULL } from "./messages";
import {
  capturePlaylistEntries,
  movedEntry,
  withoutEntry,
} from "./playlist-entries";
import {
  body,
  fields,
  isLoadMode,
  isSourceProvider,
  PlaylistError,
  playlistName,
  playlistSource,
} from "./playlist-request";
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

const columns = "id, name, revision, updatedAt, source, entries";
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

  async function create(
    request: Request,
    authorize: () => void,
    playedBy?: PlaybackActor
  ) {
    const input = await body(request);
    authorize();
    const source =
      input.source === undefined ? undefined : playlistSource(input.source);
    const starts = input.entryId !== undefined;
    fields(
      input,
      source ? ["source"] : starts ? ["name", "entryId"] : ["name", "scope"]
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
    const entries = JSON.stringify(capturePlaylistEntries(resolution.entries));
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
      db.query("INSERT INTO saved_playlists VALUES (?, ?, ?, ?, ?, ?, ?)").run(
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

  async function load(
    request: Request,
    id: string,
    authorize: () => void,
    playedBy?: PlaybackActor
  ) {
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

  function edit(
    row: Row,
    input: Record<string, unknown>,
    playedBy?: PlaybackActor
  ) {
    const entries = entriesOf(row);
    const allow = (...more: string[]) =>
      fields(input, ["revision", "operation", ...more]);
    switch (input.operation) {
      case "rename":
        allow("name");
        row.name = playlistName(input.name);
        uniqueName(row.name, row.id);
        break;
      case "saveQueue":
        allow("scope");
        row.entries = JSON.stringify(
          capturePlaylistEntries(selectedQueue(input.scope, playedBy))
        );
        break;
      case "add": {
        allow("entryId");
        const added = queuedEntry(input.entryId, playedBy);
        if (entries.some((entry) => entry.source === added.source))
          throw new PlaylistError("It's already in this list.", 409);
        row.entries = JSON.stringify(
          capturePlaylistEntries([...entries, added])
        );
        break;
      }
      case "remove":
        allow("entryId");
        row.entries = JSON.stringify(withoutEntry(entries, input.entryId));
        break;
      case "move": {
        allow("entryId", "beforeEntryId");
        const moved = movedEntry(entries, input.entryId, input.beforeEntryId);
        if (moved) row.entries = JSON.stringify(moved);
        break;
      }
      default:
        throw new PlaylistError("Choose a valid playlist operation.");
    }
  }

  async function change(
    request: Request,
    id: string,
    authorize: () => void,
    playedBy?: PlaybackActor
  ) {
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
      const { name, entries } = row;
      edit(row, input, playedBy);
      if (row.name === name && row.entries === entries)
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
  }

  return {
    take(this: void, asked: Parameters<Take>[0]) {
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
      const { method } = request;
      try {
        if (pathname === "/api/playlists") {
          if (method === "GET")
            return Response.json({
              playlists: summaries(),
              places: placesIn(db, "list"),
            });
          if (method !== "POST") return methodNotAllowed("GET, POST");
          return await create(request, authorize, playedBy);
        }
        const { id, loads } =
          /^\/api\/playlists\/(?<id>[\w-]{1,80})(?:\/(?<loads>load))?$/u.exec(
            pathname
          )?.groups ?? {};
        if (!id) throw new PlaylistError("Playlist endpoint not found.", 404);
        if (loads)
          return method === "POST"
            ? await load(request, id, authorize, playedBy)
            : methodNotAllowed("POST");
        if (method === "GET") return Response.json({ playlist: view(get(id)) });
        if (method !== "POST" && method !== "DELETE")
          return methodNotAllowed("GET, POST, DELETE");
        return await change(request, id, authorize, playedBy);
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
