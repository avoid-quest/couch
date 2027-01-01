import { hasOnlySound } from "@/art-shape";
import { sourceLabel } from "@/source-label";
import { useShell } from "@/sections/shell/shell-context";
import { showsPicture } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import { canIdentify } from "../../../shared/identified-song";
import { isRadio } from "../../../shared/radio";
import { hasPicture, isAudioOnly } from "./player-presentation";
import { useWhatPlays } from "./useWhatPlays";

/** What plays, as every part of the player reads it. */
export function usePlaying() {
  const { credentials, available, active, current } = useShell();
  const { state, connected, run, tvPresentation, playerTarget, localLiveSourceId } =
    useSessionGate();
  const { show, title, episode, byline, artwork, station } = useWhatPlays();
  const player = state?.player;
  const playback = state?.playbacks?.find((playback) => playback.id === state.playback);
  // The picture shows on the Playback's picture outputs; every other window shows the artwork (#644 ticket 9).
  // An mpv channel shows its picture in mpv's own window, so this one shows the artwork.
  const separate = !!playback?.hostOnly && showsPicture(state);
  const picture = showsPicture(state) && !separate;
  // A song's source has no picture, which its tracks say only once it has loaded. A radio's archive can have one: a set
  // that was filmed.
  const music =
    !!current &&
    !current.liveSourceId &&
    hasOnlySound(sourceLabel(current.source)) &&
    !hasPicture(player?.tracks) &&
    !isRadio(current);
  // A film's tracks are known only once it has loaded: until then it isn't laid out as music.
  const isOpening =
    player?.status === "loading" &&
    !playback?.audioOnly &&
    !isRadio(current) &&
    !current?.liveSourceId;
  const soundOnly = music || (!isOpening && isAudioOnly(playback, current, player?.tracks));
  const artworkStage = soundOnly || !picture;
  return {
    credentials,
    available,
    active,
    current,
    state,
    connected,
    run,
    tvPresentation,
    playerTarget,
    player,
    show,
    title,
    episode,
    /** Whose it is, where no link says so. */
    byline,
    artwork,
    station,
    radio: isRadio(current),
    /**
     * Couch can listen to it and name its song. What a device shares comes past Core, and of music that still loads
     * nobody knows yet whether it is a song that names itself.
     */
    canIdentify:
      !!current &&
      !current.liveSourceId &&
      !(music && current.duration === undefined) &&
      canIdentify(current),
    separate,
    picture,
    /** There is no picture anywhere, not even on another device. */
    soundOnly,
    /** It stands beside its artwork: sound, or a picture that shows somewhere else. */
    artworkStage,
    /** Its picture fills this window, with the controls over it. */
    osd: !!current && !artworkStage,
    /** This device shares its own screen or sound. */
    sharing: !!localLiveSourceId,
  };
}
