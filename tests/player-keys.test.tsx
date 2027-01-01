import "./dom.fixture";
import { expect, mock, test } from "bun:test";

import { PlayerPicture } from "@avoid.quest/ui/video";
import { useRef } from "react";

import { CouchPlayer } from "../src/client/components/CouchPlayer";
import { usePlayerKeys } from "../src/client/sections/now/usePlayerKeys";
import { deviceId, loadDeviceId } from "../src/client/session/device-id";
import {
  emptyPlaybackClock,
  PlaybackClockContext,
} from "../src/client/session/playback-clock";
import type { ClientSessionState } from "../src/client/session/session";
import type { Action } from "../src/shared/protocol";
import { draw, find, frame, network, strike, until } from "./drawn.fixture";
import { standIn } from "./values.fixture";

await loadDeviceId();
const here = deviceId();
const entry = {
  id: "film",
  title: "Film",
  source: "web:https://example.com/film",
};
const nothing = () => {};
const pictureShown = () =>
  document.querySelector<HTMLElement>("[aria-label=Picture]");

function Keys({
  root,
  onQueue,
}: {
  root: { current: HTMLElement | null };
  onQueue: () => void;
}) {
  usePlayerKeys({
    root,
    surface: pictureShown,
    firstTransport: () => null,
    shown: true,
    hide: nothing,
    wake: nothing,
    panel: false,
    closePanel: nothing,
    queueOpen: false,
    openQueue: onQueue,
    closeQueue: nothing,
    info: false,
    infoOverPicture: false,
    closeInfo: nothing,
    fullscreen: {
      supported: false,
      fullscreen: false,
      toggle: () => Promise.resolve(),
      exit: () => Promise.resolve(),
    },
  });
  return null;
}

function Page({
  state,
  run,
  onQueue,
}: {
  state: ClientSessionState;
  run: (action: Action) => Promise<boolean>;
  onQueue: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  return (
    <CouchPlayer state={state} run={run}>
      <div ref={root}>
        <PlayerPicture keys="remote" aria-label="Picture" />
        <Keys root={root} onQueue={onQueue} />
        {state.player.status === "error" && (
          <div data-player-status>
            <button type="button">Try again</button>
          </div>
        )}
        <div data-player-band>
          <button type="button">Pause</button>
        </div>
      </div>
    </CouchPlayer>
  );
}
const onTv = (
  status: "playing" | "loading" | "error",
  showsPicture = true
): ClientSessionState =>
  standIn<ClientSessionState>({
    controlling: here,
    controls: { programme: true, queue: true, seek: true },
    currentEntryId: "film",
    devices: [
      {
        id: here,
        name: "TV",
        online: true,
        sharing: { audio: true },
        volume: 50,
        muted: false,
      },
    ],
    outputs: [{ deviceId: here, picture: showsPicture, sound: true }],
    player: {
      playbackId: "film",
      status,
      seekable: status === "playing",
      volume: 50,
    },
    queue: [entry, { ...entry, id: "next", title: "Next" }],
  });

async function open(state: ClientSessionState) {
  const sent: Action[] = [];
  const queueOpened = mock(nothing);
  const web = network(() => undefined);
  const page = await draw(
    <PlaybackClockContext
      value={{
        ...emptyPlaybackClock,
        playbackId: "film",
        position: 20,
        duration: 300,
      }}
    >
      <Page
        state={state}
        onQueue={queueOpened}
        run={(action) => Promise.resolve(sent.push(action) > 0)}
      />
    </PlaybackClockContext>,
    { gate: { state, tvPresentation: true }, shell: { current: entry } }
  );
  const picture = await until(pictureShown, "picture");
  return {
    sent,
    queueOpened,
    picture,
    press: async (key: string) => {
      await strike(key);
      await frame();
      return document.activeElement;
    },
    async [Symbol.asyncDispose]() {
      await page[Symbol.asyncDispose]();
      web[Symbol.dispose]();
    },
  };
}

test("where a film can't play, a TV's keys on the picture go to what can be pressed instead", async () => {
  await using tv = await open(onTv("error"));
  const tryAgain = await find("button", "Try again");
  for (const key of ["Enter", "ArrowLeft", "ArrowRight"]) {
    tv.picture.focus();
    expect(await tv.press(key)).toBe(tryAgain);
  }
});

test("from there Down opens Up next, Up goes to the controls, and the rest is the button's own", async () => {
  await using tv = await open(onTv("error"));
  const tryAgain = await find("button", "Try again");
  tryAgain.focus();
  for (const key of ["Enter", "ArrowLeft", "ArrowRight"])
    expect(await tv.press(key)).toBe(tryAgain);
  expect(tv.queueOpened).not.toHaveBeenCalled();
  await tv.press("ArrowDown");
  expect(tv.queueOpened).toHaveBeenCalledTimes(1);
  expect(await tv.press("ArrowUp")).toBe(await find("button", "Pause"));
});

test("beside artwork OK waits for Pause while a song loads, and an arrow goes to the controls", async () => {
  await using tv = await open(onTv("loading", false));
  tv.picture.focus();
  expect(await tv.press("Enter")).toBe(tv.picture);
  const pause = await find("button", "Pause");
  for (const key of ["ArrowUp", "ArrowDown"]) {
    tv.picture.focus();
    expect(await tv.press(key)).toBe(pause);
  }
  expect(tv.queueOpened).not.toHaveBeenCalled();
});

test("a TV's key that comes without the focus on the picture is passed on to it", async () => {
  await using tv = await open(onTv("playing"));
  expect(document.activeElement).toBe(document.body);
  const seek = { type: "seek", playbackId: "film" } as const;
  expect(await tv.press("ArrowRight")).toBe(tv.picture);
  expect(tv.sent).toEqual([{ ...seek, position: 30 }]);
  expect(await tv.press("ArrowRight")).toBe(tv.picture);
  await until(() => tv.sent.length > 1, "second seek");
  expect(tv.sent).toEqual([
    { ...seek, position: 30 },
    { ...seek, position: 40 },
  ]);
});
