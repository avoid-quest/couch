import { createHash } from "node:crypto";
import type { HistoryItem } from "../shared/viewing";
import type { PlaybackActor, PlayerState, QueueEntry } from "../shared/protocol";
import type { Store } from "./store";
import { StatusError } from "./messages";

export class ViewingError extends StatusError {}

export function playbackMediaId(entry: QueueEntry): string | null {
  if (entry.endless || entry.kind === "radio" || /^(radio|iptv):/.test(entry.source)) return null;
  if (/^(web:https?:|https?:)/.test(entry.source))
    return `media:${createHash("sha256").update(entry.source).digest("hex")}`;
  return null;
}

// Beyond the start of an HLS segment, which most sites cut every 2 to 10 seconds: the decoder begins with one it can read.
const BEFORE_BREAK_S = 10;

type ActiveProgress = {
  playbackId: string;
  profileId: string;
  item: HistoryItem;
  entry: QueueEntry;
  observed: boolean;
  /** Once it's finished: the episode after it. */
  next?: QueueEntry;
  lastSaved: string;
  lastWrite: number;
  paused: boolean;
  seek: { target: number; from: number } | null;
};

// Only player reports may change position. Commands merely request a checkpoint.
// committed(final) runs after each durable write; final marks the end of a
// viewing (stop or EOF) rather than a periodic checkpoint during playback.
// episodeAfter names the one that stands in Continue once this one is finished.
export function createProgress(
  store: Store,
  committed: (final: boolean) => void,
  now = Date.now,
  episodeAfter: (finished: QueueEntry) => QueueEntry | undefined = () => undefined,
) {
  let active: ActiveProgress | null = null;
  let pending: ActiveProgress[] = [];
  const snapshot = (progress: ActiveProgress) =>
    JSON.stringify([progress.item.position, progress.item.duration, progress.item.watched]);
  const flush = (notify = true, final = false) => {
    let saved = false;
    for (const progress of [...pending, active].filter(
      (value): value is ActiveProgress => value !== null && value.observed,
    )) {
      const value = snapshot(progress);
      if (value === progress.lastSaved) continue;
      store.saveProgress(progress.profileId, progress.item, progress.entry, progress.next);
      progress.lastWrite = now();
      progress.lastSaved = value;
      saved = true;
    }
    pending = pending.filter((progress) => snapshot(progress) !== progress.lastSaved);
    if (saved && notify) committed(final);
    return saved;
  };
  const watched = (progress: ActiveProgress) => {
    progress.item.watched = true;
    progress.item.position = 0;
    progress.next = episodeAfter(progress.entry);
  };
  return {
    get mediaId() {
      return active?.item.mediaId ?? null;
    },
    forgetProfile(id: string) {
      if (active?.profileId === id) active = null;
      pending = pending.filter((progress) => progress.profileId !== id);
    },
    discard(mediaId: string) {
      pending = pending.filter((progress) => progress.item.mediaId !== mediaId);
    },
    // Queue replacement may still fail after this checkpoint; keep observing.
    checkpoint: flush,
    begin(entry: QueueEntry, playbackId: string, profileId: string, playedBy?: PlaybackActor) {
      if (active?.observed && snapshot(active) !== active.lastSaved) pending.push(active);
      const mediaId = playbackMediaId(entry);
      active = mediaId
        ? {
            playbackId,
            profileId,
            entry: { ...entry },
            observed: false,
            lastSaved: "",
            lastWrite: -Infinity,
            paused: false,
            seek: null,
            item: {
              ...(playedBy ? { playedBy: { ...playedBy } } : {}),
              mediaId,
              title: entry.title,
              position: 0,
              duration: null,
              watched: false,
              lastPlayedAt: null,
            },
          }
        : null;
    },
    enrichEntry(entry: QueueEntry) {
      for (const progress of [...pending, active]) {
        if (progress?.entry.id !== entry.id || progress.entry.source !== entry.source) continue;
        progress.entry = { ...entry };
        progress.item.title = entry.title;
        progress.lastSaved = "";
      }
      flush();
    },
    replaceTransport(previousPlaybackId: string | null, playbackId: string, entry?: QueueEntry) {
      if (!active || active.playbackId !== previousPlaybackId) return;
      active.playbackId = playbackId;
      if (entry && playbackMediaId(entry) === active.item.mediaId) {
        active.entry = { ...entry };
        active.lastSaved = "";
      }
    },
    /** Its decoder broke where it is and would there again, so the next start is a little earlier. */
    stepBack(startedAt: number, duration: number | null) {
      if (!active) return;
      const { item, observed, seek } = active;
      // The report can't tell the place: a player that is still on its way there says 0.
      const place = seek?.target ?? (observed ? item.position : startedAt);
      item.position = Math.max(0, place - BEFORE_BREAK_S);
      item.duration ??= duration;
      item.lastPlayedAt = now();
      active.observed = true;
    },
    seek(position: number) {
      if (active) active.seek = { target: position, from: active.item.position };
    },
    observe(player: PlayerState) {
      if (
        !active ||
        player.playbackId !== active.playbackId ||
        !["playing", "paused", "ended"].includes(player.status)
      )
        return;
      if (!Number.isFinite(player.position) || player.position < 0) return;
      // Its player is there but nothing played yet, and may never: what it had is still so.
      if (!active.observed && player.seekable && player.position === 0 && player.status !== "ended")
        return;
      const duration =
        player.duration !== null && Number.isFinite(player.duration) && player.duration > 0
          ? player.duration
          : active.item.duration;
      active.item.position =
        active.item.mediaId.startsWith("media:") && !player.seekable
          ? 0
          : duration === null
            ? player.position
            : Math.min(player.position, duration);
      active.item.duration = duration;
      active.item.lastPlayedAt = now();
      active.observed = true;
      const paused = player.status === "paused";
      const seekAcknowledged =
        active.seek !== null &&
        Math.abs(player.position - active.seek.target) <= 2 &&
        (active.seek.target < active.seek.from
          ? player.position < active.seek.from
          : active.seek.target > active.seek.from
            ? player.position > active.seek.from
            : true);
      const checkpoint =
        paused !== active.paused || seekAcknowledged || now() - active.lastWrite >= 10_000;
      active.paused = paused;
      if (seekAcknowledged) active.seek = null;
      if (player.status === "ended") {
        watched(active);
        flush(true, true);
        active = null;
      } else if (checkpoint) flush();
    },
    finish(nearEnd = false, commit?: (save: () => void) => void) {
      const save = (notify = true) => {
        if (
          active?.observed &&
          nearEnd &&
          active.item.duration !== null &&
          active.item.duration >= 60 &&
          active.item.position / active.item.duration >= 0.9
        )
          watched(active);
        return flush(notify, true);
      };
      if (commit) {
        const previous = structuredClone({ active, pending });
        let saved = false;
        try {
          commit(() => {
            saved = save(false);
          });
          if (saved) committed(true);
        } catch (error) {
          ({ active, pending } = previous);
          throw error;
        }
      } else save();
      // Keep observing until all writes, including an enclosing transaction, commit.
      active = null;
    },
  };
}
