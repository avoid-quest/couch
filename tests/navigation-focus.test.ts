import { afterEach, expect, test } from "bun:test";
import { keepFocus, returnFocus } from "../src/client/navigation";

// As much of a page as the focus needs: a control that can be disabled, and what is told of it.
const { document, getComputedStyle, HTMLElement, location, MutationObserver, window } = globalThis;
const real = { document, getComputedStyle, HTMLElement, location, MutationObserver, window };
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
  Object.assign(globalThis, { document, HTMLElement: Control, MutationObserver: Observer });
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

/** A shelf of tiles beside each other, on a page whose focus is on one of them. */
function shelf(names: string[]) {
  let changed = () => {};
  const listeners = new Map<string, () => void>();
  const tiles: Tile[] = [];
  class Tile {
    tabIndex = 0;
    constructor(readonly name: string) {}
    get isConnected() {
      return tiles.includes(this);
    }
    closest = () => null;
    matches = () => false;
    getClientRects = () => [{}];
    getBoundingClientRect = () => ({ left: tiles.indexOf(this) * 300, top: 500 });
    focus = () => (document.activeElement = this);
    scrollIntoView = () => {};
  }
  const body = Object.assign(new Tile("body"), { querySelectorAll: () => tiles });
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
    window: {
      addEventListener: (event: string, listener: () => void) => listeners.set(event, listener),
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
    tiles.find((tile) => tile.name === name)!.focus();
    listeners.get("click")!();
  };
  const leave = (name: string) => {
    tiles.splice(
      tiles.findIndex((tile) => tile.name === name),
      1,
    );
    document.activeElement = body;
    changed();
  };
  return { focused: () => document.activeElement.name, leave, press };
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
