import { hasOnlySound } from "@/art-shape";
import { useShell } from "@/sections/shell/shell-context";
import { showsPicture } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import { sourceLabel } from "@/source-label";

import { canIdentify } from "../../../shared/identified-song";
import { isRadio } from "../../../shared/radio";
import { hasPicture, isAudioOnly } from "./player-presentation";
import { useWhatPlays } from "./useWhatPlays";

export function usePlaying() {
  const { credentials, available, active, current } = useShell();
  const {
    state,
    connected,
    run,
    tvPresentation,
    playerTarget,
    localLiveSourceId,
  } = useSessionGate();
  const { show, title, episode, byline, artwork, station } = useWhatPlays();
  const player = state?.player;
  const playback = state?.playbacks?.find(
    (playback) => playback.id === state.playback
  );
  const separate = !!playback?.hostOnly && showsPicture(state);
  const picture = showsPicture(state) && !separate;
  const music =
    !!current &&
    !current.liveSourceId &&
    hasOnlySound(sourceLabel(current.source)) &&
    !hasPicture(player?.tracks) &&
    !isRadio(current);
  const isOpening =
    player?.status === "loading" &&
    !playback?.audioOnly &&
    !isRadio(current) &&
    !current?.liveSourceId;
  const soundOnly =
    music || (!isOpening && isAudioOnly(playback, current, player?.tracks));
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
    byline,
    artwork,
    station,
    radio: isRadio(current),
    canIdentify:
      !!current &&
      !current.liveSourceId &&
      !(music && current.duration === undefined) &&
      canIdentify(current),
    separate,
    picture,
    soundOnly,
    artworkStage,
    osd: !!current && !artworkStage,
    sharing: !!localLiveSourceId,
  };
}
