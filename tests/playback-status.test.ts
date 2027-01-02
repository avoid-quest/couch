import { expect, test } from "bun:test";

import { playbackCapabilities } from "../src/client/components/PlaybackTransport";
import { playbackStatus, statusLine } from "../src/client/playback-status";
import { deviceId, loadDeviceId } from "../src/client/session/device-id";
import type { ClientSessionState } from "../src/client/session/session";
import { playbackControls } from "../src/shared/playback-policy";
import type { Output } from "../src/shared/protocol";
import { standIn, type Parts } from "./values.fixture";

const state = (
  status: ClientSessionState["player"]["status"],
  extra: Parts<ClientSessionState> = {}
) =>
  standIn<ClientSessionState>({
    installationName: "Living room",
    currentEntryId: "one",
    queue: [
      { id: "one", source: "web:https://example.com/one" },
      { id: "two", source: "web:https://example.com/two" },
    ],
    player: { status, playbackId: "playback", error: null },
    ...extra,
  });

test("a pause that Core gives a reason for says it, and one that somebody pressed stays quiet", () => {
  const error = "The selected audio output is unavailable.";
  const lost = state("paused", {
    player: { status: "paused", playbackId: "playback", error },
  });
  expect(playbackStatus(lost, true)).toEqual({
    label: "Paused",
    detail: error,
    busy: false,
  });
  expect(playbackStatus(state("paused"), true).quiet).toBe(true);
});

test("without a device a film's pause stays quiet, and a shared source says why it waits", () => {
  const error = "Mac shares this. Choose another device to play it.";
  const player = {
    status: "paused" as const,
    playbackId: "playback",
    error,
  };
  const film = state("paused", { player, outputs: [] });
  expect(playbackStatus(film, true).quiet).toBe(true);
  const queue = [
    {
      id: "one",
      title: "Screen",
      source: "live:screen",
      liveSourceId: "screen",
    },
  ];
  const shared = playbackStatus({ ...film, queue }, true);
  expect(shared.quiet).toBeUndefined();
  expect(shared.detail).toBe(error);
});

const told = (outputs: Output[]) =>
  playbackStatus(state("playing", { outputs }), true);
test("a device that can't play what other devices play says why, and theirs don't", async () => {
  await loadDeviceId();
  const error = "Failed to open media";
  const other = { deviceId: "kitchen", picture: false, sound: true };
  const here = { deviceId: deviceId(), picture: true, sound: true };
  expect(told([other, { ...here, error }])).toEqual({
    label: "Can't play here",
    detail: error,
    busy: false,
  });
  expect(told([{ ...other, error }, here]).quiet).toBe(true);
});

test("Next can recover from loading or failure, but never acts while offline or unavailable", () => {
  for (const status of ["loading", "error", "ended"] as const) {
    expect(playbackCapabilities(state(status), true).nextReady).toBe(true);
    expect(playbackCapabilities(state(status), false).nextReady).toBe(false);
  }
  expect(playbackCapabilities(state("unavailable"), true).nextReady).toBe(
    false
  );
});

const last = (autoplay: Parts<ClientSessionState>["autoplay"]) =>
  state("playing", { currentEntryId: "two", autoplay });
test("Next continues into what Autoplay picked, only while Autoplay is on", () => {
  expect(
    playbackCapabilities(
      last({ enabled: true, contextTitle: null, upcoming: [] }),
      true
    ).hasNext
  ).toBe(false);
  expect(
    playbackCapabilities(
      last({
        enabled: true,
        contextTitle: "Series",
        upcoming: [{ id: "three" }],
      }),
      true
    ).hasNext
  ).toBe(true);
  expect(
    playbackCapabilities(
      last({
        enabled: false,
        contextTitle: "Series",
        upcoming: [{ id: "three" }],
      }),
      true
    ).hasNext
  ).toBe(false);
});

test("relaxed captures can pause without seeking, while Live listeners retain their own controls", () => {
  for (const intent of ["relaxed", "live"] as const) {
    const capture = state("playing", {
      queue: [{ id: "one", source: "", endless: true, liveSourceId: "input" }],
      controls: playbackControls({
        intent,
        authorized: true,
        receiving: true,
        capture: true,
        seekable: false,
        scheduled: true,
      }),
    });
    expect(playbackCapabilities(capture, true).pausable).toBe(
      intent === "relaxed"
    );
    expect(playbackCapabilities(capture, true).seekable).toBe(false);
  }
});

test("an unseekable live stream or station pauses and resumes, as anything with programme controls", () => {
  for (const entry of [
    { id: "one", source: "web:https://example.com/live", endless: true },
    { id: "one", source: "radio:station", kind: "radio", endless: true },
  ] as const) {
    const queue = [entry];
    expect(
      playbackCapabilities(state("playing", { queue }), true).pausable
    ).toBe(true);
    expect(
      playbackCapabilities(state("paused", { queue }), true).pausable
    ).toBe(true);
  }
});

type Shown = NonNullable<Parameters<typeof playbackStatus>[0]>;
const line = (error: string) =>
  statusLine(
    playbackStatus(standIn<Shown>({ player: { status: "error", error } }), true)
  );
test("the bar's one line says why something can't play, not only that", () => {
  expect(line("This is copy-protected, so Couch can't play it.")).toBe(
    "This is copy-protected, so Couch can't play it"
  );
  expect(line("The website refused to send this. Try again.")).toBe(
    "The website refused to send this"
  );
  expect(
    statusLine(
      playbackStatus(standIn<Shown>({ player: { status: "playing" } }), true)
    )
  ).toBe("");
});
