import { beforeEach, expect, jest, mock, test } from "bun:test";
import { parsePlayer } from "../src/server/validation";
import type { PlaybackCommand, PlayerState } from "../src/shared/protocol";

// What Core sends this Device while its player, live sharing or synced sound still loads, or can't.
const happened: string[] = [];
/** Each part answers when a test lets it. */
let answers: PromiseWithResolvers<unknown>[] = [];
const loading = (part: string) => {
  happened.push(`load ${part}`);
  const answer = Promise.withResolvers<unknown>();
  answers.push(answer);
  return answer.promise;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const playing: PlayerState = {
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
const renderer = {
  play: ({ type }: PlaybackCommand) => happened.push(`player ${type}`),
  connectRenderer: (report: (state: PlayerState) => void) => {
    happened.push("player reports");
    report(playing);
    return () => happened.push("player stops");
  },
};
const live = {
  play: (command: PlaybackCommand) => {
    const mine = command.type === "load" && !!command.livePeerId;
    if (mine) happened.push("live receives");
    return mine;
  },
  receive: ({ type }: { type: string }) => happened.push(`live ${type}`),
};
void mock.module("../src/client/session/parts", () => ({ loadPlayer: () => loading("player") }));
void mock.module("../src/client/session/device-id", () => ({ localDeviceName: () => "Phone" }));
const page = { hidden: false };
Object.assign(globalThis, { document: page });
const { connectPlayer, connectSharing } = await import("../src/client/session/player-connection");

let reports: PlayerState[] = [];
const connect = () =>
  connectPlayer({
    report: (state) => {
      reports.push(state);
      // Core hangs up on a report that it can't read.
      expect(parsePlayer(JSON.stringify({ type: "player", state }))).not.toBeNull();
    },
    live: () => null,
    openLive: () => loading("live") as Promise<never>,
  });
const load = (playbackId: string, changes = {}) =>
  ({
    playbackId,
    source: "https://couch.example/a.mp3",
    type: "load",
    ...changes,
  }) as PlaybackCommand;
const told = () => reports.map(({ playbackId, status }) => [playbackId, status]);
beforeEach(() => {
  happened.length = 0;
  answers = [];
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
  for (let answered = 0; answered < answers.length; answered++) {
    answers[answered]!.resolve(renderer);
    await settle();
  }
  // It reports once it has the item, never that it is idle meanwhile.
  expect(happened.filter((event) => event !== "load player")).toEqual([
    "player load",
    "player reports",
    "player volume",
    "player pause",
  ]);
  // From then on the player says it itself.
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
  answers[0]!.reject(new Error("offline"));
  await settle();
  // Core has gone on to another item.
  expect(told().at(-1)).toEqual(["b", "loading"]);
  answers[1]!.reject(new Error("offline"));
  await settle();
  expect(reports.at(-1)).toMatchObject({
    error: "Phone couldn't load the player. Check its connection and try again.",
    playbackId: "b",
    status: "error",
  });
  player.play(load("b"));
  expect(told().at(-1)).toEqual(["b", "loading"]);
  await settle();
  answers[2]!.resolve(renderer);
  await settle();
  expect(happened.slice(-2)).toEqual(["player load", "player reports"]);
});

test("an item keeps its place while the player loads, also when that can't", async () => {
  const player = connect();
  player.play(load("a", { startPosition: 183 }));
  expect(reports.at(-1)).toMatchObject({ position: 183, status: "loading" });
  await settle();
  answers[0]!.reject(new Error("offline"));
  await settle();
  expect(reports.at(-1)).toMatchObject({ position: 183, status: "error" });
});

test("in Safari an error waits until a page that is being left is gone, but not on a hidden page", async () => {
  jest.useFakeTimers();
  try {
    const player = connect();
    let report = (_state: PlayerState) => {};
    player.play(load("a"));
    await Promise.resolve();
    answers[0]!.resolve({
      ...renderer,
      connectRenderer: (listener: typeof report) => {
        report = listener;
        return () => {};
      },
    });
    for (let i = 0; i < 9; i++) await Promise.resolve();
    const loading = { ...playing, status: "loading" as const };
    const broken = { ...playing, error: "This media couldn't load.", status: "error" as const };
    report(broken);
    expect(told().at(-1)).toEqual(["a", "error"]);
    Object.assign(globalThis, { GestureEvent: Event });
    report(loading);
    report(broken);
    expect(told().at(-1)).toEqual(["a", "loading"]);
    jest.advanceTimersByTime(1_000);
    expect(told().at(-1)).toEqual(["a", "error"]);
    // What plays by then has no error.
    report(broken);
    report(playing);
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
  player.receive({ type: "liveSignal" } as never);
  await settle();
  answers[0]!.resolve(renderer);
  await settle();
  expect(happened).toEqual(["load player", "load live"]);
  answers[1]!.resolve(live);
  await settle();
  answers[2]!.resolve(live);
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
  answers[0]!.resolve(renderer);
  await settle();
  expect(happened).toEqual(["load player"]);
});

test("sharing that ends while live sharing still loads opens no picker and no microphone", async () => {
  const sharer = {
    audioInputs: async () => happened.push("asks for the microphone"),
    end: async () => happened.push("ends"),
    start: async () => happened.push("captures"),
  } as never;
  let current = null;
  const sharing = connectSharing({
    live: () => current,
    openLive: () => loading("live") as Promise<never>,
  });
  const begun = [sharing.start({} as never), sharing.audioInputs(false)];
  await sharing.end();
  current = sharer;
  for (const { resolve } of answers) resolve(sharer);
  expect((await Promise.allSettled(begun)).map(({ status }) => status)).toEqual([
    "rejected",
    "rejected",
  ]);
  expect(happened).toEqual(["load live", "load live"]);
  // The next one begins as ever.
  const next = sharing.start({} as never);
  answers.at(-1)!.resolve(sharer);
  await next;
  await sharing.end();
  expect(happened.slice(2)).toEqual(["load live", "captures", "ends"]);
});
