import { beforeEach, expect, jest, test } from "bun:test";

import { parsePlayer } from "../src/server/validation";
import type { LiveSelection, LiveSource } from "../src/shared/live-input";
import type { PlaybackCommand, PlayerState } from "../src/shared/protocol";
import { present, storageIn, nothing, standIn } from "./values.fixture";

type Options = Parameters<
  typeof import("../src/client/session/player-connection").connectPlayer
>[0];
type Live = Awaited<ReturnType<Options["openLive"]>>;
type Renderer = Awaited<ReturnType<NonNullable<Options["openPlayer"]>>>;
const happened: string[] = [];
let players: PromiseWithResolvers<Renderer>[] = [];
let lives: PromiseWithResolvers<Live>[] = [];
const loading = <Part>(name: string, asked: PromiseWithResolvers<Part>[]) => {
  happened.push(`load ${name}`);
  const answer = Promise.withResolvers<Part>();
  asked.push(answer);
  return answer.promise;
};
const openPlayer = () => loading("player", players);
const openLive = () => loading("live", lives);
const settle = () => Bun.sleep(1);
const nowPlaying: PlayerState = {
  playbackId: "a",
  status: "playing",
  buffering: false,
  position: 0,
  duration: 60,
  volume: 100,
  seekable: true,
  error: null,
  speed: 1,
};
const renderer = standIn<Renderer>({
  play: ({ type }: PlaybackCommand) => happened.push(`player ${type}`),
  connectRenderer: (report: (state: PlayerState) => void) => {
    happened.push("player reports");
    report(nowPlaying);
    return () => happened.push("player stops");
  },
});
const live = standIn<Live>({
  play: (command: PlaybackCommand) => {
    const mine = command.type === "load" && !!command.livePeerId;
    if (mine) happened.push("live receives");
    return mine;
  },
  receive: ({ type }: { type: string }) => happened.push(`live ${type}`),
});
const page = { hidden: false };
Object.assign(globalThis, {
  document: page,
  localStorage: storageIn(new Map([["couch.device-name", "Phone"]])),
});
const { connectPlayer, connectSharing } =
  await import("../src/client/session/player-connection");

let reports: PlayerState[] = [];
const connect = () =>
  connectPlayer({
    report: (state) => {
      reports.push(state);
      expect(
        parsePlayer(JSON.stringify({ type: "player", state }))
      ).not.toBeNull();
    },
    live: () => null,
    openLive,
    openPlayer,
  });
const load = (playbackId: string, changes = {}) =>
  standIn<PlaybackCommand>({
    playbackId,
    source: "https://couch.example/a.mp3",
    type: "load",
    ...changes,
  });
const told = () =>
  reports.map(({ playbackId, status }) => [playbackId, status]);
beforeEach(() => {
  happened.length = 0;
  players = [];
  lives = [];
  reports = [];
});

test("a remote is sent a volume, and loads nothing for it", async () => {
  const player = connect();
  player.play({ type: "volume", volume: 40 });
  player.play({ type: "stop" });
  await settle();
  expect(happened).toEqual([]);
  expect(told()).toEqual([[null, "idle"]]);
});

test("Core hears that an item loads, and its commands reach the player in their order", async () => {
  const player = connect();
  player.play(load("a"));
  expect(told()).toEqual([
    [null, "idle"],
    ["a", "loading"],
  ]);
  player.play({ type: "volume", volume: 40 });
  player.play({ paused: true, playbackId: "a", type: "pause" });
  await settle();
  expect(happened).toEqual(["load player"]);
  for (let answered = 0; answered < players.length; answered++) {
    present(players[answered]).resolve(renderer);
    await settle();
  }
  expect(happened.filter((event) => event !== "load player")).toEqual([
    "player load",
    "player reports",
    "player volume",
    "player pause",
  ]);
  const { length } = reports;
  player.play(load("b"));
  expect(reports).toHaveLength(length);
  player.close();
  expect(happened.at(-1)).toBe("player stops");
});

test("a player that can't load is an error of the item that wants it, and the next one tries again", async () => {
  const player = connect();
  player.play(load("a"));
  await settle();
  player.play(load("b"));
  present(players[0]).reject(new Error("offline"));
  await settle();
  expect(told().at(-1)).toEqual(["b", "loading"]);
  present(players[1]).reject(new Error("offline"));
  await settle();
  expect(reports.at(-1)).toMatchObject({
    error: "Phone couldn't get ready to play. Try again.",
    playbackId: "b",
    status: "error",
  });
  player.play(load("b"));
  expect(told().at(-1)).toEqual(["b", "loading"]);
  await settle();
  present(players[2]).resolve(renderer);
  await settle();
  expect(happened.slice(-2)).toEqual(["player load", "player reports"]);
});

test("an item keeps its place while the player loads, also when that can't", async () => {
  const player = connect();
  player.play(load("a", { startPosition: 183 }));
  expect(reports.at(-1)).toMatchObject({ position: 183, status: "loading" });
  await settle();
  present(players[0]).reject(new Error("offline"));
  await settle();
  expect(reports.at(-1)).toMatchObject({ position: 183, status: "error" });
});

test("in Safari an error waits until a page that is being left is gone, but not on a hidden page", async () => {
  jest.useFakeTimers();
  try {
    const player = connect();
    let report: (state: PlayerState) => void = nothing;
    player.play(load("a"));
    await Promise.resolve();
    present(players[0]).resolve({
      ...renderer,
      connectRenderer: (listener: typeof report) => {
        report = listener;
        return () => {};
      },
    });
    for (let i = 0; i < 9; i++) await Promise.resolve();
    const waiting = { ...nowPlaying, status: "loading" as const };
    const broken = {
      ...nowPlaying,
      error: "This media couldn't load.",
      status: "error" as const,
    };
    report(broken);
    expect(told().at(-1)).toEqual(["a", "error"]);
    Object.assign(globalThis, { GestureEvent: Event });
    report(waiting);
    report(broken);
    expect(told().at(-1)).toEqual(["a", "loading"]);
    jest.advanceTimersByTime(1_000);
    expect(told().at(-1)).toEqual(["a", "error"]);
    report(broken);
    report(nowPlaying);
    jest.advanceTimersByTime(1_000);
    expect(told().at(-1)).toEqual(["a", "playing"]);
    page.hidden = true;
    report(broken);
    expect(told().at(-1)).toEqual(["a", "error"]);
    page.hidden = false;
    report(broken);
    const { length } = reports;
    player.close();
    jest.advanceTimersByTime(1_000);
    expect(reports).toHaveLength(length);
  } finally {
    Reflect.deleteProperty(globalThis, "GestureEvent");
    page.hidden = false;
    jest.useRealTimers();
  }
});

test("a shared screen's signals wait for the receiver that they are for", async () => {
  const player = connect();
  player.play(load("a", { livePeerId: "peer", liveSourceId: "screen" }));
  player.receive(
    standIn<Parameters<typeof player.receive>[0]>({ type: "liveSignal" })
  );
  await settle();
  present(players[0]).resolve(renderer);
  await settle();
  expect(happened).toEqual(["load player", "load live"]);
  present(lives[0]).resolve(live);
  await settle();
  present(lives[1]).resolve(live);
  await settle();
  expect(happened.slice(2)).toEqual([
    "live receives",
    "player reports",
    "load live",
    "live liveSignal",
  ]);
});

test("nothing begins on a connection that is gone", async () => {
  const player = connect();
  player.play(load("a"));
  await settle();
  player.close();
  present(players[0]).resolve(renderer);
  await settle();
  expect(happened).toEqual(["load player"]);
});

test("sharing that ends while live sharing still loads opens no picker and no microphone", async () => {
  const sharer = standIn<Live>({
    audioInputs: () => {
      happened.push("asks for the microphone");
      return Promise.resolve([]);
    },
    end: () => {
      happened.push("ends");
      return Promise.resolve();
    },
    start: () => {
      happened.push("captures");
      return Promise.resolve(standIn<LiveSource>({}));
    },
  });
  let current: ReturnType<Parameters<typeof connectSharing>[0]["live"]> = null;
  const sharing = connectSharing({
    live: () => current,
    openLive,
  });
  const begun = [
    sharing.start(standIn<LiveSelection>({})),
    sharing.audioInputs(false),
  ];
  await sharing.end();
  current = sharer;
  for (const { resolve } of lives) resolve(sharer);
  const all = await Promise.allSettled(begun);
  expect(all.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
  expect(happened).toEqual(["load live", "load live"]);
  const next = sharing.start(standIn<LiveSelection>({}));
  present(lives.at(-1)).resolve(sharer);
  await next;
  await sharing.end();
  expect(happened.slice(2)).toEqual(["load live", "captures", "ends"]);
});
