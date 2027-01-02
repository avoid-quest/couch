import type { QueueEntry } from "../shared/protocol";
import { isVideoQuality } from "../shared/video-quality";
import { identifier, PlaylistError } from "./playlist-request";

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

const unsavable = () =>
  new PlaylistError("Something in Up next can't be saved. Queue it again.");

const captureStation = ({ station }: QueueEntry) =>
  typeof station?.id === "string" &&
  /^[\w-]{1,80}$/u.test(station.id) &&
  typeof station.name === "string"
    ? { station: { id: station.id, name: station.name.slice(0, 300) } }
    : {};

function captureCollection({
  collection,
}: QueueEntry): Pick<QueueEntry, "collection"> {
  if (!collection) return {};
  const { title, url, parent, index } = collection;
  return {
    collection: {
      title,
      url,
      ...(parent ? { parent: { ...parent } } : {}),
      ...(index === undefined ? {} : { index }),
    },
  };
}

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
    ...captureStation(entry),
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
    ...captureCollection(entry),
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

function placeOf(entries: QueueEntry[], id: unknown) {
  if (!identifier(id)) throw new PlaylistError("Choose a playlist entry.");
  const index = entries.findIndex((entry) => entry.id === id);
  if (index < 0) throw new PlaylistError("It's no longer in this list.", 404);
  return index;
}

export const withoutEntry = (entries: QueueEntry[], id: unknown) =>
  entries.toSpliced(placeOf(entries, id), 1);

export function movedEntry(
  entries: QueueEntry[],
  id: unknown,
  beforeId: unknown
) {
  const index = placeOf(entries, id);
  if (beforeId !== null && !identifier(beforeId))
    throw new PlaylistError("Choose a valid playlist position.");
  if (beforeId !== null && !entries.some((entry) => entry.id === beforeId))
    throw new PlaylistError("This list changed. Try the move again.", 404);
  if (id === beforeId) return;
  const others = entries.toSpliced(index, 1);
  return others.toSpliced(
    beforeId === null
      ? others.length
      : others.findIndex((entry) => entry.id === beforeId),
    0,
    ...entries.slice(index, index + 1)
  );
}
