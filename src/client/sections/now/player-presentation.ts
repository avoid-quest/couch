import type { Chapter } from "@avoid.quest/sources";

import type { ClientSessionState } from "@/session/session";
import { isToday } from "@/time-format";

import type { IdentifiedSong } from "../../../shared/identified-song";
import type {
  MediaTrack,
  PlaybackSummary,
  PlayerState,
  QueueEntry,
} from "../../../shared/protocol";
import { isRadio } from "../../../shared/radio";

export const isEndless = (entry: QueueEntry | null | undefined) =>
  !!entry?.endless || isRadio(entry);

export const hasPicture = (tracks: MediaTrack[] | undefined) =>
  !!tracks?.some((track) => track.kind === "video" && track.selected);

export const hasSubtitles = (tracks: MediaTrack[] | undefined) =>
  !!tracks?.some((track) => track.kind === "subtitle");

export function isAudioOnly(
  playback: PlaybackSummary | undefined,
  current: QueueEntry | null | undefined,
  tracks: MediaTrack[] | undefined
): boolean {
  if (playback?.liveSourceId) return !!playback.audioOnly;
  return (
    !!playback?.audioOnly ||
    isRadio(current) ||
    (!!tracks?.some((track) => track.kind === "audio") && !hasPicture(tracks))
  );
}

export function heardIn(
  songs: IdentifiedSong[],
  what: { radio: boolean; title?: string; show?: string; mediaId?: string },
  now = Date.now()
) {
  const found = songs.filter(({ track }) => track);
  if (what.radio)
    return found.filter(
      ({ heardIn: { title, programme }, sampledAt }) =>
        title === what.title &&
        programme === what.show &&
        (what.show || isToday(sampledAt, now))
    );
  return found
    .filter(({ heardIn: { mediaId } }) => mediaId && mediaId === what.mediaId)
    .toSorted((a, b) => (a.heardIn.position ?? 0) - (b.heardIn.position ?? 0));
}

export const hasChapters = <
  Player extends Pick<PlayerState, "chapters" | "playbackId" | "seekable">,
>(
  player: Player
): player is Player & { chapters: readonly Chapter[]; playbackId: string } =>
  !!player.chapters?.length && !!player.playbackId && player.seekable;

export function chapterAt(chapters: PlayerState["chapters"], second: number) {
  const index =
    chapters?.findLastIndex(({ startSec }) => startSec <= second) ?? -1;
  return { index, name: chapterName(chapters, index) };
}
export const chapterName = (chapters: PlayerState["chapters"], index: number) =>
  chapters?.[index] && (chapters[index].title || `Chapter ${index + 1}`);

export function comesNext(state: ClientSessionState | null | undefined) {
  const index =
    state?.queue.findIndex((entry) => entry.id === state.currentEntryId) ?? -1;
  return (
    state?.queue[index + 1] ??
    (state?.autoplay?.enabled ? state.autoplay.upcoming[0] : undefined)
  );
}
