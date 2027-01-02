import { afterEach, expect, test } from "bun:test";

import { keepFocus, returnFocus } from "../src/client/navigation";
import { useTvKeys } from "../src/client/sections/shell/tv-keys";
import { renderHook } from "./hook.fixture";
import { present, nothing, standIn } from "./values.fixture";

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
  let changed = nothing;
  class Control extends EventTarget {
    disabled = false;
    matches = () => this.disabled;
    focus = () => (ownPage.activeElement = this);
    scrollIntoView = () => {};
  }
  const body = new Control();
  const ownPage = {
    body,
    activeElement: body,
    documentElement: { hasAttribute: () => byKeys },
  };
  class Observer {
    constructor(changes: () => void) {
      changed = changes;
    }
    observe() {}
    disconnect() {
      changed = nothing;
    }
  }
  Object.assign(globalThis, {
    document: ownPage,
    HTMLElement: Control,
    MutationObserver: Observer,
  });
  const control = new Control();
  const leave = (relatedTarget: Control | null = null) =>
    returnFocus(standIn<FocusEvent>({ target: control, relatedTarget }));
  const set = (disabled: boolean) => {
    control.disabled = disabled;
    changed();
  };
  return { control, document: ownPage, leave, other: new Control(), set };
}

test("a switch that is busy while it saves has the focus again afterwards", () => {
  const { control, document: ownPage, leave, set } = page();
  set(true);
  leave();
  expect(ownPage.activeElement).toBe(ownPage.body);
  set(false);
  expect(ownPage.activeElement).toBe(control);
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
  let changed = nothing;
  let frame = nothing;
  const shownPage = {
    isConnected: true,
    querySelector: (): Tile | null => null,
  };
  const listeners = new Map<string, () => void>();
  const tiles: Tile[] = [];
  class Tile {
    tabIndex = 0;
    constructor(readonly name: string) {}
    get isConnected() {
      return tiles.includes(this);
    }
    closest = (selector: string) =>
      selector === "[data-page]" ? shownPage : null;
    matches = () => false;
    getClientRects = () => [{}];
    getBoundingClientRect = () => ({
      left: tiles.indexOf(this) * 300,
      top: 500,
    });
    focus = () => (ownPage.activeElement = this);
    scrollIntoView = () => {};
  }
  const body = Object.assign(new Tile("body"), {
    querySelectorAll: () => tiles,
  });
  const active: Tile = body;
  const ownPage = {
    body,
    activeElement: active,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  Object.assign(globalThis, {
    document: ownPage,
    HTMLElement: Tile,
    getComputedStyle: () => ({ visibility: "visible" }),
    location: { pathname: "/" },
    requestAnimationFrame: (draw: () => void) => (frame = draw),
    window: {
      addEventListener: (event: string, listener: () => void) =>
        listeners.set(event, listener),
      removeEventListener: (event: string) => listeners.delete(event),
    },
    MutationObserver: class {
      constructor(changes: () => void) {
        changed = changes;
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
    ownPage.activeElement = body;
    changed();
    own();
    frame();
  };
  const take = (name: string) =>
    void present(tiles.find((tile) => tile.name === name)).focus();
  const tile = (name: string) => new Tile(name);
  return {
    focused: () => ownPage.activeElement.name,
    leave,
    page: shownPage,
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
  const {
    focused,
    leave,
    page: shownPage,
    press,
    tile,
  } = shelf(["Back", "Play Sprite", "Stop"]);
  shownPage.querySelector = () => tile("picture");
  const stop = keepFocus();
  press("Play Sprite");
  leave("Play Sprite");
  expect(focused()).toBe("picture");
  stop();
});

test("a page that opens has the focus to itself, also when its address came before it", () => {
  const {
    focused,
    leave,
    page: shownPage,
    press,
  } = shelf(["Home", "Resume song", "Resume podcast"]);
  const stop = keepFocus();
  globalThis.location.pathname = "/item";
  press("Resume podcast");
  shownPage.isConnected = false;
  leave("Resume podcast");
  expect(focused()).toBe("body");
  stop();
});

test("Home on a TV's remote leaves the page somebody is on, not the one they came from", () => {
  const left: string[] = [];
  const on = (shownPage: string) => ({
    onHome: () => void left.push(shownPage),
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
