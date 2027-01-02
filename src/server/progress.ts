import { createHash } from "node:crypto";

import type {
  PlaybackActor,
  PlayerState,
  QueueEntry,
} from "../shared/protocol";
import type { HistoryItem } from "../shared/viewing";
import { StatusError } from "./messages";
import type { Store } from "./store";

export class ViewingError extends StatusError {
  override name = "ViewingError";
}

export function playbackMediaId(entry: QueueEntry): string | null {
  if (
    entry.endless ||
    entry.kind === "radio" ||
    /^(?:radio|iptv):/u.test(entry.source)
  )
    return null;
  if (/^(?:web:https?:|https?:)/u.test(entry.source))
    return `media:${createHash("sha256").update(entry.source).digest("hex")}`;
  return null;
}

const BEFORE_BREAK_S = 10;

const knownDuration = ({ duration }: PlayerState) =>
  duration !== null && Number.isFinite(duration) && duration > 0
    ? duration
    : undefined;

function placeIn(
  { mediaId, duration }: HistoryItem,
  { position, seekable }: PlayerState
) {
  if (mediaId.startsWith("media:") && !seekable) return 0;
  return duration === null ? position : Math.min(position, duration);
}

function hasArrived(
  { target, from }: { target: number; from: number },
  position: number
) {
  if (Math.abs(position - target) > 2) return false;
  if (target < from) return position < from;
  return target === from || position > from;
}

type ActiveProgress = {
  playbackId: string;
  profileId: string;
  item: HistoryItem;
  entry: QueueEntry;
  observed: boolean;
  next?: QueueEntry;
  lastSaved: string;
  lastWrite: number;
  paused: boolean;
  seek: { target: number; from: number } | null;
};

export function createProgress(
  store: Store,
  committed: (final: boolean) => void,
  now = Date.now,
  episodeAfter: (finished: QueueEntry) => QueueEntry | undefined = () =>
    undefined
) {
  let active: ActiveProgress | null = null;
  let pending: ActiveProgress[] = [];
  const snapshot = (progress: ActiveProgress) =>
    JSON.stringify([
      progress.item.position,
      progress.item.duration,
      progress.item.watched,
    ]);
  const flush = (notify = true, final = false) => {
    let saved = false;
    for (const progress of [...pending, active].filter(
      (value): value is ActiveProgress => value !== null && value.observed
    )) {
      const value = snapshot(progress);
      if (value === progress.lastSaved) continue;
      store.saveProgress(
        progress.profileId,
        progress.item,
        progress.entry,
        progress.next
      );
      progress.lastWrite = now();
      progress.lastSaved = value;
      saved = true;
    }
    pending = pending.filter(
      (progress) => snapshot(progress) !== progress.lastSaved
    );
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
    checkpoint: flush,
    begin(
      entry: QueueEntry,
      playbackId: string,
      profileId: string,
      playedBy?: PlaybackActor
    ) {
      if (active?.observed && snapshot(active) !== active.lastSaved)
        pending.push(active);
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
        if (
          progress?.entry.id !== entry.id ||
          progress.entry.source !== entry.source
        )
          continue;
        progress.entry = { ...entry };
        progress.item.title = entry.title;
        progress.lastSaved = "";
      }
      flush();
    },
    replaceTransport(
      previousPlaybackId: string | null,
      playbackId: string,
      entry?: QueueEntry
    ) {
      if (!active || active.playbackId !== previousPlaybackId) return;
      active.playbackId = playbackId;
      if (entry && playbackMediaId(entry) === active.item.mediaId) {
        active.entry = { ...entry };
        active.lastSaved = "";
      }
    },
    stepBack(startedAt: number, duration: number | null) {
      if (!active) return;
      const { item, observed, seek } = active;
      const place = seek?.target ?? (observed ? item.position : startedAt);
      item.position = Math.max(0, place - BEFORE_BREAK_S);
      item.duration ??= duration;
      item.lastPlayedAt = now();
      active.observed = true;
    },
    seek(position: number) {
      if (active)
        active.seek = { target: position, from: active.item.position };
    },
    observe(player: PlayerState) {
      if (
        !active ||
        player.playbackId !== active.playbackId ||
        !["playing", "paused", "ended"].includes(player.status)
      )
        return;
      if (!Number.isFinite(player.position) || player.position < 0) return;
      if (
        !active.observed &&
        player.seekable &&
        player.position === 0 &&
        player.status !== "ended"
      )
        return;
      const { item, seek } = active;
      item.duration = knownDuration(player) ?? item.duration;
      item.position = placeIn(item, player);
      item.lastPlayedAt = now();
      active.observed = true;
      const paused = player.status === "paused";
      const seekAcknowledged = !!seek && hasArrived(seek, player.position);
      const checkpoint =
        paused !== active.paused ||
        seekAcknowledged ||
        now() - active.lastWrite >= 10_000;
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
      active = null;
    },
  };
}
