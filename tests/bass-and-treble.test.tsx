import "./dom.fixture";
import { expect, test } from "bun:test";

import { DevicePage } from "../src/client/sections/mixer/SoundPage";
import { loadDeviceId } from "../src/client/session/device-id";
import type { ClientSessionState } from "../src/client/session/session";
import type { Row } from "../src/client/session/where-it-plays";
import type { Action, DeviceSummary } from "../src/shared/protocol";
import { MAX_TONE } from "../src/shared/tone";
import { doing, draw, find, shown, until } from "./drawn.fixture";
import { present, standIn } from "./values.fixture";

await loadDeviceId();

const saidBy = (name: string) =>
  shown("slider", name)?.getAttribute("aria-valuetext");
async function open(
  extra: Partial<DeviceSummary>,
  {
    mode = "direct",
    mine = false,
  }: { mode?: "direct" | "live"; mine?: boolean } = {}
) {
  const sent: Action[] = [];
  const answers: PromiseWithResolvers<boolean>[] = [];
  const part = (changes: Partial<DeviceSummary>) => (
    <DevicePage
      row={standIn<Row>({
        device: {
          id: "tv",
          name: "TV",
          online: true,
          volume: 50,
          muted: false,
          ...extra,
          ...changes,
        },
        mine,
      })}
      state={standIn<ClientSessionState>({
        player: {},
        playbacks: [
          {
            id: "film",
            mode,
            outputs: [{ deviceId: "tv", picture: true, sound: true }],
          },
        ],
      })}
      connected
      run={(action) => {
        sent.push(action);
        const answer = Promise.withResolvers<boolean>();
        answers.push(answer);
        return answer.promise;
      }}
    />
  );
  const page = await draw(part({}));
  return {
    page,
    sent,
    said: saidBy,
    becomes: (name: string, value: string) =>
      until(() => saidBy(name) === value, `${name} at ${value}`),
    answer: (ok: boolean) => present(answers.shift()).resolve(ok),
    has: (changes: Partial<DeviceSummary>) =>
      page.change({ part: part(changes) }),
  };
}

const at = (target: EventTarget, type: string, clientX: number) =>
  doing(() => {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        buttons: 1,
        clientX,
        pointerId: 1,
        pointerType: "mouse",
      })
    );
  });
async function pull(name: string, to: "first" | "last") {
  const slider = await find("slider", name);
  const beyond = to === "first" ? -100 : 100;
  const track = present(slider.closest("[data-slot=slider-control]"));
  await at(track, "pointerdown", beyond);
  await at(document, "pointermove", beyond * 2);
  return {
    letGo: () => at(document, "pointerup", beyond * 2),
    takeBack: () =>
      doing(() => {
        slider.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          })
        );
      }),
  };
}
const most = `+${MAX_TONE}`,
  least = `-${MAX_TONE}`;
const shared = { audio: true, video: true };

test("Bass and Treble are sent as they are let go, both each time, also when one follows the other at once", async () => {
  const mixer = await open({ sharing: shared, tone: { bass: 0, treble: -2 } });
  await using _page = mixer.page;
  const bass = await pull("Bass", "last");
  expect(mixer.said("Bass")).toBe(most);
  expect(mixer.sent).toEqual([]);
  await bass.letGo();
  const treble = await pull("Treble", "first");
  await treble.letGo();
  expect(mixer.sent).toEqual([
    { type: "tone", deviceId: "tv", bass: MAX_TONE, treble: -2 },
    { type: "tone", deviceId: "tv", bass: MAX_TONE, treble: -MAX_TONE },
  ]);
  await mixer.has({ tone: { bass: 5, treble: 5 } });
  expect(mixer.said("Treble")).toBe(least);
  mixer.answer(true);
  mixer.answer(true);
  await mixer.becomes("Treble", "+5");
  expect(mixer.said("Bass")).toBe("+5");
});

test("one that is refused goes back to what the device has", async () => {
  const mixer = await open({ sharing: shared });
  await using _page = mixer.page;
  const bass = await pull("Bass", "last");
  await bass.letGo();
  expect(mixer.said("Bass")).toBe(most);
  mixer.answer(false);
  await mixer.becomes("Bass", "0");
});

test("they stand on the page of a device one may turn, and are kept off where they do nothing", async () => {
  {
    const mixer = await open({ sharing: { audio: false, video: true } });
    await using _page = mixer.page;
    expect(shown("slider", "Bass")).toBeUndefined();
  }
  {
    const mixer = await open({}, { mine: true });
    await using _page = mixer.page;
    const bass = await find("slider", "Bass");
    expect(bass.matches(":disabled")).toBe(false);
  }
  const mixer = await open(
    { sharing: shared, tone: { bass: 4, treble: 0 } },
    { mode: "live" }
  );
  await using _page = mixer.page;
  const bass = await find("slider", "Bass");
  expect(bass.matches(":disabled")).toBe(true);
  expect(mixer.said("Bass")).toBe("+4");
});

test("a move that is taken back is dropped: nothing is sent, and what the device has is shown", async () => {
  const mixer = await open({ sharing: shared, tone: { bass: 2, treble: 0 } });
  await using _page = mixer.page;
  const bass = await pull("Bass", "first");
  expect(mixer.said("Bass")).toBe(least);
  await bass.takeBack();
  expect(mixer.said("Bass")).toBe("+2");
  await bass.letGo();
  expect(mixer.sent).toEqual([]);

  const treble = await pull("Treble", "last");
  await treble.letGo();
  const again = await pull("Bass", "first");
  await again.takeBack();
  await again.letGo();
  expect([mixer.said("Bass"), mixer.said("Treble")]).toEqual(["+2", most]);
  mixer.answer(true);
  await mixer.becomes("Treble", "0");
  expect(mixer.sent).toHaveLength(1);
});
