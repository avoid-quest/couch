import { expect, spyOn, test } from "bun:test";

import {
  prepareCaptureAudio,
  SOUND_STOPPED,
  uploadCaptureAudio,
} from "../src/client/session/capture-audio";
import {
  defaultNativeInputBuffer,
  isNativeChannelMap,
  isNativeInputBufferPreference,
  isNativeInputChannelPreference,
  nativeInputBufferFrames,
  nativeInputChannelMap,
  nativeInputChannelOptions,
  nativeInputChannelPreference,
} from "../src/shared/audio-settings";
import { nothing } from "./values.fixture";

test("a native input's blocks fill Live's 5 ms Opus frame exactly, also where 128 was saved before", () => {
  expect(240 % nativeInputBufferFrames(defaultNativeInputBuffer)).toBe(0);
  expect(isNativeInputBufferPreference("128")).toBe(false);
});

test("native inputs offer adjacent stereo pairs and individual mono channels", () => {
  expect(nativeInputChannelOptions(4)).toEqual([
    "1/2",
    "3/4",
    "1",
    "2",
    "3",
    "4",
  ]);
  expect(nativeInputChannelOptions(3)).toEqual(["1/2", "1", "2", "3"]);
  expect(nativeInputChannelMap("3/4")).toEqual([2, 3]);
  expect(nativeInputChannelMap("2")).toEqual([1]);
  for (const value of [
    "0",
    "01",
    "1/02",
    "2/3",
    "1/1",
    "1/3",
    "1/2/3",
    "-1",
    "NaN",
    "1.5",
    "",
  ])
    expect(isNativeInputChannelPreference(value)).toBe(false);
  expect(isNativeChannelMap([2, 3], 3)).toBe(false);
  expect(isNativeChannelMap([1], 2)).toBe(false);
  expect(nativeInputChannelPreference("3/4", 4)).toBe("3/4");
  expect(nativeInputChannelPreference("3/4", 2)).toBe("1/2");
  expect(nativeInputChannelPreference("4", 3)).toBe("1/2");
});

test("a browser ignoring the requested rate fails before upload and closes the probe", async () => {
  const original = Object.getOwnPropertyDescriptor(
    globalThis,
    "MediaStreamTrackProcessor"
  );
  const observed = { closed: 0, canceled: 0 };
  Object.defineProperty(globalThis, "MediaStreamTrackProcessor", {
    configurable: true,
    value: class {
      readable = new ReadableStream({
        start(controller) {
          controller.enqueue({
            timestamp: 1_000_000,
            sampleRate: 48000,
            numberOfChannels: 2,
            numberOfFrames: 128,
            close() {
              observed.closed++;
            },
          });
        },
        cancel() {
          observed.canceled++;
        },
      });
    },
  });
  try {
    await expect(
      prepareCaptureAudio({} as MediaStreamTrack, true, 44100)
    ).rejects.toThrow("48000 Hz instead of 44100 Hz");
    expect(observed.closed).toBe(1);
    expect(observed.canceled).toBe(1);
  } finally {
    if (original)
      Object.defineProperty(globalThis, "MediaStreamTrackProcessor", original);
    else Reflect.deleteProperty(globalThis, "MediaStreamTrackProcessor");
  }
});

const frames = (start: (controller: ReadableStreamDefaultController) => void) =>
  new ReadableStream<AudioData>({ start });
test("what a browser throws while it captures goes to the log, and a person reads a sentence", async () => {
  const globals = globalThis as {
    MediaStreamTrackProcessor?: unknown;
    Worker: unknown;
  };
  const { MediaStreamTrackProcessor, Worker } = globals;
  const log = spyOn(console, "warn").mockImplementation(() => {});
  const thrown = new DOMException(
    "The track is not live.",
    "InvalidStateError"
  );
  try {
    for (const processor of [
      class {
        constructor() {
          throw thrown;
        }
      },
      class {
        readable = frames((controller) => controller.error(thrown));
      },
    ]) {
      globals.MediaStreamTrackProcessor = processor;
      await expect(
        prepareCaptureAudio({} as MediaStreamTrack, true)
      ).rejects.toThrow(new Error("The sound couldn't start. Try again."));
    }
    globals.Worker = class extends EventTarget {
      postMessage() {
        queueMicrotask(() =>
          this.dispatchEvent(
            new MessageEvent("message", { data: { ready: true } })
          )
        );
      }
      terminate() {}
    };
    const failed = Promise.withResolvers<Error>();
    uploadCaptureAudio(
      frames((controller) => controller.error(thrown)),
      "ws://couch",
      failed.resolve
    );
    const { message } = await failed.promise;
    expect(message).toBe(SOUND_STOPPED);
    expect(log.mock.calls.flat()).toEqual(
      Array.from({ length: 3 }, () =>
        expect.stringContaining("The track is not live.")
      )
    );
  } finally {
    log.mockRestore();
    Object.assign(globals, { MediaStreamTrackProcessor, Worker });
  }
});

test("an input that can't do the chosen rate says so, where the browser gives no reason", async () => {
  const globals = globalThis as { window?: unknown };
  const { window } = globals;
  const mediaDevices = Object.getOwnPropertyDescriptor(
    navigator,
    "mediaDevices"
  );
  let refused = new DOMException("", "OverconstrainedError");
  let ask!: (command: object) => void;
  let answer: (value: { error?: string }) => void = nothing;
  globals.window = {
    couchAudioCapture: {
      onCommand: (listener: typeof ask) => void (ask = listener),
      event: (value: { error?: string }) => answer(value),
    },
  };
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: () => Promise.reject(refused) },
  });
  const prepare = (sampleRate?: 44100) => {
    const { promise, resolve } = Promise.withResolvers<string | undefined>();
    answer = ({ error }) => resolve(error);
    ask({ op: "prepare", request: 1, deviceId: "input", sampleRate });
    return promise;
  };
  try {
    await import("../src/client/session/native-audio");
    expect(await prepare(44100)).toContain("Automatic");
    expect(await prepare()).toBeTruthy();
    refused = new DOMException("Permission denied", "NotAllowedError");
    expect(await prepare(44100)).toBe("Permission denied");
  } finally {
    globals.window = window;
    if (mediaDevices)
      Object.defineProperty(navigator, "mediaDevices", mediaDevices);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  }
});
