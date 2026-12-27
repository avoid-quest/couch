import { expect, mock, test } from "bun:test";

// The parts of the page that load late, with stand-ins for what is in them.
const heard: unknown[][] = [];
const toasts: string[] = [];
let isOffline = false;
void mock.module("../src/client/toasts", () => ({
  failed: (text: string) => toasts.push(text),
}));
void mock.module("../src/client/session/sendspin", () => {
  if (isOffline) throw new Error("offline");
  return { listen: (...wanted: unknown[]) => heard.push(wanted) };
});
void mock.module("../src/client/session/renderer", () => {
  if (isOffline) throw new Error("offline");
  return {
    renderInto: (parent: { shows: number }) => {
      parent.shows++;
      return () => parent.shows--;
    },
  };
});
const { listen, loadPlayer, renderInto, whenIdle } = await import("../src/client/session/parts");
const { hear, onBlocked } = await import("../src/client/session/tap-to-hear");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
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
  expect(toasts).toEqual(["Couldn't start sound."]);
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

test("the picture shows once the player is there, also at a later try, and never where it left", async () => {
  const place = () => ({ shows: 0 }) as unknown as HTMLElement & { shows: number };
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
