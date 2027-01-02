import { hasOnlySound } from "@/art-shape";
import { useShell } from "@/sections/shell/shell-context";
import { showsPicture } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import { sourceLabel } from "@/source-label";

import { canIdentify } from "../../../shared/identified-song";
import { isRadio } from "../../../shared/radio";
import { hasPicture, isAudioOnly } from "./player-presentation";
import { useWhatPlays } from "./useWhatPlays";

type State = ReturnType<typeof useSessionGate>["state"];
type Current = ReturnType<typeof useShell>["current"];

const isMusic = (state: State, current: NonNullable<Current>) =>
  !current.liveSourceId &&
  !isRadio(current) &&
  hasOnlySound(sourceLabel(current.source)) &&
  !hasPicture(state?.player.tracks);

function whatIsSeen(state: State, current: Current, isSong: boolean) {
  const player = state?.player;
  const playback = state?.playbacks?.find((item) => item.id === state.playback);
  const isShownHere = showsPicture(state);
  const separate = !!playback?.hostOnly && isShownHere;
  const picture = isShownHere && !separate;
  const isOpening =
    player?.status === "loading" &&
    !playback?.audioOnly &&
    !isRadio(current) &&
    !current?.liveSourceId;
  const soundOnly =
    isSong || (!isOpening && isAudioOnly(playback, current, player?.tracks));
  return { separate, picture, soundOnly, artworkStage: soundOnly || !picture };
}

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
  const isSong = !!current && isMusic(state, current);
  const seen = whatIsSeen(state, current, isSong);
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
    player: state?.player,
    ...useWhatPlays(),
    radio: isRadio(current),
    canIdentify:
      !!current &&
      !current.liveSourceId &&
      !(isSong && current.duration === undefined) &&
      canIdentify(current),
    ...seen,
    osd: !!current && !seen.artworkStage,
    sharing: !!localLiveSourceId,
  };
}
