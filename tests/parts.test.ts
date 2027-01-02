import { expect, mock, test } from "bun:test";

import { standIn } from "./values.fixture";

const heard: unknown[][] = [];
const toasts: string[] = [];
let isOffline = false,
  isComputer = false;
// oxlint-disable-next-line avoid/no-mock-soup-in-tests -- The page loads the synced sound once, and this is about when; what lies behind it is covered by the integration tests with the real library, and by runs on real devices.
void mock.module("../src/client/session/sendspin", () => {
  if (isOffline) throw new Error("offline");
  return {
    listen: (...wanted: unknown[]) => heard.push(wanted),
    playsWorklets: () => isComputer,
  };
});
let waiting = 0;
let whileItLoads: (() => void) | undefined;
// oxlint-disable-next-line avoid/no-mock-soup-in-tests -- The page loads Live's player once, and this is about when; what lies behind it is covered by the integration tests with the real library, and by runs on real devices.
void mock.module("../src/client/session/live-player", () => {
  whileItLoads?.();
  return { getReady: () => (waiting ||= 1), endReady: () => (waiting = 0) };
});
const page = { hidden: false, addEventListener() {} };
Object.assign(globalThis, { document: page });
let players = 0;
// oxlint-disable-next-line avoid/no-mock-soup-in-tests -- The page loads the player once, and this is about when; what lies behind it is covered by the integration tests with the real library, and by runs on real devices.
void mock.module("../src/client/session/renderer", () => {
  players++;
  if (isOffline) throw new Error("offline");
  return {
    renderInto: (parent: { shows: number }) => {
      parent.shows++;
      return () => parent.shows--;
    },
  };
});
const {
  listen,
  liveToJoin,
  loadPlayer,
  preparePlayer,
  readyLive,
  renderInto,
  whenIdle,
} = await import("../src/client/session/parts");
const { currentLine, onLine } = await import("../src/client/toasts");
onLine(() => {
  const line = currentLine();
  if (line) toasts.push(line.text);
});
const { hear, onBlocked } = await import("../src/client/session/tap-to-hear");
const settle = () => Bun.sleep(1);
const credentials = { origin: "https://couch.example", token: "t" };

test("nothing loads to stop a sound that never played, and no tap brings back one that Core stopped", async () => {
  listen(false, false, credentials, "Phone");
  await settle();
  expect(heard).toEqual([]);
  const asks: boolean[] = [];
  const stop = onBlocked((blocked) => asks.push(blocked));
  isOffline = true;
  for (const tapsMeanwhile of [false, true]) {
    listen(true, false, credentials, "Phone");
    await settle();
    expect(asks.at(-1)).toBe(true);
    listen(false, false, credentials, "Phone");
    if (tapsMeanwhile) hear();
    await settle();
    expect(asks.at(-1)).toBe(false);
  }
  stop();
});

test("synced sound starts as Core last asked, also from a tap once it can load", async () => {
  toasts.length = 0;
  isOffline = true;
  listen(true, false, credentials, "Phone");
  await settle();
  expect(toasts).toEqual(["The sound didn't start"]);
  isOffline = false;
  hear();
  await settle();
  expect(heard).toEqual([[true, false, credentials, "Phone"]]);
  heard.length = 0;
  listen(true, false, credentials, "Phone");
  listen(false, true, credentials, "Phone");
  await settle();
  expect(heard.at(-1)).toEqual([false, true, credentials, "Phone"]);
  expect(heard.some(([on]) => on)).toBe(false);
});

test("Live's player gets ready only while there is one to join, in a page somebody looks at", async () => {
  isOffline = false;
  const live = { codec: "auto" as const, sourceId: "stage" };
  const end = mock(() => liveToJoin(false));
  whileItLoads = end;
  liveToJoin(true);
  liveToJoin(false);
  await settle();
  expect(end).not.toHaveBeenCalled();
  liveToJoin(true);
  await settle();
  expect(end).toHaveBeenCalled();
  expect(waiting).toBe(0);
  isComputer = true;
  liveToJoin(true);
  await settle();
  expect(waiting).toBe(0);
  liveToJoin(false);
  isComputer = false;
  page.hidden = true;
  liveToJoin(true);
  await settle();
  expect(waiting).toBe(0);
  page.hidden = false;
  readyLive();
  await settle();
  expect(waiting).toBe(1);
  waiting = 0;
  listen(true, false, credentials, "Phone", live);
  await settle();
  expect(waiting).toBe(0);
  listen(false, false, credentials, "Phone");
  await settle();
  expect(waiting).toBe(1);
  liveToJoin(false);
  expect(waiting).toBe(0);
});

test("the player doesn't load ahead while there is a Live, and does once it has ended", async () => {
  isOffline = true;
  players = 0;
  liveToJoin(true);
  preparePlayer();
  await settle();
  expect(players).toBe(0);
  liveToJoin(false);
  preparePlayer();
  liveToJoin(true);
  await settle();
  expect(players).toBe(0);
  liveToJoin(false);
  preparePlayer();
  await settle();
  expect(players).toBe(1);
  isOffline = false;
});

const place = () => standIn<HTMLElement & { shows: number }>({ shows: 0 });
test("the picture shows once the player is there, also at a later try, and never where it left", async () => {
  const [first, second, third] = [place(), place(), place()];
  isOffline = true;
  const leave = renderInto(first);
  leave?.();
  renderInto(second);
  await settle();
  expect(second.shows).toBe(0);
  isOffline = false;
  await loadPlayer();
  await settle();
  expect([first.shows, second.shows]).toEqual([0, 1]);
  const leaveThird = renderInto(third);
  expect(third.shows).toBe(1);
  leaveThird?.();
  expect(third.shows).toBe(0);
});

test("Safari has no idle callback, and what waits for an idle page still runs there", async () => {
  expect("requestIdleCallback" in globalThis).toBe(false);
  let runs = 0;
  whenIdle(() => runs++, { timeout: 50 });
  await settle();
  expect(runs).toBe(1);
});
