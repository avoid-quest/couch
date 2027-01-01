import { afterEach, expect, test } from "bun:test";

import { keepFocus, returnFocus } from "../src/client/navigation";
import { useTvKeys } from "../src/client/sections/shell/tv-keys";
import { renderHook } from "./hook.fixture";
import { present } from "./values.fixture";

const {
  document,
  getComputedStyle,
  HTMLElement,
  location,
  MutationObserver,
  requestAnimationFrame,
  window,
} = globalThis;
const real = {
  document,
  getComputedStyle,
  HTMLElement,
  location,
  MutationObserver,
  requestAnimationFrame,
  window,
};
afterEach(() => void Object.assign(globalThis, real));

function page({ byKeys = true } = {}) {
  let changed = () => {};
  class Control {
    disabled = false;
    matches = () => this.disabled;
    focus = () => (document.activeElement = this);
    scrollIntoView = () => {};
  }
  const body = new Control();
  const document = {
    body,
    activeElement: body as Control,
    documentElement: { hasAttribute: () => byKeys },
  };
  class Observer {
    constructor(callback: () => void) {
      changed = callback;
    }
    observe() {}
    disconnect() {
      changed = () => {};
    }
  }
  Object.assign(globalThis, {
    document,
    HTMLElement: Control,
    MutationObserver: Observer,
  });
  const control = new Control();
  const leave = (relatedTarget: Control | null = null) =>
    returnFocus({ target: control, relatedTarget } as unknown as FocusEvent);
  const set = (disabled: boolean) => {
    control.disabled = disabled;
    changed();
  };
  return { control, document, leave, other: new Control(), set };
}

test("a switch that is busy while it saves has the focus again afterwards", () => {
  const { control, document, leave, set } = page();
  set(true);
  leave();
  expect(document.activeElement).toBe(document.body);
  set(false);
  expect(document.activeElement).toBe(control);
});

test("the focus stays where somebody took it meanwhile, and a pointer's is left alone", () => {
  const moved = page();
  moved.set(true);
  moved.leave();
  moved.document.activeElement = moved.other;
  moved.set(false);
  expect(moved.document.activeElement).toBe(moved.other);

  const pointer = page({ byKeys: false });
  pointer.set(true);
  pointer.leave();
  pointer.set(false);
  expect(pointer.document.activeElement).toBe(pointer.document.body);

  const passing = page();
  passing.leave(passing.other);
  passing.set(false);
  expect(passing.document.activeElement).toBe(passing.document.body);
});

function shelf(names: string[]) {
  let changed = () => {};
  let frame = () => {};
  const page = { isConnected: true, querySelector: (): Tile | null => null };
  const listeners = new Map<string, () => void>();
  const tiles: Tile[] = [];
  class Tile {
    tabIndex = 0;
    constructor(readonly name: string) {}
    get isConnected() {
      return tiles.includes(this);
    }
    closest = (selector: string) => (selector === "[data-page]" ? page : null);
    matches = () => false;
    getClientRects = () => [{}];
    getBoundingClientRect = () => ({
      left: tiles.indexOf(this) * 300,
      top: 500,
    });
    focus = () => (document.activeElement = this);
    scrollIntoView = () => {};
  }
  const body = Object.assign(new Tile("body"), {
    querySelectorAll: () => tiles,
  });
  const document = {
    body,
    activeElement: body as Tile,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  Object.assign(globalThis, {
    document,
    HTMLElement: Tile,
    getComputedStyle: () => ({ visibility: "visible" }),
    location: { pathname: "/" },
    requestAnimationFrame: (callback: () => void) => (frame = callback),
    window: {
      addEventListener: (event: string, listener: () => void) =>
        listeners.set(event, listener),
      removeEventListener: (event: string) => listeners.delete(event),
    },
    MutationObserver: class {
      constructor(callback: () => void) {
        changed = callback;
      }
      observe() {}
      disconnect() {}
    },
  });
  tiles.push(...names.map((name) => new Tile(name)));
  const press = (name: string) => {
    present(tiles.find((tile) => tile.name === name)).focus();
    present(listeners.get("click"))();
  };
  const leave = (name: string, own: () => unknown = () => {}) => {
    frame = () => {};
    tiles.splice(
      tiles.findIndex((tile) => tile.name === name),
      1
    );
    document.activeElement = body;
    changed();
    own();
    frame();
  };
  const take = (name: string) =>
    void present(tiles.find((tile) => tile.name === name)).focus();
  const tile = (name: string) => new Tile(name);
  return {
    focused: () => document.activeElement.name,
    leave,
    page,
    press,
    take,
    tile,
  };
}

test("a station that starts and leaves its shelf hands the focus to the one in its place", () => {
  const { focused, leave, press } = shelf(["Sygma", "Lyl", "Cashmere", "NTS"]);
  const stop = keepFocus();
  press("Cashmere");
  leave("Cashmere");
  expect(focused()).toBe("NTS");
  press("NTS");
  globalThis.location.pathname = "/now";
  leave("NTS");
  expect(focused()).toBe("body");
  stop();
});

test("a page's own rule for the focus goes before the neighbour", () => {
  const { focused, leave, press, take } = shelf([
    "Resume",
    "Lyl",
    "Stop",
    "NTS",
  ]);
  const stop = keepFocus();
  press("Stop");
  leave("Stop", () => focused() === "body" && take("Resume"));
  expect(focused()).toBe("Resume");
  stop();
});

test("what can't play leaves the player with the focus: its picture takes it, not Stop beside it", () => {
  const { focused, leave, page, press, tile } = shelf([
    "Back",
    "Play Sprite",
    "Stop",
  ]);
  page.querySelector = () => tile("picture");
  const stop = keepFocus();
  press("Play Sprite");
  leave("Play Sprite");
  expect(focused()).toBe("picture");
  stop();
});

test("a page that opens has the focus to itself, also when its address came before it", () => {
  const { focused, leave, page, press } = shelf([
    "Home",
    "Resume song",
    "Resume podcast",
  ]);
  const stop = keepFocus();
  globalThis.location.pathname = "/item";
  press("Resume podcast");
  page.isConnected = false;
  leave("Resume podcast");
  expect(focused()).toBe("body");
  stop();
});

test("Home on a TV's remote leaves the page somebody is on, not the one they came from", () => {
  const left: string[] = [];
  const on = (page: string) => ({
    onHome: () => void left.push(page),
    onInfo: () => undefined,
  });
  const shell = renderHook(
    (keys: ReturnType<typeof on>) => useTvKeys(true, keys),
    on("/")
  );
  shell.render(on("/item"));
  dispatchEvent(new Event("couch-home"));
  shell.end();
  dispatchEvent(new Event("couch-home"));
  expect(left).toEqual(["/item"]);
});
