import { describe, expect, test } from "bun:test";
import {
  playbackActionAllowed,
  playbackControls,
  playbackDelivery,
} from "../src/shared/playback-policy";
import { parseCommand } from "../src/server/validation";
import type { Action } from "../src/shared/protocol";
import type { LiveSource } from "../src/shared/live-input";

const source: LiveSource = {
  id: "input",
  deviceId: "publisher",
  name: "Mix",
  kind: "microphone",
  audio: true,
  video: false,
};
const speaker = { deviceId: "speaker", picture: false, sound: true };

describe("Core playback policy", () => {
  test("split picture/sound shares a clock, independent Direct playback does not", () => {
    expect(playbackDelivery({ outputs: [speaker] })).toBe("direct");
    expect(
      playbackDelivery({ outputs: [speaker, { deviceId: "tv", picture: true, sound: false }] }),
    ).toBe("scheduled");
    expect(playbackDelivery({ outputs: [{ ...speaker, picture: true }] })).toBe("direct");
    expect(playbackDelivery({ outputs: [{ ...speaker, sound: false }] })).toBe("direct");
  });

  test("Live keeps fixed delivery; a relaxed timestamped input plays directly on one device through the relay", () => {
    const pcm = { ...source, audioDelivery: "pcm" as const };
    for (const outputs of [[speaker], []]) {
      expect(
        playbackDelivery({
          source: { ...pcm, intent: "live" },
          outputs,
          forwarding: true,
        }),
      ).toBe("scheduled");
      expect(playbackDelivery({ source: pcm, outputs, forwarding: true })).toBe("webrtc");
      // Without the forwarding relay, or once it failed for this source, it stays on Sendspin.
      expect(playbackDelivery({ source: pcm, outputs })).toBe("scheduled");
    }
    expect(
      playbackDelivery({
        source: pcm,
        outputs: [speaker, { ...speaker, deviceId: "kitchen" }],
        forwarding: true,
      }),
    ).toBe("scheduled");
    expect(playbackDelivery({ source, outputs: [speaker] })).toBe("webrtc");
    expect(
      playbackDelivery({
        source: { ...source, video: true },
        outputs: [speaker, { ...speaker, deviceId: "tv" }],
        inSync: true,
      }),
    ).toBe("scheduled");
  });

  test("a capture has no subtitles to delay, also while it plays in step", () => {
    const programme = { authorized: true, receiving: true };
    expect(playbackControls(programme).subtitleDelay).toBe(true);
    for (const scheduled of [false, true])
      expect(playbackControls({ ...programme, capture: true, scheduled }).subtitleDelay).toBe(
        false,
      );
  });

  test("audience reception never grants programme rights, including legacy actions", () => {
    const listener = playbackControls({
      intent: "live",
      authorized: true,
      receiving: true,
      seekable: true,
      scheduled: true,
    });
    const mutations: Action[] = [
      { type: "pause", playbackId: "p", paused: true },
      { type: "stop" },
      { type: "next", playbackId: "p" },
      { type: "seek", playbackId: "p", position: 10 },
      { type: "speed", playbackId: "p", speed: 2 },
      { type: "audioDelay", playbackId: "p", delay: 0.1 },
      { type: "subtitleDelay", playbackId: "p", delay: 0.1 },
      { type: "inSync", inSync: false },
      { type: "allSpeakers", level: 0 },
      { type: "solo", deviceId: "me" },
      { type: "volume", volume: 0 },
      { type: "mute", muted: true },
      { type: "remove", entryId: "e" },
      {
        type: "enqueue",
        entry: { id: "e", title: "New programme", source: "https://example.com/a.mp3" },
      },
    ];
    for (const action of mutations) expect(playbackActionAllowed(action, listener)).toBe(false);
    expect(playbackActionAllowed({ type: "leave", playbackId: "p" }, listener)).toBe(true);
    expect(playbackActionAllowed({ type: "volume", deviceId: "me", volume: 0 }, listener)).toBe(
      true,
    );
    expect(playbackActionAllowed({ type: "mute", deviceId: "me", muted: true }, listener)).toBe(
      true,
    );
    expect(playbackControls({ intent: "live", authorized: true, receiving: false }).leave).toBe(
      false,
    );
  });
});

test("wire validation rejects live video/legacy ingestion and carries runtime intent", () => {
  const envelope = (action: unknown) => JSON.stringify({ type: "command", requestId: "r", action });
  const publication = {
    type: "publishLive",
    sourceId: "input",
    uploadToken: "a".repeat(64),
    kind: "microphone",
    audio: true,
    video: false,
    intent: "live",
    audioDelivery: "pcm",
  };
  expect(parseCommand(envelope(publication)).action).toMatchObject({
    intent: "live",
    audioDelivery: "pcm",
  });
  for (const patch of [
    { video: true },
    { audio: false },
    { audioDelivery: "recorder" },
    { intent: "instant" },
  ])
    expect(() => parseCommand(envelope({ ...publication, ...patch }))).toThrow();
  expect(
    parseCommand(envelope({ type: "playLive", sourceId: "input", picture: false, sound: true }))
      .action,
  ).toMatchObject({ picture: false, sound: true });
  expect(parseCommand(envelope({ type: "leave", playbackId: "p" })).action.type).toBe("leave");
  expect(() => parseCommand(envelope({ type: "leave" }))).toThrow();
});

test("Live details are bounded plain text; empty fields clear and malformed metadata rejects", () => {
  const parse = (metadata: unknown) =>
    parseCommand(
      JSON.stringify({
        type: "command",
        requestId: "r",
        action: { type: "updateLiveMetadata", sourceId: "input", metadata },
      }),
    );
  for (const metadata of [
    { title: "" },
    { title: "x".repeat(200), description: "Piano · first set" },
  ])
    expect(parse(metadata).action).toMatchObject({ metadata });
  for (const metadata of [
    null,
    { title: 2 },
    { title: "x".repeat(201) },
    { description: "one\ntwo" },
    { title: "bad\u0000text" },
  ])
    expect(() => parse(metadata)).toThrow();
});
