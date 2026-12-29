import { createNowPlayingHold } from "@avoid.quest/media/playback";
import { useContext, useEffect, useEffectEvent } from "react";
import type { Action } from "../../shared/protocol";
import { playbackCapabilities } from "@/components/PlaybackTransport";
import { useRadioClock } from "@/radio-clock";
import { isRadio, freshRadioProgramme } from "../../shared/radio";
import { useSessionGate } from "./session-context";
import { PlaybackClockContext, positionAt } from "./playback-clock";
import { livePlayback } from "./playback-controls";
import { liveTitle } from "../../shared/live-input";
import { deviceId } from "./device-id";
import { couchApp } from "./native-context";
import { useHere } from "./here";
import { fxActive } from "../../shared/fx";
import { coverAt } from "@/cover";

const actions = [
  "play",
  "pause",
  "stop",
  "nexttrack",
  "seekto",
  "seekbackward",
  "seekforward",
] as const;

// Chromium shows a page in the system's Now Playing (macOS Now Playing, Windows media controls, Linux MPRIS), and
// sends it the media keys, only while one of its media elements holds sound. Synced sound and Live play through Web
// Audio, which leaves Now Playing as soon as it pauses, and a device that only controls plays nothing, so a silent
// element holds the page's place and follows Play and Pause.
// At volume 0, unmuted, the element still counts as media for Now Playing but opens no audio stream, so the
// computer can still sleep while a controller window holds it; without a source it leaves Now Playing.
const nowPlaying = createNowPlayingHold();
type Hold = "playing" | "paused" | null;
const holdNowPlaying = (hold: Hold) => {
  if (hold === "playing") nowPlaying.start();
  else if (hold === "paused") nowPlaying.pause();
  else nowPlaying.stop();
};

/**
 * What that element does for a Playback that sounds here; undefined leaves it as it is.
 * With the screen off Android cuts the network of a page where nothing plays. Core stops one song before it sends the
 * next, so there the element plays along with every song, and while the next one loads.
 * Elsewhere the player's own element is enough once it has played. A room left alone loads the item paused after its
 * group had it, so until then this one keeps the place.
 */
export function holdOf(
  now: { ownElement: boolean; playing: boolean; loading: boolean },
  isAndroid = /android/i.test(navigator.userAgent),
): Hold | undefined {
  if (now.playing) return now.ownElement && !isAndroid ? null : "playing";
  return isAndroid && now.loading ? undefined : "paused";
}

// Media Session feeds the system's media keys and Now Playing with the Playback this page plays or, in the desktop
// app, controls.
export function useMediaSession() {
  const { state, connected, run } = useSessionGate();
  // Core's anchor, not a position that ticks: the browser moves the position on at its rate itself, so
  // it's set again only when the anchor changes. Set every second, it made Android update its media
  // notification every second; on the rig a phone in a relaxed group lost sound once a second then.
  const clock = useContext(PlaybackClockContext);
  const player = state?.player;
  const current = state?.queue.find((entry) => entry.id === state.currentEntryId);
  // A joined Live Source owns system controls, independently of the ordinary queue.
  const listening = livePlayback(state) && !!state?.controls?.leave;
  const source = listening
    ? state?.liveSources?.find(
        (source) =>
          source.id ===
          state.playbacks?.find((playback) => playback.id === state.playback)?.liveSourceId,
      )
    : undefined;
  // Disconnected, Couch can't run a command or know what plays, so Now Playing lets go until it reconnects.
  const playbackId =
    connected &&
    player?.playbackId &&
    (listening || (current && ["playing", "paused", "loading"].includes(player.status)))
      ? player.playbackId
      : null;
  // Core sends the station's or channel's programme, from its guide, with the Playback.
  const now = useRadioClock([], state?.radioProgramme);
  const programme =
    state?.radioProgramme?.playbackId === playbackId
      ? freshRadioProgramme(state?.radioProgramme, now)
      : null;
  // A Twitch stream's subtitle is its game and how many watch, not who: its channel (the item's title) is the artist,
  // and what it streams now the title.
  const stream =
    !!current?.endless &&
    /^(?:web:)?https:\/\/(?:www\.)?twitch\.tv\//.test(current.source) &&
    !player?.nowPlaying;
  const title = listening
    ? source
      ? liveTitle(source)
      : "Couch Live"
    : (programme?.title ??
      player?.nowPlaying?.title ??
      (stream ? current?.description || current?.title : current?.title) ??
      "");
  const station = current?.station?.name;
  const otherStation = station && station !== title ? station : "";
  // A show or song with no artist names its station or channel instead, and then not again as its album.
  const artist = listening
    ? (source?.metadata?.description ?? "")
    : (programme?.artist ??
      player?.nowPlaying?.artist ??
      (stream ? current?.title : current?.subtitle) ??
      current?.creator?.title ??
      otherStation);
  // A station's show or song names the station as its album; an episode names its series.
  const album = listening
    ? ""
    : (programme?.album ??
      (otherStation
        ? otherStation === artist
          ? ""
          : otherStation
        : (current?.collection?.parent?.title ?? current?.collection?.title ?? "")));
  const artwork = listening
    ? null
    : (coverAt(
        programme?.artworkUrl ?? current?.thumbnail,
        programme?.images ?? current?.images,
        512,
      ) ?? null);
  const live = listening || !!current?.endless || isRadio(current);
  const duration = live
    ? null
    : clock.playbackId === playbackId
      ? (clock.duration ?? current?.duration ?? null)
      : (current?.duration ?? null);
  const { playing, transportReady, pausable, seekable, nextReady, hasNext, stoppable } =
    playbackCapabilities(state, connected);
  // Unhandled, Play, Pause and Stop would pause or play this page's elements behind Core's back (on Android the SDK's
  // silent keep-alive element) while the sound plays on, so while something plays, those it can't use now do nothing.
  const inert = playbackId
    ? new Set<MediaSessionAction>(["play", "pause", "stop"])
    : new Set<MediaSessionAction>();
  const allowed = listening
    ? {
        play: false,
        pause: false,
        stop: false,
        nexttrack: false,
        seekto: false,
        seekbackward: false,
        seekforward: false,
      }
    : {
        play: transportReady && pausable,
        pause: transportReady && pausable,
        stop: stoppable,
        nexttrack: nextReady && hasNext,
        seekto: transportReady && seekable,
        seekbackward: transportReady && seekable,
        seekforward: transportReady && seekable,
      };

  const act = useEffectEvent((action: MediaSessionAction, details: MediaSessionActionDetails) => {
    if (!playbackId || !allowed[action as keyof typeof allowed]) return;
    const seek = (to: number) =>
      ({
        type: "seek",
        playbackId,
        position: Math.max(0, Math.min(duration ?? Infinity, to)),
      }) satisfies Action;
    const command: Action | null =
      action === "play" || action === "pause"
        ? { type: "pause", playbackId, paused: action === "pause" }
        : action === "stop"
          ? { type: "stop", playbackId }
          : action === "nexttrack"
            ? { type: "next", playbackId }
            : action === "seekto" && Number.isFinite(details.seekTime)
              ? seek(details.seekTime!)
              : action === "seekbackward" || action === "seekforward"
                ? {
                    type: "seek",
                    playbackId,
                    position: (action === "seekbackward" ? -1 : 1) * (details.seekOffset ?? 10),
                    relative: true,
                  }
                : null;
    if (command) void run(command);
  });
  const handlers = actions
    .map((action) => allowed[action] || (inert.has(action) && "inert"))
    .join();
  // This device plays the Playback, or it is the desktop app: one person's computer, where Now Playing and the media
  // keys follow the Playback its window controls wherever it plays. Outside the app, a phone or a browser tab claims
  // them only while it plays the sound: a phone that only shows the picture or controls would take the system's audio
  // from the person's own music.
  const here =
    listening ||
    !!state?.outputs?.some(
      (output) =>
        output.deviceId === deviceId() && (output.sound || (!!couchApp && output.picture)),
    );
  // An item this device hears by itself plays through the player's own element, which Chromium already shows; the
  // compressor and FX, like synced sound, play it through Web Audio, and its graph keeps the element after it is turned off.
  const summary = state?.playbacks?.find((playback) => playback.id === state.playback);
  const { throughWebAudio } = useHere(playbackId);
  const ownElement =
    !listening &&
    summary?.delivery === "direct" &&
    !state?.compressor?.enabled &&
    !fxActive(state?.fx) &&
    !throughWebAudio &&
    !!state?.outputs?.some((output) => output.deviceId === deviceId() && output.sound);
  const loading = player?.status === "loading";
  const hold =
    playbackId && (here || (couchApp && !couchApp.tvPresentation))
      ? holdOf({ ownElement, playing: listening || playing, loading })
      : null;
  useEffect(() => {
    if (hold !== undefined) holdNowPlaying(hold);
  }, [hold]);
  useEffect(() => () => holdNowPlaying(null), []);
  useEffect(() => {
    for (const action of actions)
      navigator.mediaSession?.setActionHandler(
        action,
        allowed[action] ? (details) => act(action, details) : inert.has(action) ? () => {} : null,
      );
    return () => {
      for (const action of actions) navigator.mediaSession?.setActionHandler(action, null);
    };
  }, [handlers]);
  useEffect(() => {
    if (!navigator.mediaSession) return;
    navigator.mediaSession.metadata = playbackId
      ? new MediaMetadata({ title, artist, album, artwork: artwork ? [{ src: artwork }] : [] })
      : null;
  }, [playbackId, title, artist, album, artwork]);
  useEffect(() => {
    if (!navigator.mediaSession) return;
    navigator.mediaSession.playbackState = !playbackId
      ? "none"
      : listening || playing
        ? "playing"
        : "paused";
    if (playbackId && duration && Number.isFinite(duration))
      navigator.mediaSession.setPositionState({
        duration,
        position: Math.min(clock.playbackId === playbackId ? positionAt(clock) : 0, duration),
        playbackRate: player?.speed || 1,
      });
    // A station or a share has no position. Zero length is what Chromium tells the system when it knows none; with
    // none from the page, it would show the silent element's 10 s.
    else if (playbackId) navigator.mediaSession.setPositionState({ duration: 0, position: 0 });
    else navigator.mediaSession.setPositionState();
  }, [
    playbackId,
    listening,
    playing,
    player?.speed,
    clock.playbackId,
    clock.position,
    clock.at,
    clock.rate,
    duration,
  ]);
}
