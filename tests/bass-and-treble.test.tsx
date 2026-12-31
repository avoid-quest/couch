import { expect, mock, test } from "bun:test";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import type { Action, DeviceSummary } from "../src/shared/protocol";
import type { ClientSessionState } from "../src/client/session/session";
import type { Row } from "../src/client/session/where-it-plays";

// The rows' own handlers, without a page: as much of React's state as they use.
let cells: unknown[] = [],
  at = 0;
const react = await import("react");
mock.module("react", () => ({
  ...react,
  useState: (first: unknown) => {
    const cell = at++;
    if (!(cell in cells)) cells[cell] = first;
    const set = (next: unknown) =>
      (cells[cell] = typeof next === "function" ? next(cells[cell]) : next);
    return [cells[cell], set];
  },
  useRef: (first: unknown) => {
    const cell = at++;
    return (cells[cell] ??= { current: first });
  },
  useEffect: () => {},
}));
const { DevicePage } = await import("../src/client/sections/mixer/SoundPage");

type Props = {
  children?: ReactNode;
  value?: number[];
  disabled?: boolean;
  onValueChange?: (value: number[]) => void;
  onValueCommit?: (value: number[]) => void;
  onPointerDownCapture?: () => void;
  onPointerUp?: () => void;
  onPointerCancel?: (event: unknown) => void;
  onKeyDownCapture?: (event: unknown) => void;
  "aria-label"?: string;
};
const elements = (node: ReactNode): ReactElement<Props>[] =>
  Array.isArray(node)
    ? node.flatMap(elements)
    : isValidElement<Props>(node)
      ? [node, ...elements(node.props.children)]
      : [];

/** A device's page: its Bass and Treble, as they are drawn each time. */
function page(extra: Partial<DeviceSummary>, { mode = "direct", mine = false } = {}) {
  cells = [];
  const device = { id: "tv", name: "TV", online: true, volume: 50, muted: false, ...extra };
  const sent: Action[] = [];
  let answer: (ok: boolean) => void = () => {};
  let last: Record<"bass" | "treble", ReactElement<Props>> | undefined;
  const draw = () => {
    const outputs = [{ deviceId: "tv", picture: true, sound: true }];
    const rows = elements(
      DevicePage({
        row: { device, mine } as Row,
        state: {
          player: {},
          playbacks: [{ id: "film", mode, outputs }],
        } as unknown as ClientSessionState,
        connected: true,
        run: (action) => {
          sent.push(action);
          return new Promise((resolve) => (answer = resolve));
        },
      }),
    ).find(
      (element) => typeof element.type === "function" && element.type.name === "BassAndTreble",
    );
    if (!rows) return null;
    at = 0;
    const drawn = elements((rows.type as (props: Props) => ReactNode)(rows.props));
    const slider = (label: string) =>
      drawn.find((element) => element.props["aria-label"] === label)!;
    last = { bass: slider("Bass"), treble: slider("Treble") };
    return { bass: last.bass.props, treble: last.treble.props };
  };
  const keys = () => (draw(), { bass: last!.bass.key, treble: last!.treble.key });
  return { device, sent, draw, keys, answer: (ok = true) => answer(ok) };
}
const shared = { audio: true, video: true };

test("Bass and Treble are sent as they are let go, both each time, also when one follows the other at once", async () => {
  const { device, sent, draw, answer } = page({ sharing: shared, tone: { bass: 0, treble: -2 } });
  draw()!.bass.onValueChange!([3]);
  expect(draw()!.bass.value).toEqual([3]);
  expect(sent).toEqual([]);
  draw()!.bass.onValueCommit!([3]);
  // Core hasn't told of the first yet.
  draw()!.treble.onValueChange!([1]);
  draw()!.treble.onValueCommit!([1]);
  expect(sent).toEqual([
    { type: "tone", deviceId: "tv", bass: 3, treble: -2 },
    { type: "tone", deviceId: "tv", bass: 3, treble: 1 },
  ]);
  // Then it's what Core says that is shown, whoever turns it.
  device.tone = { bass: 5, treble: 5 };
  answer();
  await Promise.resolve();
  await Promise.resolve();
  expect(draw()!.treble.value).toEqual([5]);
});

test("one that is refused goes back to what the device has", async () => {
  const { draw, answer } = page({ sharing: shared });
  draw()!.bass.onValueCommit!([6]);
  expect(draw()!.bass.value).toEqual([6]);
  answer(false);
  await Promise.resolve();
  await Promise.resolve();
  expect(draw()!.bass.value).toEqual([0]);
});

test("they stand on the page of a device one may turn, and are kept off where they do nothing", () => {
  expect(page({ sharing: { audio: false, video: true } }).draw()).toBeNull();
  expect(page({}, { mine: true }).draw()?.bass.disabled).toBe(false);
  expect(
    page({ sharing: shared, tone: { bass: 4, treble: 0 } }, { mode: "live" }).draw()?.bass,
  ).toMatchObject({ disabled: true, value: [4] });
});

const event = (key?: string) => ({ key, preventDefault: mock(), stopPropagation: mock() });
test.each([
  ["a finger that scrolls instead", (slider: Props) => slider.onPointerCancel!(event())],
  ["Escape", (slider: Props) => slider.onKeyDownCapture!(event("Escape"))],
])(
  "%s in the middle of a move drops it: nothing is sent, and what the device has is shown",
  async (_, end) => {
    const { sent, draw, keys, answer } = page({ sharing: shared, tone: { bass: 2, treble: 0 } });
    draw()!.bass.onPointerDownCapture!();
    draw()!.bass.onValueChange!([-4]);
    expect(draw()!.bass.value).toEqual([-4]);
    const before = keys().bass;
    end(draw()!.bass);
    expect(draw()!.bass.value).toEqual([2]);
    // Anew, or it would go on with that finger.
    expect(keys().bass).not.toBe(before);
    expect(sent).toEqual([]);

    // What was sent a moment before, and isn't answered yet, stays.
    draw()!.treble.onValueCommit!([3]);
    draw()!.bass.onPointerDownCapture!();
    draw()!.bass.onValueChange!([-4]);
    end(draw()!.bass);
    expect([draw()!.bass.value, draw()!.treble.value]).toEqual([[2], [3]]);
    answer();
    await Promise.resolve();
    await Promise.resolve();
    expect(draw()!.treble.value).toEqual([0]);
    expect(sent).toHaveLength(1);
  },
);

test("Escape without a move is left to the mixer, which goes back a page", () => {
  const { draw } = page({ sharing: shared });
  draw()!.bass.onPointerDownCapture!();
  draw()!.bass.onPointerUp!();
  const escape = event("Escape");
  draw()!.bass.onKeyDownCapture!(escape);
  expect(escape.stopPropagation).not.toHaveBeenCalled();
});
