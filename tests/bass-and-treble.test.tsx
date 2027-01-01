import { expect, mock, test } from "bun:test";

import { isValidElement, type ReactElement, type ReactNode } from "react";

import type { ClientSessionState } from "../src/client/session/session";
import type { Row } from "../src/client/session/where-it-plays";
import type { Action, DeviceSummary } from "../src/shared/protocol";
import { present } from "./values.fixture";

let cells: unknown[] = [],
  at = 0;
const react = await import("react");
void mock.module("react", () => ({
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
  onValueCancel?: (value: number[]) => void;
  "aria-label"?: string;
};
const elements = (node: ReactNode): ReactElement<Props>[] =>
  Array.isArray(node)
    ? node.flatMap(elements)
    : isValidElement<Props>(node)
      ? [node, ...elements(node.props.children)]
      : [];

function page(
  extra: Partial<DeviceSummary>,
  { mode = "direct", mine = false } = {}
) {
  cells = [];
  const device = {
    id: "tv",
    name: "TV",
    online: true,
    volume: 50,
    muted: false,
    ...extra,
  };
  const sent: Action[] = [];
  let answer: (ok: boolean) => void = () => {};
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
          const { promise, resolve } = Promise.withResolvers<boolean>();
          answer = resolve;
          return promise;
        },
      })
    ).find(
      (element) =>
        typeof element.type === "function" &&
        element.type.name === "BassAndTreble"
    );
    if (!rows) return null;
    at = 0;
    const drawn = elements(
      (rows.type as (props: Props) => ReactNode)(rows.props)
    );
    const slider = (label: string) =>
      present(drawn.find((element) => element.props["aria-label"] === label))
        .props;
    return { bass: slider("Bass"), treble: slider("Treble") };
  };
  return { device, sent, draw, answer: (ok = true) => answer(ok) };
}
const shared = { audio: true, video: true };

test("Bass and Treble are sent as they are let go, both each time, also when one follows the other at once", async () => {
  const { device, sent, draw, answer } = page({
    sharing: shared,
    tone: { bass: 0, treble: -2 },
  });
  present(present(draw()).bass.onValueChange)([3]);
  expect(present(draw()).bass.value).toEqual([3]);
  expect(sent).toEqual([]);
  present(present(draw()).bass.onValueCommit)([3]);
  present(present(draw()).treble.onValueChange)([1]);
  present(present(draw()).treble.onValueCommit)([1]);
  expect(sent).toEqual([
    { type: "tone", deviceId: "tv", bass: 3, treble: -2 },
    { type: "tone", deviceId: "tv", bass: 3, treble: 1 },
  ]);
  device.tone = { bass: 5, treble: 5 };
  answer();
  await Promise.resolve();
  await Promise.resolve();
  expect(present(draw()).treble.value).toEqual([5]);
});

test("one that is refused goes back to what the device has", async () => {
  const { draw, answer } = page({ sharing: shared });
  present(present(draw()).bass.onValueCommit)([6]);
  expect(present(draw()).bass.value).toEqual([6]);
  answer(false);
  await Promise.resolve();
  await Promise.resolve();
  expect(present(draw()).bass.value).toEqual([0]);
});

test("they stand on the page of a device one may turn, and are kept off where they do nothing", () => {
  expect(page({ sharing: { audio: false, video: true } }).draw()).toBeNull();
  expect(page({}, { mine: true }).draw()?.bass.disabled).toBe(false);
  expect(
    page(
      { sharing: shared, tone: { bass: 4, treble: 0 } },
      { mode: "live" }
    ).draw()?.bass
  ).toMatchObject({ disabled: true, value: [4] });
});

test("a move that is taken back is dropped: nothing is sent, and what the device has is shown", async () => {
  const { sent, draw, answer } = page({
    sharing: shared,
    tone: { bass: 2, treble: 0 },
  });
  present(present(draw()).bass.onValueChange)([-4]);
  expect(present(draw()).bass.value).toEqual([-4]);
  present(present(draw()).bass.onValueCancel)([2]);
  expect(present(draw()).bass.value).toEqual([2]);
  expect(sent).toEqual([]);

  present(present(draw()).treble.onValueCommit)([3]);
  present(present(draw()).bass.onValueChange)([-4]);
  present(present(draw()).bass.onValueCancel)([2]);
  expect([present(draw()).bass.value, present(draw()).treble.value]).toEqual([
    [2],
    [3],
  ]);
  answer();
  await Promise.resolve();
  await Promise.resolve();
  expect(present(draw()).treble.value).toEqual([0]);
  expect(sent).toHaveLength(1);
});
