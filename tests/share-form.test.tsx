import "./dom.fixture";
import { expect, test } from "bun:test";

import { LiveDetails } from "../src/client/sections/share/LiveMetadata";
import { shareKinds } from "../src/client/sections/share/share";
import { ShareForm } from "../src/client/sections/share/ShareForm";
import { deviceId, loadDeviceId } from "../src/client/session/device-id";
import type { SessionGateValue } from "../src/client/session/session-context";
import type { LiveSource } from "../src/shared/live-input";
import type {
  Action,
  DeviceSummary,
  PlaybackSummary,
} from "../src/shared/protocol";
import { all, draw, find, press, shown, until, write } from "./drawn.fixture";
import { present, standIn } from "./values.fixture";

await loadDeviceId();
const here = deviceId();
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
const idle = {
  devices: [device(here), tv, device("phone")],
  playbacks: new Array<PlaybackSummary>(),
};

const placesToPlay = () =>
  all("button")
    .filter((element) => element.hasAttribute("aria-pressed"))
    .map((element) => ({
      element,
      name: element.querySelector("span")?.firstChild?.textContent,
      isChosen: element.getAttribute("aria-pressed") === "true",
    }));
async function open(state = idle) {
  const sent: Action[] = [];
  const page = await draw(
    <ShareForm
      kind={present(shareKinds[0])}
      canShareSound
      title="Screen"
      onBack={() => {}}
      onDone={() => {}}
    />,
    {
      gate: {
        state,
        localHost: false,
        startLive: () =>
          Promise.resolve(
            standIn<LiveSource>({ id: "share", audio: true, video: true })
          ),
        endLive: () => Promise.resolve(),
        liveSharing: standIn<SessionGateValue["liveSharing"]>({
          current: () => null,
        }),
        run: (action) => Promise.resolve(sent.push(action) > 0),
        command: (action) => {
          sent.push(action);
          return Promise.resolve(undefined);
        },
      },
    }
  );
  return {
    page,
    sent,
    offered: () => placesToPlay().map(({ name }) => name),
    chosen: () =>
      placesToPlay().flatMap(({ name, isChosen }) => (isChosen ? [name] : [])),
    press: (wanted: string) =>
      press(
        present(placesToPlay().find(({ name }) => name === wanted)).element
      ),
    canStart: () =>
      !present(shown("button", "Start sharing")).matches(":disabled"),
  };
}

test("a TV that starts to play while the form is open is no longer where the share goes", async () => {
  const form = await open();
  await using page = form.page;
  expect(form.offered()).toEqual(["tv", "phone"]);
  expect(form.chosen()).toEqual(["tv"]);
  expect(form.canStart()).toBe(true);
  await page.change({ gate: { state: { ...idle, playbacks: [film] } } });
  expect(form.offered()).toEqual(["tv", "phone"]);
  expect(form.chosen()).toEqual([]);
  expect(form.canStart()).toBe(false);
});

test("what somebody chose stays, also busy, and also nothing", async () => {
  const form = await open();
  await using page = form.page;
  await form.press("phone");
  await form.press("phone");
  await page.change({ gate: { state: { ...idle, playbacks: [film] } } });
  expect(form.chosen()).toEqual(["tv"]);
  expect(form.canStart()).toBe(true);
  await form.press("tv");
  expect(form.chosen()).toEqual([]);
  expect(form.canStart()).toBe(true);
});

test("a muted device is heard once the share plays there", async () => {
  const form = await open({
    ...idle,
    devices: [device(here), { ...tv, muted: true }, device("phone")],
  });
  await using _page = form.page;
  await form.press("phone");
  await press(await find("button", "Start sharing"));
  await until(() => form.sent.length >= 3, "third command");
  expect(form.sent).toEqual([
    { type: "playLive", sourceId: "share", deviceId: "tv" },
    { type: "mute", deviceId: "tv", muted: false },
    { type: "playLive", sourceId: "share", deviceId: "phone" },
  ]);
});

const pencil = () => present(shown("button", "Change the title"));
test("the pencil rests while a new title is on its way, so closing it can't take that back", async () => {
  const source = {
    id: "gig",
    deviceId: here,
    name: "",
    kind: "microphone",
    audio: true,
    video: false,
  } as const;
  const answer = Promise.withResolvers<undefined>();
  const sent: Action[] = [];
  await using _page = await draw(<LiveDetails source={source} title="Old" />, {
    gate: {
      command: (action) => {
        sent.push(action);
        return answer.promise;
      },
    },
  });
  await press(pencil());
  await write(await find("textbox", "Title"), "New");
  await press(await find("button", "Update"));
  expect(sent).toEqual([
    {
      type: "updateLiveMetadata",
      sourceId: "gig",
      metadata: { title: "New", description: "" },
    },
  ]);
  expect(pencil().matches(":disabled")).toBe(true);
  answer.resolve(undefined);
  await until(() => !pencil().matches(":disabled"), "pencil to press");
  expect(shown("textbox", "Title")).toBeUndefined();
  await press(pencil());
  const field = await find("textbox", "Title");
  expect(field.getAttribute("value")).toBe("New");
});
