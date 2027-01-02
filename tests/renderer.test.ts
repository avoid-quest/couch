import { beforeEach, expect, mock, spyOn, test } from "bun:test";

import { AudioPlaybackError } from "@avoid.quest/media";
import { effect } from "@avoid.quest/media/opendaw";
import * as kit from "@avoid.quest/media/player";
import { AudioScheduler } from "@sendspin/sendspin-js";
import { Effect } from "effect";

import { parsePlayer } from "../src/server/validation";
import type { PlaybackCommand, PlayerState } from "../src/shared/protocol";
import { heldBack } from "../src/shared/tone";
import { sendspinVolume } from "../src/shared/volume";
import { present, storageIn, standIn } from "./values.fixture";

type Item = { id: string; load: Load; stream?: MediaStream };
type Load = Extract<PlaybackCommand, { type: "load" }>;
type Heard = kit.ChannelState<Item>;
let options: kit.PlayerOptions<Item> &
  Required<Pick<kit.PlayerOptions<Item>, "resolve">>;
let mix: kit.Mix<Item> = { channels: {} };
let state: kit.PlayerState<Item> = {
  channels: {},
  lead: undefined,
  outputs: {},
};
let time = 0;
let clock: (() => kit.ClockSample) | undefined;
let asked: string[] = [];
let loaded: string[] = [];
let on: string | undefined;
let ahead: string | undefined;
const quiet: Heard = {
  buffering: false,
  duration: undefined,
  effects: "off",
  effectsProblem: undefined,
  error: undefined,
  inputChannels: undefined,
  item: undefined,
  live: undefined,
  next: undefined,
  paused: true,
  picture: false,
  refused: undefined,
  status: "loading",
  tracks: [],
  url: undefined,
  without: [],
};
const player: kit.Player<Item> = standIn<kit.Player<Item>>({
  get mix() {
    return mix;
  },
  get state() {
    return state;
  },
  change(next) {
    mix = typeof next === "function" ? next(mix) : next;
    const { playback } = mix.channels;
    const { queue, source } = playback ?? {},
      item = queue ? queue.entries[present(queue.currentIndex)] : source;
    if (item && item.id !== on && item.id !== ahead) loaded.push(item.id);
    on = item?.id;
    if (queue && present(queue.entries[1]).id !== on)
      loaded.push((ahead = present(queue.entries[1]).id));
    else ahead = undefined;
    if (!playback) state = { ...state, channels: {} };
    else if (!state.channels.playback) says({});
    asked.push(playback ? "mix" : "none");
    options.onChange?.(player);
  },
  set: <At extends kit.Address>(address: At, value: kit.ValueAt<At>) =>
    player.change((now) => kit.set(now, address, value)),
  play: () => {
    asked.push("play");
    says({ paused: false });
    return Effect.void;
  },
  pause: () => {
    asked.push("pause");
    ahead = undefined;
    if (state.channels.playback?.next)
      says({ next: undefined, paused: true, status: "paused" });
  },
  seek: (_channel: string, second: number) => {
    asked.push(`seek ${second}`);
    time = second;
  },
  follow: (_channel: string, next: typeof clock) => {
    clock = next;
  },
  time: () => time,
  loaded: () => time + 10,
  show: () => () => {},
});
const says = (changes: Partial<Heard>) => {
  const before = state.channels.playback ?? quiet;
  state = { ...state, channels: { playback: { ...before, ...changes } } };
  options.onChange?.(player);
};

let shared: { position: number; speed: number } | null = null;
// oxlint-disable-next-line avoid/no-mock-soup-in-tests -- The renderer makes its player once, as the page loads; what lies behind it is covered by the integration tests with the real library, and by runs on real devices.
void mock.module("@avoid.quest/media/player", () => ({
  ...kit,
  createPlayer: (given: typeof options) => {
    options = given;
    return Effect.succeed(player);
  },
}));
// oxlint-disable-next-line avoid/no-mock-soup-in-tests -- The renderer takes the sound's clock once, as the page loads; what lies behind it is covered by the integration tests with the real library, and by runs on real devices.
void mock.module("../src/client/session/sound-clock", () => ({
  soundClock: () => shared,
}));
const stored = new Map([["couch.device-name", "Receiver"]]);
Object.assign(globalThis, {
  localStorage: storageIn(stored),
  document: {
    addEventListener() {},
    createElement: () => ({ canPlayType: () => "" }),
  },
  location: new URL("https://couch.example/now"),
  window: { addEventListener() {} },
});
const renderer = await import("../src/client/session/renderer");
const { currentLine, onLine } = await import("../src/client/toasts");
const notices: string[] = [];
onLine(() => {
  const line = currentLine();
  if (line) notices.push(line.text);
});
const { localMedia } = await import("../src/client/session/buffered");
const { hear, onBlocked, waitForTap } =
  await import("../src/client/session/tap-to-hear");
const here = await import("../src/client/session/here");
const told = spyOn(here, "setHere");
const now = () => told.mock.lastCall?.[0];

const reports: PlayerState[] = [];
renderer.connectRenderer((report) => reports.push(report));
const last = () => reports.at(-1);
const channel = () => mix.channels.playback;
const load = (changes: Partial<Load> = {}) =>
  renderer.play({
    type: "load",
    playbackId: "playback",
    source: "https://couch.example/film.mp4",
    ...changes,
  });
const tell = (command: Record<string, unknown>) =>
  renderer.play(
    standIn<PlaybackCommand>({ playbackId: "playback", ...command })
  );
const resolved = () =>
  Effect.runSync(options.resolve(present(present(channel()).source), false));
const address = (): kit.ResolvedSource => {
  const given = resolved();
  if (
    typeof given === "string" ||
    given instanceof MediaStream ||
    "input" in given
  )
    throw new Error("This is no address.");
  return given;
};
const plays = {
  duration: 60,
  paused: false,
  picture: true,
  status: "playing",
} as const;
const follow = (kind: "position" | "source-pts" = "position") => ({
  group: "group",
  pts: kind === "source-pts",
  timeline: {
    generation: "playback",
    kind,
    mapping: kind === "position" ? "media" : "hls",
  } as const,
});
const compressor = {
  attack: 3,
  enabled: true,
  gain: 0,
  knee: 9,
  ratio: 4,
  release: 250,
  threshold: -24,
};

beforeEach(() => {
  renderer.play({ type: "stop" });
  renderer.play({ type: "volume", volume: 100 });
  asked = [];
  reports.length = 0;
  shared = null;
  time = 0;
});

test("a load takes the place of the last one at once, and each command is one report", () => {
  load();
  says(plays);
  expect(last()).toMatchObject({
    playbackId: "playback",
    position: 0,
    seekable: true,
    status: "playing",
  });
  asked = [];
  reports.length = 0;
  const preferences = {
    audioDelay: 0,
    audioLanguage: "",
    speed: 1.5,
    subtitleLanguage: "",
    subtitles: "off",
  } as const;
  load({
    playbackId: "next",
    preferences,
    source: "https://couch.example/next.mp4",
    startPosition: 7,
  });
  expect(asked).toEqual(["none", "mix", "play"]);
  expect(channel()).toMatchObject({ picture: true, startAt: 7 });
  expect(reports).toMatchObject([
    { playbackId: "next", speed: 1.5, status: "loading" },
  ]);
  tell({ type: "stop", playbackId: "next" });
  expect(last()).toMatchObject({ playbackId: null, status: "idle" });
});

const turns = () => {
  const queue = present(present(channel()).queue);
  mix = {
    ...mix,
    channels: {
      playback: { ...channel(), queue: { ...queue, currentIndex: 1 } },
    },
  };
  time = 0;
  says({ item: queue.entries[1], duration: 90, paused: false });
};
const next = {
  type: "load",
  playbackId: "next",
  source: "https://couch.example/next.mp3",
} as const;

test("what comes next is loaded ahead, and waits for Core once the current item has ended", () => {
  load();
  says(plays);
  tell({ type: "seek", position: 59.8 });
  asked = [];
  reports.length = 0;
  renderer.play({ type: "next", load: next });
  expect(asked).toEqual(["mix"]);
  expect(channel()?.queue?.entries.map(({ id }) => id)).toEqual([
    "playback",
    "next",
  ]);
  asked = [];
  turns();
  expect(asked).toEqual(["pause"]);
  expect(last()).toMatchObject({
    playbackId: "playback",
    status: "ended",
    duration: 60,
  });
  expect(present(last()).position).toBeGreaterThanOrEqual(59.8);
  expect(present(localMedia("playback")).currentTime).toBeGreaterThanOrEqual(
    59.8
  );
  asked = [];
  renderer.play(next);
  expect(asked).toEqual(["mix", "play"]);
  expect(channel()).toMatchObject({ queue: undefined, source: { id: "next" } });
  expect(last()).toMatchObject({ playbackId: "next", duration: 90 });
});

test("a group's next picture is loaded ahead where somebody sees it, and starts with its sound", () => {
  const output = { picture: true, sound: false },
    clocked = { ...follow(), group: "pictures" },
    picture = { ...next, follow: clocked, output };
  load({ follow: clocked, output });
  says(plays);
  Object.assign(document, { hidden: true });
  renderer.play({ type: "next", load: picture });
  expect(channel()?.queue).toBeUndefined();
  Object.assign(document, { hidden: false });
  renderer.play({ type: "next", load: picture });
  expect(channel()?.queue?.entries.map(({ id }) => id)).toEqual([
    "playback",
    "next",
  ]);
  asked = [];
  renderer.play({ ...picture, paused: true });
  expect(asked).toEqual(["mix"]);
  shared = { position: -0.1, speed: 1 };
  expect(clock?.()).toBeNull();
  shared = { position: 0.01, speed: 1 };
  expect(clock?.()).toMatchObject({ position: 0.01 });
  expect(channel()).toMatchObject({
    muted: true,
    queue: undefined,
    source: { id: "next" },
  });
});

test("a group's last picture plays on where the next one's clock comes before its load", () => {
  let at = 0;
  const timer = spyOn(performance, "now").mockImplementation(() => at),
    output = { picture: true, sound: false },
    clocked = { ...follow(), group: "early clock" };
  const second = { ...next, follow: clocked, output };
  load({ follow: clocked, output });
  renderer.play({ type: "next", load: second });
  renderer.play(second);
  shared = { position: 0, speed: 1 };
  clock?.();
  shared = { position: 50, speed: 1 };
  expect(clock?.()).toMatchObject({ position: 50 });
  renderer.play({ type: "next", load: { ...second, playbackId: "third" } });
  at = 180;
  shared = { position: -0.22, speed: 1 };
  expect(clock?.()).toMatchObject({ position: 50.18, speed: 1 });
  timer.mockRestore();
});

test("a group's next picture plays though the browser has stopped the last one", () => {
  const output = { picture: true, sound: false },
    picture = { ...next, follow: follow(), output };
  load({ follow: follow(), output });
  says(plays);
  renderer.play({ type: "next", load: picture });
  says({ paused: true, status: "paused" });
  asked = [];
  renderer.play({ ...picture, paused: true });
  expect(asked).toEqual(["none", "mix"]);
  expect(channel()?.source?.id).toBe("next");
});

test.each([
  [
    "a group's next picture",
    { follow: follow(), output: { picture: true, sound: false } },
  ],
  ["the next song", {}],
] as const)(
  "Core hears that %s can't play, and the last one doesn't come back",
  (_what, changes) => {
    load(changes);
    says(plays);
    renderer.play({ type: "next", load: { ...next, ...changes } });
    const before = mix;
    renderer.play({ ...next, ...changes });
    mix = before;
    says({
      refused: present(present(before.channels.playback).queue).entries[1],
    });
    expect(channel()?.source?.id).toBe("next");
    says({
      error: new AudioPlaybackError({ message: "", recoverable: false }),
      status: "failed",
    });
    expect(last()).toMatchObject({ playbackId: "next", status: "error" });
  }
);

test("an item that breaks off before its end says where", () => {
  load();
  says(plays);
  tell({ type: "seek", position: 45 });
  renderer.play({ type: "next", load: next });
  turns();
  expect(last()).toMatchObject({ playbackId: "playback", status: "ended" });
  expect(present(last()).position).toBeLessThan(46);
});

test("what was loaded ahead is dropped with a seek or a pause", () => {
  load();
  says(plays);
  for (const command of [
    { type: "seek", position: 20 },
    { type: "pause", paused: true },
  ]) {
    renderer.play({ type: "next", load: next });
    expect(channel()?.queue?.entries).toHaveLength(2);
    tell(command);
    expect(channel()).toMatchObject({
      queue: undefined,
      source: { id: "playback" },
    });
  }
});

test("another item than the one that was loaded ahead takes its place at once", () => {
  load();
  says(plays);
  renderer.play({ type: "next", load: next });
  turns();
  asked = [];
  load({ playbackId: "other" });
  expect(asked).toEqual(["none", "mix", "play"]);
  expect(channel()?.source?.id).toBe("other");
});

test("Next plays what is loaded ahead without loading it again, and the current item goes on until then", async () => {
  const press = (playbackId: string) => {
    const soon = { ...next, playbackId };
    load();
    says(plays);
    renderer.play({ type: "next", load: soon });
    asked = [];
    loaded = [];
    renderer.play(soon);
  };
  press("soon");
  expect([asked, loaded]).toEqual([["mix", "play"], []]);
  time = 25;
  says({ next: present(channel()).source });
  expect(last()).toMatchObject({
    playbackId: "soon",
    status: "loading",
    position: 0,
    duration: null,
  });
  const heard = reports.length;
  await Bun.sleep(320);
  expect([asked, channel()?.muted]).toEqual([["mix", "play", "mix"], true]);
  says({ next: undefined, duration: 90 });
  expect(channel()).toMatchObject({ fade: undefined, muted: false });
  expect(reports.slice(heard)).toMatchObject([
    { playbackId: "soon", status: "playing", duration: 90 },
  ]);
  press("sought");
  says({ next: present(channel()).source });
  asked = [];
  renderer.play({ type: "seek", playbackId: "sought", position: 20 });
  expect(asked).toEqual(["pause", "play", "seek 20"]);
  Object.assign(globalThis, { GestureEvent: class {} });
  press("iphone");
  expect(asked).toEqual(["pause", "mix", "play"]);
  Reflect.deleteProperty(globalThis, "GestureEvent");
});

test("a command for another item changes nothing", () => {
  load();
  const before = mix;
  tell({ type: "speed", playbackId: "old", speed: 2 });
  expect(mix).toBe(before);
});

test("a lone Device plays volume v at gain v/100", () => {
  for (const volume of [100, 80, 50, 30, 10, 0]) {
    renderer.play({ type: "volume", volume });
    expect(mix.outputs?.main?.volume ?? 1).toBe(volume / 100);
  }
});

type Scheduling = ConstructorParameters<typeof AudioScheduler>[0];
const sdkGain = (volume: number) => {
  const gainNode = { gain: { value: Number.NaN } };
  const scheduler = new AudioScheduler(
    standIn<Scheduling>({
      stateManager: standIn<Scheduling["stateManager"]>({
        volume,
        muted: false,
      }),
      useHardwareVolume: false,
    })
  );
  Object.assign(scheduler, { gainNode });
  scheduler.updateVolume();
  return gainNode.gain.value;
};
const dB = (gain: number, wanted: number) =>
  Math.abs(20 * Math.log10(gain / wanted));

test("a speaker in a group plays a volume as loud as a lone Device does", () => {
  expect(sdkGain(sendspinVolume(0))).toBe(0);
  for (let volume = 10; volume <= 100; volume++)
    expect(dB(sdkGain(sendspinVolume(volume)), volume / 100)).toBeLessThan(0.3);
  for (let volume = 1; volume < 10; volume++)
    expect(dB(sdkGain(sendspinVolume(volume)), volume / 100)).toBeLessThan(1);
});

test("the same state is reported once; ticks, seeks and a new connection say it again", () => {
  load();
  says(plays);
  const { length } = reports;
  says({ url: "https://couch.example/film.mp4" });
  expect(reports).toHaveLength(length);
  tell({ type: "seek", position: 30 });
  expect(reports).toHaveLength(length + 1);
  expect(last()?.position).toBe(30);
  const again: PlayerState[] = [];
  renderer.connectRenderer((report) => again.push(report));
  expect(again).toHaveLength(1);
  expect(again[0]).toMatchObject({ position: 30, status: "playing" });
  renderer.connectRenderer((report) => reports.push(report));
});

test("a paused load stays paused, and is loading until its media says what it is", () => {
  load({ paused: true });
  expect(asked).toEqual(["none", "mix", "pause"]);
  says({ status: "paused" });
  expect(last()).toMatchObject({ status: "loading", tracks: [] });
  says({ duration: 60 });
  expect(last()?.status).toBe("paused");
});

test("a film that is still on its way to its place says that place, not the start", () => {
  load({ paused: true, startPosition: 183 });
  says({ duration: 660, status: "paused" });
  expect(last()).toMatchObject({ position: 183, status: "paused" });
  expect(localMedia("playback")?.currentTime).toBe(183);
  time = 184;
  says({ picture: true });
  expect(last()?.position).toBe(184);
  tell({ type: "seek", position: 0 });
  expect(last()?.position).toBe(0);
  load({ playbackId: "next" });
  says({ duration: 60 });
  expect(last()?.position).toBe(0);
});

test("a seek that the player has yet to follow is where Core hears that it is", () => {
  load({ paused: true, startPosition: 183 });
  says({ duration: 660, status: "paused" });
  tell({ type: "seek", position: 40 });
  time = 0;
  says({ picture: true });
  expect(last()?.position).toBe(40);
});

test("a seek to the end stops just short of it, so it ends there and never starts over", () => {
  load();
  says(plays);
  asked = [];
  for (const position of [60, 59, 0]) tell({ type: "seek", position });
  expect(asked.filter((what) => what.startsWith("seek"))).toEqual([
    "seek 59.8",
    "seek 59",
    "seek 0",
  ]);
  says({ status: "ended" });
  asked = [];
  for (const position of [60, 20]) tell({ type: "seek", position });
  expect(asked).toEqual(["seek 20"]);
});

test("a paused picture that its group takes back to the start says the start", () => {
  load({ follow: follow(), paused: true, startPosition: 183 });
  time = 183;
  says({ duration: 660, paused: true, picture: true, status: "paused" });
  expect(localMedia("playback")?.currentTime).toBe(183);
  time = 0;
  expect(localMedia("playback")?.currentTime).toBe(0);
});

test("Couch's own HLS goes to hls.js first, another site's to the browser", () => {
  load({ source: "https://couch.example/stream.m3u8" });
  expect(address()).toMatchObject({
    hls: ["hls.js", "native"],
    startQuality: "highest",
  });
  load({ hls: true, source: "https://station.example/live" });
  expect(address()).toMatchObject({
    hls: ["native", "hls.js"],
    protocol: "hls",
  });
  load({ mpegts: true, source: "https://station.example/channel" });
  expect(address().protocol).toBe("mpegts");
  load({
    mimeType: "audio/aac",
    radio: true,
    source: "https://radio.example/live",
  });
  expect(address()).toMatchObject({ live: true, mimeType: "audio/aac" });
});

test("an EVENT playlist begins at its first segment", () => {
  load({ eventStart: true, source: "https://couch.example/event.m3u8" });
  expect(channel()?.startAt).toBe(0);
});

test("subtitle files hide in-band captions, and a relayed file is the one that the stream lists", () => {
  load();
  expect(address().hlsConfig?.enableCEA708Captions).toBe(true);
  load({
    subtitles: [{ language: "en", source: "/en.vtt", title: "English" }],
  });
  expect(address()).toMatchObject({
    hlsConfig: { enableCEA708Captions: false },
    subtitles: [{ label: "English", language: "en", url: "/en.vtt" }],
  });
  const file = encodeURIComponent("https://media.example/en.vtt");
  const identity = present(options.subtitleIdentity);
  expect(identity(`/api/subtitles/signed.vtt?url=${file}`)).toBe(
    "https://media.example/en.vtt"
  );
  expect(identity(`https://couch.example/api/relay/id/key?url=${file}`)).toBe(
    "https://media.example/en.vtt"
  );
  expect(
    identity(`https://other.example/api/relay/id?url=${file}`)
  ).toBeUndefined();
});

test("tracks come by the profile's language, by another Device's choice, and Off is off", () => {
  const preferences = {
    audioDelay: 0,
    audioLanguage: "it",
    speed: 1,
    subtitleLanguage: "en",
    subtitles: "auto" as const,
  };
  load({ preferences });
  expect(channel()).toMatchObject({ audioTrack: "it", subtitleTrack: "en" });
  load({ audioTrack: 1, preferences, subtitleTrack: 2 });
  expect(channel()).toMatchObject({ audioTrack: 1, subtitleTrack: 2 });
  load({ preferences, subtitleTrack: -1 });
  expect(channel()?.subtitleTrack).toBeUndefined();
  load({ preferences: { ...preferences, subtitles: "off" } });
  expect(channel()?.subtitleTrack).toBeUndefined();
  tell({ index: 0, kind: "subtitle", type: "track" });
  expect(channel()?.subtitleTrack).toBe(0);
  tell({ index: -1, kind: "subtitle", type: "track" });
  expect(channel()?.subtitleTrack).toBeUndefined();
});

test("a subtitle that is added is shown, also when the stream had it already", () => {
  const tracks = ["Original", "English"].map(
    (label, index) =>
      ({
        index,
        kind: "subtitle",
        label,
        language: "en",
        selected: false,
      }) as const
  );
  load();
  says({ ...plays, tracks });
  tell({ source: "/en.vtt", title: "English", type: "addSubtitle" });
  expect(address().subtitles).toMatchObject([
    { label: "English", url: "/en.vtt" },
  ]);
  expect(channel()?.subtitleTrack).toBe(1);
});

test("a subtitle file that comes again under another name is still shown", () => {
  const track = {
    index: 0,
    kind: "subtitle",
    language: "en",
    selected: false,
  } as const;
  load({
    subtitles: [{ language: "en", source: "/en.vtt", title: "English" }],
  });
  says({ ...plays, tracks: [{ ...track, label: "English" }] });
  tell({ source: "/en.vtt", title: "English (again)", type: "addSubtitle" });
  expect(channel()?.subtitleTrack).toBe(0);
  says({ tracks: [{ ...track, label: "Inglese" }] });
  tell({ source: "/other.vtt", title: "English", type: "addSubtitle" });
  expect(channel()?.subtitleTrack).toBe(0);
});

test("Core hears the picture, the sound and the subtitles that there are", () => {
  load();
  says({ ...plays, picture: false });
  expect(last()?.tracks?.map(({ id }) => id)).toEqual(["audio"]);
  says({
    picture: true,
    tracks: [
      {
        index: 0,
        kind: "audio",
        label: "English",
        language: "en",
        selected: false,
      },
      {
        index: 1,
        kind: "audio",
        label: "Italiano",
        language: "it",
        selected: true,
      },
      {
        index: 0,
        kind: "subtitle",
        label: "English",
        language: undefined,
        selected: false,
      },
    ],
  });
  expect(last()?.tracks).toMatchObject([
    { id: "video", kind: "video" },
    { id: "audio-0", selected: false },
    { id: "audio-1", language: "it", selected: true },
    { id: "subtitle-0", language: "" },
  ]);
});

test("a Device with only the sound shows no picture, and one with only the picture fetches no sound", () => {
  const split = {
    audioSource: "https://couch.example/sound.m4a",
    source: "https://couch.example/picture.mp4",
  };
  load({ ...split, output: { picture: false, sound: true } });
  expect(channel()).toMatchObject({ muted: false, picture: false });
  expect(address().sound).toBe(split.audioSource);
  load({ ...split, output: { picture: true, sound: false } });
  expect(channel()).toMatchObject({ muted: true, picture: true });
  expect(address().sound).toBeUndefined();
  load({ ...split, output: { picture: false, sound: false } });
  expect(channel()).toBeUndefined();
  expect(last()).toMatchObject({ playbackId: "playback", status: "loading" });
});

test("only sound that comes apart from its picture has a delay to report", () => {
  const preferences = {
    audioDelay: 0.2,
    audioLanguage: "",
    speed: 1,
    subtitleLanguage: "",
    subtitles: "off" as const,
  };
  load({ preferences });
  says(plays);
  expect(last()?.audioDelay).toBeUndefined();
  load({ audioSource: "https://couch.example/sound.m4a", preferences });
  says(plays);
  expect(channel()?.soundDelay).toBe(0.2);
  expect(last()?.audioDelay).toBe(0.2);
  tell({ delay: -0.3, type: "audioDelay" });
  expect(channel()?.soundDelay).toBe(-0.3);
  expect(last()?.audioDelay).toBe(-0.3);
});

test("a picture that is told to follow shared sound leaves this Device's audio delay aside", () => {
  const preferences = {
    audioDelay: 0.2,
    audioLanguage: "",
    speed: 1,
    subtitleLanguage: "",
    subtitles: "off" as const,
  };
  load({ audioSource: "https://couch.example/sound.m4a", preferences });
  tell({ follow: follow(), type: "follow" });
  expect(channel()?.soundDelay).toBe(0);
  tell({ delay: 0.3, type: "audioDelay" });
  expect(channel()?.soundDelay).toBe(0);
  tell({ follow: null, type: "follow" });
  expect(channel()?.soundDelay).toBe(0.3);
});

const effects = () =>
  channel()?.effects?.map(({ enabled, type }) =>
    enabled ? type : `no ${type}`
  );
test("the compressor comes before FX, and neither is asked for where the sound plays elsewhere", () => {
  const fx = {
    effects: [effect("Delay", "echo")],
    enabled: true,
  };
  load({ compressor, fx });
  expect(effects()).toEqual(["nativeCompressor", "Delay"]);
  tell({ settings: { effects: [], enabled: false }, type: "fx" });
  tell({ settings: { ...compressor, enabled: false }, type: "compressor" });
  expect(effects()).toEqual(["no nativeCompressor"]);
  tell({ compressor, follow: follow(), fx, type: "follow" });
  expect(effects()).toEqual([]);
  load({ compressor, fx, liveSourceId: "screen" });
  expect(effects()).toEqual([]);
});

test("a volume held back for Bass and Treble always rises, and leaves room for all they raise", () => {
  for (let raised = 1; raised <= 6; raised++) {
    const levels = Array.from({ length: 101 }, (_, volume) =>
      heldBack(volume, { bass: -6, treble: raised })
    );
    expect(
      levels.every(
        (level, volume) => !volume || level > present(levels[volume - 1])
      )
    ).toBe(true);
    expect(Math.max(...levels) * 10 ** (raised / 20)).toBeLessThanOrEqual(
      100.001
    );
  }
  expect(heldBack(80, { bass: -6, treble: -1 })).toBe(80);
});

const bands = () =>
  channel()?.effects?.map((one) => [one.type, "gain" in one && one.gain]);
test("Bass and Treble are the last thing a Device that plays by itself does to the sound", () => {
  load({ compressor, tone: { bass: 3, treble: -2 } });
  expect(bands()?.slice(1)).toEqual([
    ["nativeFilter", 3],
    ["nativeFilter", -2],
  ]);
  tell({ type: "tone" });
  expect(bands()?.length).toBe(1);
  tell({ follow: null, tone: { bass: 1, treble: 0 }, type: "follow" });
  expect(bands()?.length).toBe(3);
  tell({ follow: follow(), type: "follow" });
  expect(bands()).toEqual([]);
});

test("Pause silences what FX still ring with, whoever paused, and Play is heard from its start", () => {
  load({ fx: { enabled: true, effects: [effect("Delay", "echo")] } });
  says(plays);
  expect(channel()?.muted).toBe(false);
  says({ paused: true, status: "paused" });
  expect(channel()?.muted).toBe(true);
  asked = [];
  tell({ type: "pause", paused: false });
  expect([asked, channel()?.muted]).toEqual([["mix", "play"], false]);
});

test("what plays goes on while Core sends it again for the compressor or FX, and Core hears that it plays", () => {
  const source = "https://couch.example/readable.mp4";
  load();
  says(plays);
  asked = [];
  reports.length = 0;
  load({ compressor, source, startPosition: 12 });
  expect(asked).toEqual(["mix"]);
  expect(address()).toMatchObject({ url: source });
  expect(channel()?.effects).toMatchObject([
    { id: "compressor", enabled: true },
  ]);
  expect(reports).toMatchObject([
    { playbackId: "playback", status: "playing" },
  ]);
  const again = (changes: Partial<Load>, heard: Partial<Heard> = plays) => {
    load();
    says(heard);
    asked = [];
    load({ compressor, source, ...changes });
    return asked[0];
  };
  expect(again({ compressor: undefined })).toBe("none");
  expect(again({ paused: true })).toBe("none");
  expect(again({ playbackId: "another" })).toBe("none");
  expect(again({}, { status: "failed" })).toBe("none");
  Object.assign(document, { hidden: true });
  expect(again({})).toBe("mix");
  Object.assign(globalThis, { GestureEvent: class {} });
  expect(again({})).toBe("none");
  Object.assign(document, { hidden: false });
  expect(again({})).toBe("mix");
  Reflect.deleteProperty(globalThis, "GestureEvent");
});

test("the page learns what this Device's player can't do, and how it plays", () => {
  load({ compressor });
  expect(now()).toMatchObject({
    playbackId: "playback",
    throughWebAudio: false,
  });
  says({ ...plays, url: "https://couch.example/film.mp4" });
  expect(now()?.throughWebAudio).toBe(false);
  says({ url: undefined });
  tell({ settings: { ...compressor, enabled: false }, type: "compressor" });
  expect(now()?.throughWebAudio).toBe(true);
  tell({ type: "stop" });
  expect(now()).toBeNull();
});

test("a picture of shared sound is silent, follows its clock and reports the programme's speed", () => {
  load({
    audioSource: "https://couch.example/sound.m4a",
    follow: follow(),
    paused: true,
  });
  expect(asked).toEqual(["none", "mix"]);
  expect(channel()?.muted).toBe(true);
  expect(address().sound).toBeUndefined();
  expect(clock?.()).toBeNull();
  shared = { position: 12, speed: 1.5 };
  expect(clock?.()).toEqual({ ...shared, isAired: false });
  says(plays);
  expect(last()).toMatchObject({ speed: 1.5, timeline: { mapping: "media" } });
  shared = { position: 12, speed: 0 };
  expect(clock?.()).toEqual({ ...shared, isAired: false });
  says({ paused: true, status: "paused" });
  expect(last()).toMatchObject({ speed: 1.5, status: "paused" });
  shared = null;
  load({ follow: follow(), playbackId: "next" });
  expect(clock?.()).toBeNull();
  expect(last()).toMatchObject({ playbackId: "next", speed: 1 });
  tell({ type: "stop", playbackId: "next" });
  expect(clock).toBeUndefined();
});

test("the next item doesn't go where the clock says that the last one was", () => {
  let at = 0;
  const timer = spyOn(performance, "now").mockImplementation(() => at);
  load({ playbackId: "song" });
  tell({ follow: follow(), playbackId: "song", type: "follow" });
  shared = { position: 209, speed: 1 };
  expect(clock?.()).toMatchObject({ position: 209 });
  load({ follow: follow(), playbackId: "film", startPosition: 0 });
  expect(clock?.()).toBeNull();
  shared = { position: 210, speed: 0 };
  expect(clock?.()).toBeNull();
  shared = { position: 0, speed: 0 };
  expect(clock?.()).toMatchObject({ position: 0 });
  shared = { position: 30, speed: 1 };
  expect(clock?.()).toMatchObject({ position: 30 });
  shared = { position: -0.1, speed: 1 };
  expect(clock?.()).toBeNull();
  at = 400;
  expect(clock?.()).toMatchObject({ position: -0.1 });
  shared = { position: 30, speed: 1 };
  expect(clock?.()).toMatchObject({ position: 30 });
  shared = { position: 0.1, speed: 1 };
  expect(clock?.()).toBeNull();
  at = 800;
  expect(clock?.()).toMatchObject({ position: 0.1 });
  shared = { position: 30, speed: 1 };
  load({ follow: follow(), playbackId: "other", startPosition: 60 });
  expect(clock?.()).toBeNull();
  at = 2800;
  expect(clock?.()).toMatchObject({ position: 30 });
  tell({ playbackId: "other", type: "stop" });
  shared = null;
  timer.mockRestore();
});

test("what plays follows without loading again, unless only hls.js can tell the broadcast's time", () => {
  load();
  tell({ speed: 1.5, type: "speed" });
  asked = [];
  tell({ follow: follow(), type: "follow" });
  expect(asked).toEqual(["mix"]);
  expect(clock).toBeDefined();
  expect(last()).toMatchObject({ speed: 1.5 });
  shared = { position: 12, speed: 2 };
  clock?.();
  says(plays);
  expect(last()).toMatchObject({ speed: 2 });
  tell({ follow: null, type: "follow" });
  shared = null;
  tell({ follow: follow(), type: "follow" });
  expect(last()).toMatchObject({ speed: 1.5 });
  load({ hls: true, source: "https://station.example/live" });
  asked = [];
  tell({ follow: follow("source-pts"), type: "follow" });
  expect(asked).toEqual(["none", "mix"]);
  expect(address().hls).toEqual(["hls.js", "native"]);
  shared = { position: 1200, speed: 1 };
  expect(clock?.()).toEqual({ ...shared, isAired: true });
});

test("a picture that can't find the shared sound's place says so, and is given only its speed", () => {
  load({
    follow: follow("source-pts"),
    source: "https://couch.example/live.m3u8",
  });
  says({ live: true, picture: true, status: "playing" });
  expect(last()?.timeline).toEqual({ mapping: "hls" });
  says({ without: ["clock"] });
  expect(last()?.timeline).toMatchObject({ mapping: "unavailable" });
  expect(last()?.timeline).toHaveProperty(
    "error",
    expect.stringMatching(/in step with the sound/u)
  );
  shared = { position: 500, speed: 1 };
  const { timeline, ...unmapped } = follow("source-pts");
  load({
    follow: { ...unmapped, timeline: { ...timeline, mapping: "unavailable" } },
    mpegts: true,
  });
  expect(clock?.()).toEqual({ speed: 1 });
});

test("a paused station or live stream resumes at its live edge, loading again; a playing one or a film carries on", () => {
  load({ radio: true, source: "https://radio.example/live.mp3" });
  says({ live: true, paused: false, status: "playing" });
  tell({ index: 1, kind: "audio", type: "track" });
  asked = [];
  tell({ paused: false, type: "pause" });
  expect(asked).toEqual(["play"]);
  says({ paused: true, status: "paused" });
  asked = [];
  tell({ paused: false, type: "pause" });
  expect(asked).toEqual(["none", "mix", "play"]);
  expect(channel()).toMatchObject({ audioTrack: 1 });
  says({ duration: 60 });
  expect(last()?.duration).toBeNull();
  load({ startPosition: 5 });
  says({ ...plays, paused: true, status: "paused" });
  asked = [];
  tell({ paused: false, type: "pause" });
  expect(asked).toEqual(["play"]);
});

const fails = (error: ConstructorParameters<typeof AudioPlaybackError>[0]) =>
  says({ error: new AudioPlaybackError(error), status: "failed" });
test.each([
  [
    { code: "MEDIA_ERR_NETWORK", message: "", status: 403 },
    "The website refused to send this. Try again.",
  ],
  [
    { cause: "Format error", code: "MEDIA_ERR_SRC_NOT_SUPPORTED", message: "" },
    "Format error",
  ],
  [
    { code: "MEDIA_ERR_SRC_NOT_SUPPORTED", message: "" },
    "This didn't load. It may be gone, or in a form Couch can't play.",
  ],
  [
    { code: "MEDIA_ERR_DECODE", message: "", reason: "decode" },
    "This doesn't play here. Try it on another device.",
  ],
  [
    { code: "HLS_bufferAddCodecError", message: "", reason: "unsupported" },
    "Receiver can't play this format. Play it on another device.",
  ],
  [
    { code: "HLS_manifestLoadError", message: "", reason: "network" },
    "This didn't load. It may be gone, or in a form Couch can't play.",
  ],
  [
    { code: "HLS_internalException", message: "" },
    "The website stopped sending this. Try again.",
  ],
] as const)(
  "%o is told as %p, and only another load plays again",
  (reported, words) => {
    load();
    says(plays);
    fails(reported);
    expect(last()).toMatchObject({ error: words, status: "error" });
    asked = [];
    tell({ paused: false, type: "pause" });
    expect(asked).toEqual([]);
    load();
    expect(last()).toMatchObject({ error: null, status: "loading" });
  }
);

test("Core hears that a decoder broke, not of an address or a server that refused", () => {
  load({ startPosition: 62 });
  const notSupported = { code: "MEDIA_ERR_SRC_NOT_SUPPORTED", message: "" };
  fails(notSupported);
  expect(last()?.broken).toBeUndefined();
  for (const [error, broken] of [
    [notSupported, true],
    [{ code: "MEDIA_ERR_DECODE", message: "", reason: "decode" }, true],
    [{ code: "MEDIA_ERR_NETWORK", message: "", reason: "network" }, undefined],
    [{ code: "HLS_fragLoadError", message: "", status: 403 }, undefined],
  ] as const) {
    load({ startPosition: 62 });
    says(plays);
    fails(error);
    expect(
      parsePlayer(JSON.stringify({ type: "player", state: last() }))?.broken
    ).toBe(broken);
  }
});

test("trouble that the player still gets over is no error to Core", () => {
  load();
  says(plays);
  says({
    error: new AudioPlaybackError({
      code: "HLS_fragLoadError",
      message: "",
      recoverable: true,
    }),
  });
  expect(last()).toMatchObject({ error: null, status: "playing" });
});

class FakeStream implements Pick<MediaStream, "getTracks"> {
  readonly #tracks: MediaStreamTrack[];
  constructor(tracks: MediaStreamTrack[]) {
    this.#tracks = tracks;
  }
  getTracks() {
    return this.#tracks;
  }
}
Object.assign(globalThis, { MediaStream: FakeStream });

test("a capture gets each set of its tracks, and its errors can't damage what replaced it", () => {
  const kinds = (given: unknown) =>
    given instanceof FakeStream && given.getTracks().map(({ kind }) => kind);
  const tracks: MediaStreamTrack[] = [];
  const stream = standIn<MediaStream>(new FakeStream(tracks));
  const output = { picture: true, sound: true, volume: 75 };
  const capture: Load = {
    liveOutput: output,
    liveSourceId: "s",
    playbackId: "live",
    source: "",
    type: "load",
  };
  renderer.attachStream(capture, stream);
  expect(last()).toMatchObject({ playbackId: "live", speed: 1, volume: 75 });
  expect(mix.outputs?.main?.volume).toBe(0.75);
  expect(localMedia("live")).toBeNull();
  const empty = channel()?.source;
  tracks.push(standIn<MediaStreamTrack>({ id: "v", kind: "video", label: "" }));
  renderer.streamChanged("live", stream);
  expect(channel()?.source).not.toEqual(empty);
  expect(kinds(resolved())).toEqual(["video"]);
  says({ paused: false, status: "playing" });
  expect(last()).toMatchObject({
    duration: null,
    seekable: false,
    tracks: [{ id: "v", kind: "video", label: "Video" }],
  });
  asked = [];
  tell({ playbackId: "live", position: 9, type: "seek" });
  expect(asked).toEqual([]);
  renderer.streamChanged("live", stream, "connection failed");
  expect(last()).toMatchObject({ error: "connection failed", status: "error" });
  renderer.attachStream(capture, standIn<MediaStream>(new FakeStream([])));
  renderer.streamChanged("live", stream, "stale failure");
  expect(last()?.error).toBeNull();
});

test("Tap to hear asks for the player's sound and for the synced sound, also after the shell comes back", () => {
  const heard: boolean[] = [];
  const stop = onBlocked((blocked) => heard.push(blocked));
  load();
  says({ duration: 60, paused: false, picture: true, status: "blocked" });
  expect(last()?.status).toBe("loading");
  says({ without: ["sound"] });
  expect(last()?.status).toBe("playing");
  says({ picture: false });
  expect(last()?.status).toBe("playing");
  says(plays);
  expect(heard).toEqual([false, true, false]);
  stop();
  let unlocked = 0;
  waitForTap(() => (unlocked += 1));
  const again: boolean[] = [];
  const stopAgain = onBlocked((blocked) => again.push(blocked));
  hear();
  expect(again).toEqual([true, false]);
  expect(unlocked).toBe(1);
  stopAgain();
});

test("FX that can't run is told once", () => {
  notices.length = 0;
  load();
  says({ effectsProblem: "unsupported" });
  says({ ...plays, effectsProblem: "unsupported" });
  expect(notices).toEqual([
    "This browser can't run FX here, so this item plays without it",
  ]);
});

test("a device too slow for its effects says that, not that the browser can't run them", () => {
  notices.length = 0;
  load();
  says({ ...plays, effectsProblem: "too-slow" });
  expect(notices).toEqual([
    "This device is too slow for these effects, so this item plays without them",
  ]);
});
