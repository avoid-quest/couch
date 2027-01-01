import { hasPicture, isAudioOnly } from "@/sections/now/player-presentation";
import type { PlaybackSummary, PlayerState } from "../../../shared/protocol";

type PlaysAs = "heard" | "seen" | undefined;

/** What this device gets of what plays, if it would show its picture; nothing while that isn't known, as one loads. */
export function heardOrSeen(
  player: Pick<PlayerState, "status" | "tracks"> | undefined,
  playback: PlaybackSummary | undefined,
  showsPicture: boolean,
): PlaysAs {
  if (!showsPicture) return undefined;
  if (!playback?.audioOnly && hasPicture(player?.tracks)) return "seen";
  return player?.status === "playing" && isAudioOnly(playback, null, player.tracks)
    ? "heard"
    : undefined;
}

/**
 * Whether the player opens by itself. Whoever left a film for Home stays there, and so does who starts something by hand:
 * that opens the player at once, or not. But nobody on a TV left the picture that follows a song, so that one opens.
 */
export function pictureFollows(
  wasHeard: boolean,
  now: PlaysAs,
  { isTv, isByHand }: { isTv: boolean; isByHand: boolean },
) {
  if (now === "heard") return { wasHeard: true, opens: false };
  if (isByHand) return { wasHeard: false, opens: false };
  return now === "seen" ? { wasHeard: false, opens: wasHeard && isTv } : { wasHeard, opens: false };
}
