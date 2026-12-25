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
const { listen, loadPlayer, renderInto } = await import("../src/client/session/parts");
const { hear } = await import("../src/client/session/tap-to-hear");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const credentials = { origin: "https://couch.example", token: "t" };

test("synced sound starts as Core last asked, also from a tap once it can load, and nothing loads to stop it before", async () => {
  listen(false, false, credentials, "Phone");
  await settle();
  expect(heard).toEqual([]);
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
