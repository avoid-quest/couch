import { afterEach, expect, test } from "bun:test";
import { returnFocus } from "../src/client/navigation";

// As much of a page as the focus needs: a control that can be disabled, and what is told of it.
const real = { document: globalThis.document, MutationObserver: globalThis.MutationObserver };
const realElement = globalThis.HTMLElement;
afterEach(() => void Object.assign(globalThis, real, { HTMLElement: realElement }));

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
