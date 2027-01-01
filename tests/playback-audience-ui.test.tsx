import { expect, mock, test } from "bun:test";

import type { PlayerMedia, VideoPlayerProps } from "@avoid.quest/ui/video";
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { deviceId, loadDeviceId } from "../src/client/session/device-id";
import { SessionGateContext } from "../src/client/session/gate-context";
import type { ClientSessionState } from "../src/client/session/session";
import type { SessionGateValue } from "../src/client/session/session-context";
import type { useCouchHotkeys } from "../src/client/useCouchHotkeys";
import type { Action, PlaybackControls } from "../src/shared/protocol";
import { present, standIn } from "./values.fixture";

const effects: (() => void | (() => void))[] = [];
const react = await import("react");
void mock.module("react", () => ({
  ...react,
  useEffect: (effect: () => void | (() => void)) => effects.push(effect),
  useEffectEvent: (callback: unknown) => callback,
}));
await loadDeviceId();
const here = deviceId();
const sent: Action[] = [];
const audience: PlaybackControls = {
  programme: false,
  queue: false,
  seek: false,
  speed: false,
  audioDelay: false,
  subtitleDelay: false,
  leave: true,
};
let state = fixture();
const run = (action: Action) =>
  Promise.try(() => {
    sent.push(action);
    return true;
  });
let connected = true;
const draw = (page: ReactNode) =>
  renderToStaticMarkup(
    <SessionGateContext
      value={standIn<SessionGateValue>({
        state,
        connected,
        run,
        credentials: { origin: "http://couch", token: "test" },
      })}
    >
      {page}
    </SessionGateContext>
  );
const videojs = await import("@videojs/react");
void mock.module("@videojs/react", () => ({
  ...videojs,
  useMedia: () => null,
}));
const query = await import("@tanstack/react-query");
void mock.module("@tanstack/react-query", () => ({
  ...query,
  queryOptions: (options: unknown) => options,
  useQuery: () => ({ data: {} }),
  useMutation: () => ({ isPending: false }),
}));
void mock.module("../src/client/radio-clock", () => ({
  useRadioClock: () => 0,
}));
void mock.module("../src/client/sections/shell/shell-context", () => ({
  useShell: () => ({
    section: "Home",
    current: state.queue.find((entry) => entry.id === state.currentEntryId),
  }),
}));
let bindings: Parameters<typeof useCouchHotkeys>[0] = [];
void mock.module("../src/client/useCouchHotkeys", () => ({
  useCouchHotkeys: (shortcuts: typeof bindings) => {
    bindings = shortcuts;
  },
}));
const play = mock(() => {}),
  pause = mock(() => {}),
  seek = mock((_at: number) => {});
let steered: PlayerMedia | null = null;
const video = await import("@avoid.quest/ui/video");
void mock.module("@avoid.quest/ui/video", () => ({
  ...video,
  VideoPlayer: ({ media, children }: VideoPlayerProps) => {
    steered = media;
    return children;
  },
  VolumeControl: () => null,
  usePictureKey: () => () => false,
  useVideoPlayer: () => ({
    state: {
      paused: state.player.status === "paused",
      currentTime: 20,
      play,
      pause,
      seek,
    },
  }),
}));
const held: unknown[][] = [];
void mock.module("../src/client/session/now-playing", () => ({
  holdNowPlaying: (...wanted: unknown[]) => held.push(wanted),
  hearLive() {},
  loseLive() {},
  playAgain() {},
}));
const { PlayButton, PlaybackVolume, StopPlayback } =
  await import("../src/client/components/PlaybackTransport");
const { CouchPlayer } = await import("../src/client/components/CouchPlayer");
const { CouchMedia } = await import("../src/client/session/couch-media");
const { ListenButton } =
  await import("../src/client/sections/live/ListenButton");
const { listeningNow, listeningWords, useListening } =
  await import("../src/client/sections/live/useListening");
const { StopButton } = await import("../src/client/components/StopButton");
const { KeyboardShortcuts } =
  await import("../src/client/sections/shell/KeyboardShortcuts");
const { useMediaSession } = await import("../src/client/session/media-session");
const { useLiveSourceHits } =
  await import("../src/client/sections/find/useLiveSourceHits");

function fixture(): ClientSessionState {
  const outputs = [{ deviceId: here, picture: false, sound: true }];
  return standIn<ClientSessionState>({
    playback: "session",
    controlling: "tv",
    outputs,
    devices: [
      { id: here, name: "Phone", online: true, volume: 27, muted: false },
      {
        id: "tv",
        name: "TV",
        online: true,
        sharing: { audio: true, video: true },
        volume: 91,
        muted: true,
      },
    ],
    controls: audience,
    playbacks: [
      {
        id: "session",
        title: "Concert",
        liveSourceId: "source",
        mode: "live",
        plays: "sound",
        delivery: "scheduled",
        status: "playing",
        outputs,
      },
    ],
    liveSources: [
      {
        id: "source",
        name: "Publisher · Audio input",
        metadata: { title: "Concert" },
        deviceId: "publisher",
        kind: "microphone",
        video: false,
        audio: true,
        intent: "live",
      },
    ],
    queue: [
      {
        id: "entry",
        title: "Concert",
        source: "live:source",
        liveSourceId: "source",
        endless: true,
      },
      {
        id: "next",
        title: "Next",
        source: "web:https://example.com/movie",
        duration: 300,
      },
    ],
    currentEntryId: "entry",
    player: {
      playbackId: "load-generation",
      status: "playing",
      seekable: true,
      speed: 1.25,
      volume: 91,
      error: null,
      audioDelay: 0.3,
      subtitleDelay: 0.4,
      tracks: [
        {
          id: "captions",
          index: 0,
          kind: "subtitle",
          label: "English",
          language: "en",
          selected: true,
        },
      ],
    },
  });
}

type Props = {
  children?: ReactNode;
  label?: string;
  "aria-label"?: string;
  disabled?: boolean;
  value?: number;
  onClick?: () => unknown;
  onMutedChange?: (isMuted: boolean) => void;
  [key: string]: unknown;
};
const elements = (
  node: ReactNode
): { type: unknown; key: string | null; props: Props }[] =>
  Array.isArray(node)
    ? node.flatMap(elements)
    : isValidElement<Props>(node)
      ? [node, ...elements(node.props.children)]
      : [];
function read<T>(render: () => T): T {
  const results: { value: T }[] = [];
  draw(
    createElement(function Read() {
      results.push({ value: render() });
      return null;
    })
  );
  const [result] = results;
  if (!result) throw new Error("Nothing was drawn.");
  return result.value;
}
const buttons = (node: ReactNode) =>
  elements(node).filter(
    (element) => typeof element.props.onClick === "function"
  );

test("Play/Pause can pause a started programme while it buffers", () => {
  for (const status of ["playing", "loading", "paused"] as const) {
    state = {
      ...fixture(),
      controls: undefined,
      playbacks: [],
      liveSources: [],
      queue: [
        { id: "entry", title: "Film", source: "web:https://example.com/movie" },
      ],
      player: { ...fixture().player, status, buffering: status === "loading" },
    };
    sent.length = 0;
    const [button] = elements(
      read(() => PlayButton({ state, connected: true }))
    );
    expect(present(button).props.disabled).toBe(false);
    read(() =>
      KeyboardShortcuts({
        open: false,
        onOpenChange: () => {},
        openerRef: { current: null },
      })
    );
    for (const key of ["K", "Space"]) {
      const shortcut = present(
        bindings.find((binding) => binding.hotkey === key)
      );
      expect(shortcut.enabled).toBe(true);
      const transport = status === "paused" ? play : pause;
      transport.mockClear();
      shortcut.action();
      expect(transport).toHaveBeenCalledTimes(1);
    }
  }
});

test("Stop's question is about what is in view: something else there closes it", () => {
  const stopIn = (playback: string) => {
    const outputs = [here, "tv"].map((id) => ({
      deviceId: id,
      picture: false,
      sound: true,
    }));
    state = {
      ...fixture(),
      controls: undefined,
      playback,
      playbacks: [],
      liveSources: [],
      outputs,
    };
    return present(
      elements(StopPlayback({ state, connected: true, run })).find(
        (element) => element.type === StopButton
      )
    );
  };
  expect(stopIn("film").props.here).not.toBeNull();
  expect(stopIn("film").key).not.toBe(stopIn("music").key);
});

test("a page's first key never lands on Stop, also while Pause waits for what loads", () => {
  state = fixture();
  present(present(state.playbacks)[0]).mode = "direct";
  state.liveSources = [];
  state.controls = { ...audience, programme: true, queue: true };
  state.player = {
    ...state.player,
    status: "loading",
    buffering: false,
    seekable: false,
  };
  const firsts = [
    ...elements(
      read(() => PlayButton({ state, connected: true, pageFirst: true }))
    ),
    ...elements(StopPlayback({ state, connected: true, run })),
  ].filter(({ props }) => props["data-page-first"]);
  expect(firsts).toEqual([]);
});

test("player seek keys remain available during a stall or a group's seek and wait during initial loading", () => {
  for (const { buffering, seekable, enabled } of [
    { buffering: true, seekable: true, enabled: true },
    { buffering: false, seekable: true, enabled: true },
    { buffering: false, seekable: false, enabled: false },
  ]) {
    state = {
      ...fixture(),
      controls: undefined,
      playbacks: [],
      queue: [
        { id: "entry", title: "Film", source: "web:https://example.com/movie" },
      ],
      player: { ...fixture().player, status: "loading", buffering, seekable },
    };
    read(() =>
      KeyboardShortcuts({
        open: false,
        onOpenChange: () => {},
        openerRef: { current: null },
      })
    );
    const forward = present(bindings.find((binding) => binding.hotkey === "L"));
    expect(forward.enabled).toBe(enabled);
    if (enabled) {
      forward.action();
      expect(seek).toHaveBeenCalledWith(30);
    }
  }
});

test("Join always targets this listener even while its browser controls a TV", async () => {
  state = {
    ...fixture(),
    player: { ...fixture().player, playbackId: null },
    controls: { ...audience, leave: false },
    outputs: [],
  };
  sent.length = 0;
  const tree = read(() =>
    ListenButton({ listening: useListening({ state, connected: true, run }) })
  );
  expect(present(buttons(tree)[0]).props.disabled).toBe(false);
  await present(present(buttons(tree)[0]).props.onClick)();
  expect(sent).toEqual([
    { type: "playLive", sourceId: "source", deviceId: here },
  ]);
  let hits: ReturnType<typeof useLiveSourceHits> = [];
  read(() => {
    hits = useLiveSourceHits("");
  });
  present(hits[0]).primary.run();
  expect(sent.at(-1)).toEqual({
    type: "playLive",
    sourceId: "source",
    deviceId: here,
  });
});

test("Join is heard on a muted device, from the bar, the page and Search, and only once it is in", async () => {
  const muted = fixture();
  present(present(muted.devices)[0]).muted = true;
  state = {
    ...muted,
    player: { ...muted.player, playbackId: null },
    controls: { ...audience, leave: false },
    outputs: [],
  };
  const joined: Action[] = [
    { type: "playLive", sourceId: "source", deviceId: here },
    { type: "mute", deviceId: here, muted: false },
  ];
  const press = async (answer: typeof run) => {
    sent.length = 0;
    const tree = read(() =>
      ListenButton({
        listening: useListening({ state, connected: true, run: answer }),
      })
    );
    await present(present(buttons(tree)[0]).props.onClick)();
    return [...sent];
  };
  expect(await press(run)).toEqual(joined);
  expect(await press((action) => Promise.resolve(!sent.push(action)))).toEqual(
    joined.slice(0, 1)
  );
  sent.length = 0;
  let hits: ReturnType<typeof useLiveSourceHits> = [];
  read(() => {
    hits = useLiveSourceHits("");
  });
  present(hits[0]).primary.run();
  await Bun.sleep(1);
  expect(sent).toEqual(joined);
});

test("a listener is listening only once its own player has sound, though the Live plays", () => {
  const now = (change: Partial<Parameters<typeof listeningNow>[0]> = {}) =>
    listeningNow({
      player: { status: "playing" },
      receiver: "playing",
      connected: true,
      isBlocked: false,
      ...change,
    });
  expect(now()).toBe("listening");
  expect(now({ receiver: "joining" })).toBe("joining");
  expect(now({ receiver: "joining", isBlocked: true })).toBe("joining");
  expect(now({ isBlocked: true })).toBe("waiting");
  expect(now({ player: { status: "playing", buffering: true } })).toBe(
    "waiting"
  );
  expect(now({ player: { status: "loading" } })).toBe("waiting");
  expect(now({ connected: false, receiver: "joining" })).toBe("reconnecting");
  state = fixture();
  state.outputs = [
    { deviceId: here, picture: false, sound: true, state: "joining" },
  ];
  let word = "";
  read(() => {
    word = useListening({ state, connected: true, run }).word;
  });
  expect(word).toBe(listeningWords.joining);
});

test("Leave leaves only what this device listens to", async () => {
  state = fixture();
  sent.length = 0;
  const tree = read(() =>
    ListenButton({ listening: useListening({ state, connected: true, run }) })
  );
  await present(present(buttons(tree)[0]).props.onClick)();
  expect(sent).toEqual([{ type: "leave", playbackId: "load-generation" }]);
});

const volumeOf = (targetDeviceId?: string) => {
  draw(
    <CouchPlayer state={state} run={run}>
      <PlaybackVolume
        state={state}
        connected
        run={run}
        targetDeviceId={targetDeviceId}
      />
    </CouchPlayer>
  );
  if (!(steered instanceof CouchMedia)) throw new Error("No media");
  return steered;
};

test("audience volume and mute read and change only its own device; Remote can name an authorized output", async () => {
  state = fixture();
  sent.length = 0;
  const own = volumeOf();
  expect(own.volume).toBe(0.27);
  own.volume = 0.4;
  own.muted = true;
  expect(sent).toEqual([
    { type: "volume", deviceId: here, volume: 40 },
    { type: "mute", deviceId: here, muted: true },
  ]);
  volumeOf("tv").volume = 0.32;
  await Bun.sleep(1);
  expect(sent.slice(-2)).toEqual([
    { type: "volume", deviceId: "tv", volume: 32 },
    { type: "mute", deviceId: "tv", muted: false },
  ]);
});

test("turning up what is muted lets it be heard, for one device as for all of them", async () => {
  const outputs = [here, "tv"].map((id) => ({
    deviceId: id,
    picture: false,
    sound: true,
  }));
  const devices = present(fixture().devices).map((device) => ({
    ...device,
    muted: true,
  }));
  state = {
    ...fixture(),
    controls: undefined,
    playbacks: [],
    liveSources: [],
    outputs,
    devices,
  };
  const turn = async (volume: number, targetDeviceId?: string) => {
    sent.length = 0;
    volumeOf(targetDeviceId).volume = volume;
    await Bun.sleep(1);
    return [...sent];
  };
  expect(await turn(0.4)).toEqual([
    { type: "volume", volume: 40 },
    { type: "mute", muted: false },
  ]);
  expect(await turn(0.4, here)).toEqual([
    { type: "volume", volume: 40, deviceId: here },
    { type: "mute", muted: false, deviceId: here },
  ]);
  expect(await turn(0)).toEqual([{ type: "volume", volume: 0 }]);
});

test("the page holds its place for Live and for a Playback that sounds here, and tells whether it's quiet", () => {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {},
  });
  const hold = (next: ClientSessionState) => {
    state = next;
    held.length = 0;
    read(useMediaSession);
    for (const effect of effects.splice(0)) effect();
    return held[0];
  };
  effects.length = 0;
  const live = fixture();
  const here_ = (change: object) =>
    present(live.devices).map((device) =>
      device.id === here ? { ...device, ...change } : device
    );
  expect(hold(live)).toEqual(["playing", false]);
  expect(hold({ ...live, player: { ...live.player, status: "idle" } })).toEqual(
    ["playing", false]
  );
  expect(hold({ ...live, devices: here_({ muted: true }) })).toEqual([
    "playing",
    true,
  ]);
  expect(hold({ ...live, devices: here_({ volume: 0 }) })).toEqual([
    "playing",
    true,
  ]);
  expect(hold({ ...live, devices: [] })).toEqual(["playing", undefined]);
  const film = {
    id: "entry",
    source: "web:https://example.com/movie",
    title: "Film",
  };
  const group = {
    ...live,
    controls: undefined,
    playbacks: [],
    liveSources: [],
    queue: [film],
  };
  expect(hold(group)).toEqual(["playing", false]);
});

test("Live owns Media Session without a queued item, its controls do nothing, and ordinary playback is restored", () => {
  const handlers = new Map<string, MediaSessionActionHandler | null>();
  const mediaSession = {
    metadata: null as MediaMetadata | null,
    playbackState: "none",
    position: undefined as MediaPositionState | undefined,
    setActionHandler: (
      action: string,
      callback: MediaSessionActionHandler | null
    ) => handlers.set(action, callback),
    setPositionState(position?: MediaPositionState) {
      this.position = position;
    },
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { mediaSession },
  });
  Object.assign(globalThis, {
    MediaMetadata: class {
      constructor(metadata: MediaMetadataInit) {
        Object.assign(this, metadata);
      }
    },
  });
  const session = (next: ClientSessionState) => {
    state = next;
    read(useMediaSession);
    for (const effect of effects.splice(0)) effect();
  };
  effects.length = 0;
  sent.length = 0;
  session({ ...fixture(), queue: [], currentEntryId: null });
  expect(mediaSession.metadata?.title).toBe("Concert");
  expect(mediaSession.playbackState).toBe("playing");
  for (const action of ["nexttrack", "seekto", "seekbackward", "seekforward"])
    expect(handlers.get(action)).toBeNull();
  for (const action of ["play", "pause", "stop"] as const)
    present(handlers.get(action))({ action });
  connected = false;
  session(state);
  for (const action of ["play", "pause", "stop"] as const)
    present(handlers.get(action))({ action });
  connected = true;
  session({
    ...state,
    playback: undefined,
    controls: undefined,
    player: { ...state.player, playbackId: null, status: "idle" },
  });
  for (const action of ["play", "pause", "stop"] as const)
    present(handlers.get(action))({ action });
  session({ ...fixture(), queue: [], currentEntryId: null });
  expect(sent).toEqual([]);
  session({
    ...state,
    player: {
      ...state.player,
      status: "idle",
      nowPlaying: { title: "Old programme", artist: "Old artist" },
    },
  });
  expect(mediaSession.metadata).toMatchObject({ title: "Concert", artist: "" });
  expect(mediaSession.playbackState).toBe("playing");
  session({
    ...fixture(),
    controls: undefined,
    playbacks: [],
    liveSources: [],
    player: { ...fixture().player, status: "paused" },
    queue: [
      {
        id: "entry",
        source: "web:https://example.com/movie",
        title: "Film",
        duration: 300,
      },
      { id: "next", source: "web:https://example.com/next", title: "Next" },
    ],
  });
  expect(mediaSession.metadata?.title).toBe("Film");
  expect(mediaSession.playbackState).toBe("paused");
  session({
    ...state,
    player: { ...state.player, status: "loading", buffering: true },
  });
  expect(mediaSession.playbackState).toBe("playing");
  present(handlers.get("pause"))({ action: "pause" });
  expect(sent.at(-1)).toEqual({
    type: "pause",
    playbackId: "load-generation",
    paused: true,
  });
  present(handlers.get("seekforward"))({ action: "seekforward" });
  present(handlers.get("seekforward"))({
    action: "seekforward",
    seekOffset: 15,
  });
  present(handlers.get("seekbackward"))({
    action: "seekbackward",
    seekOffset: 5,
  });
  expect(sent.slice(-3)).toEqual([
    {
      type: "seek",
      playbackId: "load-generation",
      position: 10,
      relative: true,
    },
    {
      type: "seek",
      playbackId: "load-generation",
      position: 15,
      relative: true,
    },
    {
      type: "seek",
      playbackId: "load-generation",
      position: -5,
      relative: true,
    },
  ]);
  present(handlers.get("stop"))({ action: "stop" });
  expect(sent.at(-1)).toEqual({ type: "stop", playbackId: "load-generation" });
  session({
    ...fixture(),
    controls: { ...audience, leave: false },
    outputs: [],
    playbacks: present(fixture().playbacks).map((playback) => ({
      ...playback,
      outputs: [],
    })),
    queue: [],
    currentEntryId: null,
    player: { ...fixture().player, playbackId: null, status: "idle" },
  });
  expect(mediaSession.metadata).toBeNull();
  expect(mediaSession.playbackState).toBe("none");
  expect([...handlers.values()].every((value) => value === null)).toBe(true);
});
