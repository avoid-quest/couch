import { expect, test } from "bun:test";

const phone =
  "Mozilla/5.0 (Linux; Android 10; K) Chrome/161.0.0.0 Mobile Safari/537.36";
const computer =
  "Mozilla/5.0 (X11; Linux x86_64) Chrome/161.0.0.0 Safari/537.36";
const minute = 60_000;

class Element {
  volume = 1;
  paused = true;
  calls: string[] = [];
  play = () => {
    this.paused = false;
    this.calls.push("play");
    return Promise.resolve();
  };
  pause = () => {
    this.paused = true;
    this.calls.push("pause");
  };
  removeAttribute = () => void this.calls.push("let go");
  load() {}
}

let pages = 0;
async function page(userAgent: string) {
  const element = new Element();
  let title: string | null = "Concert";
  const mediaSession = {
    get metadata() {
      return title;
    },
    set metadata(to) {
      title = to;
      element.calls.push(`shows ${to}`);
    },
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { userAgent, mediaSession },
  });
  const document = Object.assign(new EventTarget(), {
    visibilityState: "visible",
  });
  const turn = (visibilityState: string) => {
    Object.assign(document, { visibilityState });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const comeBack = () => {
    turn("hidden");
    element.paused = true;
    element.calls = [];
    turn("visible");
    return element.calls;
  };
  Object.assign(globalThis, {
    document,
    Audio: function Audio() {
      return element;
    },
  });
  const path = `../src/client/session/now-playing.ts?page=${pages++}`;
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- Each page loads it anew, and an address like this has no type.
  const player: typeof import("../src/client/session/now-playing") =
    await import(path);
  const { setTimeout, clearTimeout } = globalThis;
  const timers = new Map<number, { at: number; run: () => void }>();
  let now = 0,
    id = 0;
  const during = (work: () => void, passMs = 0) => {
    Object.assign(globalThis, {
      setTimeout: (
        run: (...args: unknown[]) => void,
        ms: number,
        ...args: unknown[]
      ) => {
        timers.set(++id, { at: now + ms, run: () => run(...args) });
        return id;
      },
      clearTimeout: (timer: number) => timers.delete(timer),
    });
    try {
      work();
      now += passMs;
      for (const [timer, { at, run }] of timers)
        if (at <= now) {
          timers.delete(timer);
          run();
        }
    } finally {
      Object.assign(globalThis, { setTimeout, clearTimeout });
    }
  };
  return { element, ...player, during, turn, comeBack };
}

test("on a phone the page has sound for Chrome only while Live is heard there and isn't quiet", async () => {
  const { element, holdNowPlaying, hearLive } = await page(phone);
  hearLive(true);
  expect(element.calls).toEqual(["play"]);
  expect(element.volume).toBeLessThan(0.01);
  holdNowPlaying(null, false);
  expect(element.volume).toBe(1);
  holdNowPlaying(null, true);
  expect(element.volume).toBeGreaterThan(0);
  expect(element.volume).toBeLessThan(0.01);
  holdNowPlaying(null, false);
  expect(element.volume).toBe(1);
  holdNowPlaying("playing", false);
  hearLive(false);
  expect(element.volume).toBeLessThan(0.01);
  expect(element.calls).toEqual(["play"]);
});

test("a phone that loses its connection stays awake for ten minutes, and goes on without taking the sound anew", async () => {
  const { element, holdNowPlaying, hearLive, loseLive, during } =
    await page(phone);
  holdNowPlaying(null, false);
  during(() => hearLive(true));
  during(loseLive, 9 * minute);
  during(loseLive);
  expect(element.calls).toEqual(["play"]);
  expect(element.volume).toBe(1);
  during(() => hearLive(true), 30 * minute);
  expect(element.calls).toEqual(["play"]);
  during(loseLive, 9 * minute);
  during(loseLive, minute);
  expect(element.calls).toEqual(["play", "pause", "let go"]);
  expect(element.volume).toBeLessThan(0.01);
});

test("on a phone that hears Live and then something else, the element plays on while that loads", async () => {
  const { element, holdNowPlaying, hearLive } = await page(phone);
  holdNowPlaying("playing", false);
  hearLive(true);
  hearLive(false);
  holdNowPlaying(undefined, false);
  expect(element.volume).toBeLessThan(0.01);
  expect(element.calls).toEqual(["play", "play"]);
  holdNowPlaying("playing", false);
  expect(element.calls).toEqual(["play", "play"]);
});

test("the element that the browser refused before a tap plays after it, and none that isn't wanted", async () => {
  const { element, hearLive, playAgain } = await page(phone);
  playAgain();
  expect(element.calls).toEqual([]);
  hearLive(true);
  playAgain();
  expect(element.calls).toEqual(["play", "play"]);
});

test("a phone that is looked at again starts the element that another tab paused, and Chrome tells Android", async () => {
  const { element, holdNowPlaying, hearLive, during, turn, comeBack } =
    await page(phone);
  hearLive(true);
  holdNowPlaying("playing", false);
  during(comeBack, 900);
  expect(element.calls).toEqual(["play"]);
  during(() => {}, 100);
  expect(element.calls).toEqual(["play", "shows null", "shows Concert"]);
  during(comeBack);
  element.paused = true;
  during(() => {}, 1000);
  expect(element.calls).toEqual(["play"]);
  element.paused = false;
  element.calls = [];
  turn("hidden");
  turn("visible");
  expect(element.calls).toEqual([]);
  element.paused = true;
  turn("hidden");
  expect(element.calls).toEqual([]);
  Object.assign(navigator, { mediaSession: undefined });
  during(comeBack, 1000);
  expect(element.calls).toEqual(["play"]);
});

test("a phone that is looked at again leaves the sound to others while Live is quiet or not heard there", async () => {
  const { holdNowPlaying, hearLive, comeBack } = await page(phone);
  hearLive(true);
  holdNowPlaying("playing", true);
  expect(comeBack()).toEqual([]);
  holdNowPlaying("playing", false);
  hearLive(false);
  expect(comeBack()).toEqual([]);
});

test("a computer's element stays at 0, or the computer couldn't sleep", async () => {
  const { element, holdNowPlaying, loseLive, during } = await page(computer);
  holdNowPlaying("playing", false);
  expect(element.volume).toBe(0);
  holdNowPlaying(null, false);
  during(loseLive);
  expect(element.calls).toEqual(["play", "pause", "let go"]);
  expect(element.volume).toBe(0);
});

test("a page that doesn't know its volume any more keeps to what it knew", async () => {
  const { element, holdNowPlaying, hearLive } = await page(phone);
  hearLive(true);
  holdNowPlaying("playing", undefined);
  expect(element.volume).toBeLessThan(0.01);
  holdNowPlaying("playing", false);
  holdNowPlaying("playing", undefined);
  expect(element.volume).toBe(1);
});
