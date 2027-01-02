import "./dom.fixture";
import { expect, test } from "bun:test";

import type { ReactNode } from "react";

import { CouchPlayer } from "../src/client/components/CouchPlayer";
import {
  PlaybackVolume,
  PlayButton,
  StopPlayback,
} from "../src/client/components/PlaybackTransport";
import { useLiveSourceHits } from "../src/client/sections/find/useLiveSourceHits";
import { ListenButton } from "../src/client/sections/live/ListenButton";
import {
  listeningNow,
  listeningWords,
  useListening,
} from "../src/client/sections/live/useListening";
import { KeyboardShortcuts } from "../src/client/sections/shell/KeyboardShortcuts";
import { deviceId, loadDeviceId } from "../src/client/session/device-id";
import { useMediaSession } from "../src/client/session/media-session";
import { hearLive } from "../src/client/session/now-playing";
import {
  emptyPlaybackClock,
  PlaybackClockContext,
} from "../src/client/session/playback-clock";
import type { ClientSessionState } from "../src/client/session/session";
import { useSessionGate } from "../src/client/session/session-context";
import type { Action, PlaybackControls } from "../src/shared/protocol";
import {
  all,
  draw,
  find,
  network,
  press,
  shown,
  strike,
  until,
} from "./drawn.fixture";
import { present, standIn, replaced } from "./values.fixture";

await loadDeviceId();
const here = deviceId();
const audience: PlaybackControls = {
  programme: false,
  queue: false,
  seek: false,
  speed: false,
  audioDelay: false,
  subtitleDelay: false,
  leave: true,
};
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

type Given = Parameters<typeof useListening>[0];
function Shown({ part }: { part: (given: Given) => ReactNode }) {
  const { state, connected, run } = useSessionGate();
  const given = { state: present(state), connected, run };
  return (
    <CouchPlayer state={given.state} run={run}>
      {part(given)}
    </CouchPlayer>
  );
}
const around = (next: ClientSessionState, connected = true) => ({
  gate: { state: next, connected },
  shell: {
    section: "Home" as const,
    current: next.queue.find(({ id }) => id === next.currentEntryId),
  },
});
async function open(
  state: ClientSessionState,
  part: (given: Given) => ReactNode,
  answer = (_action: Action) => true
) {
  const sent: Action[] = [];
  const web = network();
  const clock = {
    ...emptyPlaybackClock,
    playbackId: state.player.playbackId,
    position: 20,
    duration: 300,
  };
  const first = around(state);
  const page = await draw(
    <PlaybackClockContext value={clock}>
      <Shown part={part} />
    </PlaybackClockContext>,
    {
      ...first,
      gate: {
        ...first.gate,
        run: (action) => {
          sent.push(action);
          return Promise.resolve(answer(action));
        },
      },
    }
  );
  return {
    sent,
    show: (next: ClientSessionState, connected?: boolean) =>
      page.change(around(next, connected)),
    async [Symbol.asyncDispose]() {
      await page[Symbol.asyncDispose]();
      web[Symbol.dispose]();
    },
  };
}
const Shortcuts = () => (
  <KeyboardShortcuts
    open={false}
    onOpenChange={() => {}}
    openerRef={{ current: null }}
  />
);
const film = (player: Partial<ClientSessionState["player"]>) => ({
  ...fixture(),
  controls: undefined,
  playbacks: [],
  liveSources: [],
  queue: [
    { id: "entry", title: "Film", source: "web:https://example.com/movie" },
  ],
  player: { ...fixture().player, ...player },
});

test("Play/Pause can pause a started programme while it buffers", async () => {
  for (const status of ["playing", "loading", "paused"] as const)
    for (const key of ["k", " "]) {
      await using page = await open(
        film({ status, buffering: status === "loading" }),
        (given) => (
          <>
            <PlayButton {...given} />
            <Shortcuts />
          </>
        )
      );
      const isPaused = status === "paused";
      const button = await find("button", isPaused ? "Play" : "Pause");
      const toggled = {
        type: "pause",
        playbackId: "load-generation",
        paused: !isPaused,
      } as const;
      await strike(key);
      expect(page.sent).toEqual([toggled]);
      expect(button.matches(":disabled")).toBe(false);
      await page.show(film({ status: isPaused ? "playing" : "paused" }));
      await strike(key);
      expect(page.sent.at(-1)).toEqual({ ...toggled, paused: isPaused });
    }
});

const both = [here, "tv"].map((id) => ({
  deviceId: id,
  picture: false,
  sound: true,
}));
const playingIn = (playback: string) => ({
  ...fixture(),
  controls: undefined,
  playback,
  playbacks: [],
  liveSources: [],
  outputs: both,
});
test("Stop's question is about what is in view: something else there closes it", async () => {
  await using page = await open(playingIn("film"), (given) => (
    <StopPlayback {...given} />
  ));
  await press(await find("button", "Stop"));
  await find("menuitem", "Stop here");
  await page.show(playingIn("film"));
  expect(shown("menuitem", "Stop here")).toBeDefined();
  await page.show(playingIn("music"));
  expect(shown("menuitem", "Stop here")).toBeUndefined();
  expect(shown("button", "Stop")).toBeDefined();
});

test("a page's first key never lands on Stop, also while Pause waits for what loads", async () => {
  for (const outputs of [fixture().outputs, both]) {
    const live = fixture();
    await using _page = await open(
      {
        ...live,
        playbacks: live.playbacks?.map((playback) => ({
          ...playback,
          mode: "direct",
        })),
        liveSources: [],
        outputs,
        controls: { ...audience, programme: true, queue: true },
        player: {
          ...live.player,
          status: "loading",
          buffering: false,
          seekable: false,
        },
      },
      (given) => (
        <>
          <PlayButton {...given} pageFirst />
          <StopPlayback {...given} />
        </>
      )
    );
    expect(all("button")).toHaveLength(2);
    expect(document.querySelectorAll("[data-page-first]")).toHaveLength(0);
  }
});

test.each([
  { buffering: true, seekable: true, goesTo: 30 },
  { buffering: false, seekable: true, goesTo: 30 },
  { buffering: false, seekable: false, goesTo: undefined },
])(
  "player seek keys remain available during a stall or a group's seek and wait during initial loading: %p",
  async ({ buffering, seekable, goesTo }) => {
    await using page = await open(
      film({ status: "loading", buffering, seekable }),
      () => <Shortcuts />
    );
    await strike("l");
    expect(page.sent).toEqual(
      goesTo === undefined
        ? []
        : [{ type: "seek", playbackId: "load-generation", position: goesTo }]
    );
  }
);

const Listen = (given: Given) => {
  const listening = useListening(given);
  return (
    <>
      <ListenButton listening={listening} />
      <output>{listening.word}</output>
    </>
  );
};
const Hits = () => (
  <>
    {useLiveSourceHits("").map(({ id, title, primary }) => (
      <button key={id} type="button" onClick={primary.run}>
        {`${primary.label} ${title}`}
      </button>
    ))}
  </>
);
const beforeJoin = (isMuted = false) => {
  const live = fixture();
  return {
    ...live,
    player: { ...live.player, playbackId: null },
    controls: { ...audience, leave: false },
    outputs: [],
    devices: live.devices?.map((device) =>
      device.id === here ? { ...device, muted: isMuted } : device
    ),
  };
};
const join = { type: "playLive", sourceId: "source", deviceId: here } as const;
const hear = { type: "mute", deviceId: here, muted: false } as const;

test("Join always targets this listener even while its browser controls a TV", async () => {
  await using page = await open(beforeJoin(), (given) => (
    <>
      <Listen {...given} />
      <Hits />
    </>
  ));
  await press(await find("button", "Join"));
  expect(page.sent).toEqual([join]);
  await press(await find("button", "Join Concert"));
  expect(page.sent).toEqual([join, join]);
});

test("Join is heard on a muted device, from the bar, the page and Search, and only once it is in", async () => {
  for (const isIn of [true, false]) {
    await using page = await open(
      beforeJoin(true),
      (given) => (
        <>
          <Listen {...given} />
          <Hits />
        </>
      ),
      () => isIn
    );
    const heard = isIn ? [join, hear] : [join];
    await press(await find("button", "Join"));
    await until(() => !shown("button", "Join")?.ariaBusy, "answered Join");
    expect(page.sent).toEqual(heard);
    await press(await find("button", "Join Concert"));
    await until(() => page.sent.length === heard.length * 2, "second Join");
    expect(page.sent).toEqual([...heard, ...heard]);
  }
});

const now = (change: Partial<Parameters<typeof listeningNow>[0]> = {}) =>
  listeningNow({
    player: { status: "playing" },
    receiver: "playing",
    connected: true,
    isBlocked: false,
    ...change,
  });
test("a listener is listening only once its own player has sound, though the Live plays", () => {
  expect(now()).toBe("listening");
  expect(now({ receiver: "joining" })).toBe("joining");
  expect(now({ receiver: "joining", isBlocked: true })).toBe("joining");
  expect(now({ isBlocked: true })).toBe("waiting");
  expect(now({ player: { status: "playing", buffering: true } })).toBe(
    "waiting"
  );
  expect(now({ player: { status: "loading" } })).toBe("waiting");
  expect(now({ connected: false, receiver: "joining" })).toBe("reconnecting");
});

test("a device that still joins says so, though the Live plays", async () => {
  await using _page = await open(
    {
      ...fixture(),
      outputs: [
        { deviceId: here, picture: false, sound: true, state: "joining" },
      ],
    },
    (given) => <Listen {...given} />
  );
  expect(document.querySelector("output")?.textContent).toBe(
    listeningWords.joining
  );
});

test("Leave leaves only what this device listens to", async () => {
  await using page = await open(fixture(), (given) => <Listen {...given} />);
  await press(await find("button", "Leave"));
  expect(page.sent).toEqual([{ type: "leave", playbackId: "load-generation" }]);
});

const volume = (targetDeviceId?: string) => (given: Given) => (
  <PlaybackVolume {...given} targetDeviceId={targetDeviceId} />
);
const level = () => find("slider", "Volume");
const turn = async (key: string) => {
  const slider = await level();
  await strike(key, slider);
};

test("audience volume and mute read and change only its own device; Remote can name an authorized output", async () => {
  {
    await using page = await open(fixture(), volume());
    const slider = await level();
    expect(slider.getAttribute("aria-valuetext")).toBe("27%");
    await turn("ArrowRight");
    await press(await find("button", "Mute"));
    expect(page.sent).toEqual([
      { type: "volume", deviceId: here, volume: 28 },
      { type: "mute", deviceId: here, muted: true },
    ]);
  }
  await using page = await open(fixture(), volume("tv"));
  await turn("ArrowRight");
  await until(() => page.sent.length > 1, "second command");
  expect(page.sent).toEqual([
    { type: "volume", deviceId: "tv", volume: 92 },
    { type: "mute", deviceId: "tv", muted: false },
  ]);
});

test("turning up what is muted lets it be heard, for one device as for all of them", async () => {
  const live = fixture();
  const muted = {
    ...live,
    controls: undefined,
    playbacks: [],
    liveSources: [],
    outputs: both,
    devices: live.devices?.map((device) => ({ ...device, muted: true })),
  };
  {
    await using page = await open(muted, volume());
    await turn("ArrowRight");
    await until(() => page.sent.length > 1, "second command");
    expect(page.sent).toEqual([
      { type: "volume", volume: 92 },
      { type: "mute", muted: false },
    ]);
  }
  {
    await using page = await open(muted, volume(here));
    await turn("ArrowRight");
    await until(() => page.sent.length > 1, "second command");
    expect(page.sent).toEqual([
      { type: "volume", volume: 28, deviceId: here },
      { type: "mute", muted: false, deviceId: here },
    ]);
  }
  await using page = await open(muted, volume());
  await turn("Home");
  await Bun.sleep(1);
  expect(page.sent).toEqual([{ type: "volume", volume: 0 }]);
});

const Session = () => {
  useMediaSession();
  return null;
};

test("the page holds its place for Live and for a Playback that sounds here, and tells whether it's quiet", async () => {
  const silent: HTMLAudioElement[] = [];
  using _audio = replaced(
    globalThis,
    "Audio",
    class extends Audio {
      constructor() {
        super();
        silent.push(this);
      }
    }
  );
  const live = fixture();
  await using page = await open(live, () => <Session />);
  const holds = async (next: ClientSessionState) => {
    await page.show(next);
    const element = present(silent[0]);
    const isPlaying = !element.paused;
    hearLive(true);
    const isLoud = element.volume === 1;
    hearLive(false);
    return { isPlaying, isLoud };
  };
  const own = (change: object) =>
    live.devices?.map((device) =>
      device.id === here ? { ...device, ...change } : device
    );
  const loud = { isPlaying: true, isLoud: true },
    quiet = { isPlaying: true, isLoud: false };
  expect(await holds(live)).toEqual(loud);
  expect(
    await holds({ ...live, player: { ...live.player, status: "idle" } })
  ).toEqual(loud);
  expect(await holds({ ...live, devices: own({ muted: true }) })).toEqual(
    quiet
  );
  expect(await holds(live)).toEqual(loud);
  expect(await holds({ ...live, devices: own({ volume: 0 }) })).toEqual(quiet);
  expect(await holds({ ...live, devices: [] })).toEqual(quiet);
  expect(await holds(live)).toEqual(loud);
  expect(await holds({ ...live, devices: [] })).toEqual(loud);
  const group = film({ status: "playing" });
  expect(await holds(group)).toEqual(loud);
  expect(
    await holds({ ...group, player: { ...group.player, status: "paused" } })
  ).toEqual({ isPlaying: false, isLoud: true });
  expect(silent).toHaveLength(1);
});

test("Live owns Media Session without a queued item, its controls do nothing, and ordinary playback is restored", async () => {
  const handlers = new Map<string, MediaSessionActionHandler | null>();
  const mediaSession: {
    metadata: MediaMetadata | null;
    playbackState: string;
    position?: MediaPositionState;
    setActionHandler: (
      action: string,
      handler: MediaSessionActionHandler | null
    ) => void;
    setPositionState: (position?: MediaPositionState) => void;
  } = {
    metadata: null,
    playbackState: "none",
    setActionHandler: (action, handler) => {
      handlers.set(action, handler);
    },
    setPositionState(position) {
      this.position = position;
    },
  };
  using _session = replaced(navigator, "mediaSession", mediaSession);
  using _metadata = replaced(
    globalThis,
    "MediaMetadata",
    class {
      constructor(metadata: MediaMetadataInit) {
        Object.assign(this, metadata);
      }
    }
  );
  const none = { ...fixture(), queue: [], currentEntryId: null };
  await using page = await open(none, () => <Session />);
  let state: ClientSessionState = none;
  const session = async (next: ClientSessionState, connected?: boolean) => {
    state = next;
    await page.show(next, connected);
  };
  expect(mediaSession.metadata?.title).toBe("Concert");
  expect(mediaSession.playbackState).toBe("playing");
  for (const action of ["nexttrack", "seekto", "seekbackward", "seekforward"])
    expect(handlers.get(action)).toBeNull();
  for (const action of ["play", "pause", "stop"] as const)
    present(handlers.get(action))({ action });
  await session(none, false);
  for (const action of ["play", "pause", "stop"] as const)
    present(handlers.get(action))({ action });
  await session({
    ...none,
    playback: undefined,
    controls: undefined,
    player: { ...state.player, playbackId: null, status: "idle" },
  });
  for (const action of ["play", "pause", "stop"] as const)
    present(handlers.get(action))({ action });
  await session({ ...fixture(), queue: [], currentEntryId: null });
  expect(page.sent).toEqual([]);
  await session({
    ...state,
    player: {
      ...state.player,
      status: "idle",
      nowPlaying: { title: "Old programme", artist: "Old artist" },
    },
  });
  expect(mediaSession.metadata).toMatchObject({ title: "Concert", artist: "" });
  expect(mediaSession.playbackState).toBe("playing");
  await session({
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
  await session({
    ...state,
    player: { ...state.player, status: "loading", buffering: true },
  });
  expect(mediaSession.playbackState).toBe("playing");
  present(handlers.get("pause"))({ action: "pause" });
  expect(page.sent.at(-1)).toEqual({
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
  expect(page.sent.slice(-3)).toEqual([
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
  expect(page.sent.at(-1)).toEqual({
    type: "stop",
    playbackId: "load-generation",
  });
  await session({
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
