import { beforeEach, expect, mock, test } from "bun:test";

import { isValidElement, type ReactNode } from "react";

import { deviceId, loadDeviceId } from "../src/client/session/device-id";
import type { ClientSessionState } from "../src/client/session/session";
import type {
  Action,
  DeviceSummary,
  PlaybackSummary,
} from "../src/shared/protocol";
import { present } from "./values.fixture";

let hooks: { current: unknown }[] = [],
  at = 0;
const hook = (first: () => unknown) => (hooks[at++] ??= { current: first() });
const react = await import("react");
void mock.module("react", () => ({
  ...react,
  useRef: (first: unknown) => hook(() => ({ current: first })).current,
  useState: (first: unknown) => {
    const cell = hook(() => (typeof first === "function" ? first() : first));
    return [cell.current, (next: unknown) => (cell.current = next)];
  },
  useEffect() {},
  useEffectEvent: (callback: unknown) => callback,
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
}));
const router = await import("@tanstack/react-router");
void mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => () => {},
}));
await loadDeviceId();
const here = deviceId();
let state: Partial<ClientSessionState> = {},
  sent: Action[] = [];
const send = (action: Action): Promise<void> =>
  Promise.resolve(void sent.push(action));
let command = send;
void mock.module("../src/client/session/session-context", () => ({
  useSessionGate: () => ({
    state,
    connected: true,
    localHost: false,
    startLive: () => Promise.resolve({ id: "share", audio: true, video: true }),
    endLive: () => Promise.resolve(),
    liveAudioInputs: () => Promise.resolve([]),
    liveSharing: { current: () => null },
    run: (action: Action) => Promise.resolve(!!sent.push(action)),
    command: (action: Action) => command(action),
  }),
}));
const { ShareForm } = await import("../src/client/sections/share/ShareForm");
const { LiveDetails } =
  await import("../src/client/sections/share/LiveMetadata");
const { shareKinds } = await import("../src/client/sections/share/share");

type Props = Record<string, unknown> & { children?: ReactNode };
const elements = (node: ReactNode): Props[] => {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node.props, ...elements(node.props.children)];
};
const render = () => {
  at = 0;
  const all = elements(
    ShareForm({
      kind: present(shareKinds[0]),
      canShareSound: true,
      title: "Screen",
      onBack() {},
      onDone() {},
    })
  );
  const places = present(
    all.find((props) => props["aria-labelledby"] === "share-play-on")
  );
  return {
    chosen: places.value,
    choose: places.onValueChange as (ids: string[]) => void,
    canStart: !present(all.find((props) => props.type === "submit")).disabled,
    start: present(all.find((props) => props.onSubmit)).onSubmit as (
      event: object
    ) => void,
  };
};
const device = (
  id: string,
  extra: Partial<DeviceSummary> = {}
): DeviceSummary => ({
  id,
  name: id,
  online: true,
  volume: 40,
  muted: false,
  sharing: { audio: true, video: true },
  ...extra,
});
const tv = device("tv", { tv: true });
const film: PlaybackSummary = {
  id: "film",
  title: "Heat",
  running: true,
  status: "playing",
  mode: "direct",
  plays: "media",
  outputs: [{ deviceId: "tv", picture: true, sound: true }],
};
beforeEach(() => {
  [hooks, sent, command] = [[], [], send];
  state = { devices: [device(here), tv, device("phone")], playbacks: [] };
});

test("a TV that starts to play while the form is open is no longer where the share goes", () => {
  expect(render()).toMatchObject({ chosen: ["tv"], canStart: true });
  state = { ...state, playbacks: [film] };
  expect(render()).toMatchObject({ chosen: [], canStart: false });
});

test("what somebody chose stays, also busy, and also nothing", () => {
  render().choose(["tv"]);
  state = { ...state, playbacks: [film] };
  expect(render()).toMatchObject({ chosen: ["tv"], canStart: true });
  render().choose([]);
  expect(render()).toMatchObject({ chosen: [], canStart: true });
});

test("a muted device is heard once the share plays there", async () => {
  state = {
    ...state,
    devices: [device(here), { ...tv, muted: true }, device("phone")],
  };
  render().choose(["tv", "phone"]);
  render().start({ preventDefault() {} });
  await Bun.sleep(1);
  expect(sent).toEqual([
    { type: "playLive", sourceId: "share", deviceId: "tv" },
    { type: "mute", deviceId: "tv", muted: false },
    { type: "playLive", sourceId: "share", deviceId: "phone" },
  ]);
});

test("the pencil rests while a new title is on its way, so closing it can't take that back", async () => {
  const source = {
    id: "gig",
    deviceId: here,
    name: "",
    kind: "microphone",
  } as const;
  const details = () => {
    at = 0;
    const all = elements(
      LiveDetails({
        source: { ...source, audio: true, video: false },
        title: "Old",
      })
    );
    return {
      pencil: present(
        all.find((props) => props["aria-label"] === "Change the title")
      ),
      fields: all.filter((props) => typeof props.of === "string"),
      submit: present(all.find((props) => props.onSubmit)).onSubmit as (
        event: object
      ) => void,
    };
  };
  (details().pencil.onClick as () => void)();
  (present(details().fields[0]).onChange as (value: object) => void)({
    title: "New",
  });
  let answer = () => {};
  command = (action) => {
    sent.push(action);
    const { promise, resolve } = Promise.withResolvers<void>();
    answer = resolve;
    return promise;
  };
  details().submit({ preventDefault() {} });
  expect(details().pencil.disabled).toBe(true);
  answer();
  await Bun.sleep(1);
  expect(details().pencil.disabled).toBe(false);
  expect(present(details().fields[0]).value).toEqual({ title: "New" });
});
