import { Predicate } from "effect";
import { SecureRandom } from "effect/crypto";

import type { ForLaterReference } from "../shared/for-later";
import type { PlaybackActor, QueueEntry } from "../shared/protocol";
import { maxCollectionIndex } from "../shared/providers";
import { ControllerError, settingField } from "./devices";
import { PLAY_CANCELED } from "./messages";
import { capturePlaylistEntry } from "./playlists";
import { playbackMediaId } from "./progress";
import { takeRows, type Take } from "./saved";
import { savedEntry } from "./saved-entry";
import { openSaved, placesIn, topPlace } from "./saved-order";

type WebReference = Extract<ForLaterReference, { kind: "web" }>;
type Options = {
  databasePath: string;
  onChange: () => void;
  lookup: (
    reference: Extract<ForLaterReference, { kind: "queue" }>
  ) => Promise<QueueEntry>;
  webMetadata?: (
    url: string,
    collection?: WebReference["collection"]
  ) => Pick<
    QueueEntry,
    | "subtitle"
    | "description"
    | "thumbnail"
    | "images"
    | "collection"
    | "creator"
  >;
  isLiked?: (mediaId: string) => boolean;
  reservePlay: (playedBy?: PlaybackActor) => number;
  prepare: (entry: QueueEntry) => Promise<void>;
  enqueue: (
    entry: QueueEntry,
    intent: number | undefined,
    authorize: () => void,
    playedBy?: PlaybackActor,
    placement?: "next"
  ) => void;
};
type Row = { id: string; entry: string };
const publicItem = (entry: QueueEntry) => {
  const { source, automaticTitle: _automaticTitle, ...item } = entry;
  return {
    ...item,
    ...(source.startsWith("web:") ? { url: source.slice(4) } : {}),
  };
};

const invalidItem = () => new ControllerError("Choose an item to save.");
const isLink = (value: unknown): value is string => {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    /[\u0000-\u001f\u007f\\]/.test(value)
  )
    return false;
  const url = URL.parse(value);
  return (
    !!url &&
    ["http:", "https:"].includes(url.protocol) &&
    !url.username &&
    !url.password
  );
};

function webCollection(value: unknown): WebReference["collection"] {
  if (value === undefined) return undefined;
  if (
    !Predicate.isObject(value) ||
    typeof value.url !== "string" ||
    value.url.length > 2048
  )
    throw invalidItem();
  const { url, index } = value;
  if (index === undefined) return { url };
  if (
    typeof index !== "number" ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index > maxCollectionIndex
  )
    throw invalidItem();
  return { url, index };
}

function webReference({
  url,
  title,
  thumbnail,
  duration,
  collection,
}: Record<string, unknown>) {
  if (!isLink(url) || typeof title !== "string") throw invalidItem();
  if (thumbnail !== undefined && !isLink(thumbnail)) throw invalidItem();
  if (
    duration !== undefined &&
    (typeof duration !== "number" ||
      !Number.isFinite(duration) ||
      duration < 0 ||
      duration > 86_400)
  )
    throw invalidItem();
  return {
    url,
    title,
    thumbnail,
    duration,
    collection: webCollection(collection),
  };
}

const isQueueReference = (
  value: unknown
): value is Extract<ForLaterReference, { kind: "queue" }> =>
  Predicate.isObject(value) &&
  Object.keys(value).length === 2 &&
  value.kind === "queue" &&
  typeof value.id === "string" &&
  /^[\w-]{1,80}$/.test(value.id);

export function createForLater({
  databasePath,
  onChange,
  lookup,
  isLiked = () => false,
  prepare,
  reservePlay,
  enqueue,
  webMetadata,
}: Options) {
  const db = openSaved(databasePath);
  db.exec(
    `UPDATE for_later SET entry = replace(entry, '"live":true', '"endless":true') WHERE entry LIKE '%"live":true%'`
  );
  const get = (id: string) => {
    const row = db
      .query<Row, [string]>("SELECT id, entry FROM for_later WHERE id = ?")
      .get(id);
    if (!row) throw new ControllerError("It's no longer in Saved.", 404);
    const entry = savedEntry(row.entry);
    if (!entry) throw new Error("This saved item can't be read.");
    return entry;
  };
  const askedEntry = async (reference: unknown): Promise<QueueEntry> => {
    if (Predicate.isObject(reference) && reference.kind === "web") {
      const { url, title, thumbnail, duration, collection } =
        webReference(reference);
      return {
        id: SecureRandom.uuidV4Unsafe(),
        title: title.trim().slice(0, 300),
        source: `web:${url}`,
        ...(thumbnail ? { thumbnail } : {}),
        ...(duration === undefined ? {} : { duration }),
        ...webMetadata?.(url, collection),
      };
    }
    if (!isQueueReference(reference))
      throw new ControllerError("Choose a queue item to save.");
    const found = await lookup(reference);
    return capturePlaylistEntry({
      ...found,
      id: SecureRandom.uuidV4Unsafe(),
    });
  };
  return {
    take(asked: Parameters<Take>[0]) {
      const taken = takeRows(db, "for_later", asked);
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
      authorize = () => {},
      playedBy?: PlaybackActor
    ): Promise<Response> {
      const path = new URL(request.url).pathname;
      try {
        authorize();
        if (path === "/api/for-later") {
          if (request.method === "GET")
            return Response.json({
              items: db
                .query<Row & { watched: number | null }, []>(
                  "SELECT id, entry, watched FROM for_later ORDER BY position, id"
                )
                .all()
                .flatMap(({ entry, watched }) => {
                  try {
                    const saved = savedEntry(entry);
                    return saved
                      ? [
                          {
                            ...publicItem(saved),
                            ...(watched ? { watched: true } : {}),
                          },
                        ]
                      : [];
                  } catch {
                    return [];
                  }
                }),
              places: placesIn(db, "later"),
            });
          if (request.method !== "POST")
            return new Response(null, {
              status: 405,
              headers: { Allow: "GET, POST" },
            });
          const reference = await settingField(request, "reference");
          authorize();
          const entry = await askedEntry(reference);
          authorize();
          const mediaId = playbackMediaId(entry);
          const result = db.transaction(() => {
            const existing = db
              .query<Row, [string]>(
                "SELECT id, entry FROM for_later WHERE source = ?"
              )
              .get(entry.source);
            if (existing)
              return {
                item: publicItem(savedEntry(existing.entry) ?? entry),
                changed: false,
              };
            if (
              db
                .query<{ count: number }, []>(
                  "SELECT COUNT(*) AS count FROM for_later"
                )
                .get()!.count >= 500
            )
              throw new ControllerError(
                "Saved is full (500). Remove something first."
              );
            db.query(
              "INSERT INTO for_later (id, source, entry, savedAt, position, watched) VALUES (?, ?, ?, ?, ?, ?)"
            ).run(
              entry.id,
              entry.source,
              JSON.stringify(entry),
              Date.now(),
              topPlace(db),
              mediaId && isLiked(mediaId) ? null : 0
            );
            return { item: publicItem(entry), changed: true };
          })();
          if (result.changed) onChange();
          return Response.json(
            { item: result.item, isNew: result.changed },
            { status: result.changed ? 201 : 200 }
          );
        }
        const match = /^\/api\/for-later\/([\w-]{1,80})(?:\/(load))?$/.exec(
          path
        );
        if (!match)
          throw new ControllerError("For later endpoint not found.", 404);
        const id = match[1]!;
        if (match[2]) {
          if (request.method !== "POST")
            return new Response(null, {
              status: 405,
              headers: { Allow: "POST" },
            });
          const mode = await settingField(request, "mode");
          authorize();
          if (mode !== "play" && mode !== "append" && mode !== "next")
            throw new ControllerError("Choose Play or Add to Up next.");
          const entry = get(id);
          await prepare(entry);
          authorize();
          get(id);
          enqueue(
            { ...entry, id: SecureRandom.uuidV4Unsafe() },
            mode === "play" ? reservePlay(playedBy) : undefined,
            authorize,
            playedBy,
            mode === "next" ? "next" : undefined
          );
          return Response.json({ ok: true });
        }
        if (request.method !== "DELETE")
          return new Response(null, {
            status: 405,
            headers: { Allow: "DELETE" },
          });
        const { changes } = db
          .query("DELETE FROM for_later WHERE id = ?")
          .run(id);
        if (changes) onChange();
        return Response.json({ ok: true });
      } catch (error) {
        if (error instanceof Error && error.message === PLAY_CANCELED)
          return Response.json({ error: error.message }, { status: 409 });
        return Response.json(
          {
            error:
              error instanceof ControllerError
                ? error.message
                : "Couldn't open this. It may have been removed.",
          },
          { status: error instanceof ControllerError ? error.status : 409 }
        );
      }
    },
    close() {
      db.close();
    },
  };
}
