import { afterAll, beforeEach, expect, mock, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

class Place {
  constructor(readonly inside?: string) {}
  closest = (selector: string) => (selector === this.inside ? this : null);
  focus = () => void (page.activeElement = this);
}
const picture = new Place(),
  body = new Place(),
  tryAgain = new Place("[data-player-status]"),
  pause = new Place("[data-player-band]");
const page = {
  body,
  activeElement: body,
  querySelector: () => null,
};
let wayOn: Place | null = null;
const root = {
  current: {
    contains: () => true,
    querySelector: (selector: string) =>
      selector.includes("player-status") ? wayOn : pause,
  },
};
let onKey = (_event: object) => {};
const real = {
  document: globalThis.document,
  Element: globalThis.Element,
  HTMLElement: globalThis.HTMLElement,
  requestAnimationFrame: globalThis.requestAnimationFrame,
  window: globalThis.window,
};
Object.assign(globalThis, {
  document: page,
  Element: Place,
  HTMLElement: Place,
  requestAnimationFrame: (callback: () => void) => callback(),
  window: {
    addEventListener: (_type: string, listener: typeof onKey) =>
      (onKey = listener),
    removeEventListener() {},
  },
});
afterAll(() => void Object.assign(globalThis, real));

const react = await import("react");
void mock.module("react", () => ({
  ...react,
  useEffect: (effect: () => void) => effect(),
}));
const video = await import("@avoid.quest/ui/video");
const passedOn: string[] = [];
void mock.module("@avoid.quest/ui/video", () => ({
  ...video,
  usePictureKey: () => (key: string) => !!passedOn.push(key),
}));
const identity = await import("../src/client/session/device-id");
void mock.module("../src/client/session/device-id", () => ({
  ...identity,
  deviceId: () => "tv",
}));
let playing: Record<string, unknown> = {};
void mock.module("../src/client/sections/now/usePlaying", () => ({
  usePlaying: () => playing,
}));
void mock.module("../src/client/sections/shell/shell-context", () => ({
  useShell: () => ({ leavePlayer() {} }),
}));
const { usePlayerKeys } =
  await import("../src/client/sections/now/usePlayerKeys");

const plays = ({ status = "playing", volume = 50, muted = false } = {}) => ({
  available: true,
  active: true,
  connected: true,
  osd: true,
  tvPresentation: true,
  player: {
    playbackId: "film",
    status,
    seekable: status === "playing",
    volume,
  },
  run: async () => true,
  state: {
    controlling: "tv",
    controls: { programme: true, queue: true, seek: true },
    currentEntryId: "film",
    devices: [
      {
        id: "tv",
        name: "TV",
        online: true,
        sharing: { audio: true },
        volume,
        muted,
      },
    ],
    outputs: [{ deviceId: "tv", picture: true, sound: true }],
    player: {
      playbackId: "film",
      status,
      seekable: status === "playing",
      volume,
    },
    queue: [
      { id: "film", title: "Film", source: "web:https://example.com/film" },
      { id: "song", title: "Song", source: "web:https://example.com/song" },
    ],
  },
});
const opened = mock(() => {});
beforeEach(() => {
  passedOn.length = 0;
  opened.mockClear();
  wayOn = null;
  page.activeElement = picture;
});
const nothing = () => {};
const surface = () => picture as unknown as HTMLElement;

function press(key: string) {
  function Keys() {
    usePlayerKeys({
      root: root as unknown as { current: HTMLElement },
      surface,
      firstTransport: () => null,
      shown: true,
      peek: false,
      hide: nothing,
      wake: nothing,
      autoHide: false,
      panel: false,
      closePanel: nothing,
      queueOpen: false,
      openQueue: opened,
      closeQueue: nothing,
      info: false,
      infoOverPicture: false,
      closeInfo: nothing,
      fullscreen: {
        supported: false,
        fullscreen: false,
        toggle: async () => {},
        exit: async () => {},
      },
    });
    return null;
  }
  renderToStaticMarkup(createElement(Keys));
  onKey({
    key,
    target: page.activeElement,
    preventDefault() {},
    stopImmediatePropagation() {},
  });
  return page.activeElement;
}

test("where a film can't play, a TV's keys on the picture go to what can be pressed instead", () => {
  playing = plays({ status: "error" });
  wayOn = tryAgain;
  for (const key of ["Enter", "ArrowLeft", "ArrowRight"]) {
    page.activeElement = picture;
    expect(press(key)).toBe(tryAgain);
  }
});

test("from there Down opens Up next, Up goes to the controls, and the rest is the button's own", () => {
  playing = plays({ status: "error" });
  wayOn = tryAgain;
  page.activeElement = tryAgain;
  for (const key of ["Enter", "ArrowLeft", "ArrowRight"])
    expect(press(key)).toBe(tryAgain);
  expect(opened).not.toHaveBeenCalled();
  press("ArrowDown");
  expect(opened).toHaveBeenCalledTimes(1);
  expect(press("ArrowUp")).toBe(pause);
});

test("beside artwork OK waits for Pause while a song loads, and an arrow goes to the controls", () => {
  playing = { ...plays({ status: "loading" }), osd: false };
  expect(press("Enter")).toBe(picture);
  expect(press("ArrowUp")).toBe(pause);
});

test("a TV's key that comes without the focus on the picture is passed on to it", () => {
  playing = plays();
  page.activeElement = body;
  expect(press("ArrowRight")).toBe(picture);
  press("ArrowRight");
  expect(passedOn).toEqual(["ArrowRight"]);
});
