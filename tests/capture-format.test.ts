import { expect, test } from "bun:test";
import { prepareCaptureAudio } from "../src/client/session/capture-audio";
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

test("a native input's blocks fill Live's 5 ms Opus frame exactly, also where 128 was saved before", () => {
  expect(240 % nativeInputBufferFrames(defaultNativeInputBuffer)).toBe(0);
  expect(isNativeInputBufferPreference("128")).toBe(false);
});

test("native inputs offer adjacent stereo pairs and individual mono channels", () => {
  expect(nativeInputChannelOptions(4)).toEqual(["1/2", "3/4", "1", "2", "3", "4"]);
  expect(nativeInputChannelOptions(3)).toEqual(["1/2", "1", "2", "3"]);
  expect(nativeInputChannelMap("3/4")).toEqual([2, 3]);
  expect(nativeInputChannelMap("2")).toEqual([1]);
  for (const value of ["0", "01", "1/02", "2/3", "1/1", "1/3", "1/2/3", "-1", "NaN", "1.5", ""])
    expect(isNativeInputChannelPreference(value)).toBe(false);
  expect(isNativeChannelMap([2, 3], 3)).toBe(false);
  expect(isNativeChannelMap([1], 2)).toBe(false);
  expect(nativeInputChannelPreference("3/4", 4)).toBe("3/4");
  expect(nativeInputChannelPreference("3/4", 2)).toBe("1/2");
  expect(nativeInputChannelPreference("4", 3)).toBe("1/2");
});

test("a browser ignoring the requested rate fails before upload and closes the probe", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "MediaStreamTrackProcessor");
  const observed = { closed: 0, canceled: 0 };
  Object.defineProperty(globalThis, "MediaStreamTrackProcessor", {
    configurable: true,
    value: class {
      readable = new ReadableStream({
        start(controller) {
          controller.enqueue({
            timestamp: performance.now() * 1000,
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
    await expect(prepareCaptureAudio({} as MediaStreamTrack, true, 44100)).rejects.toThrow(
      "48000 Hz instead of 44100 Hz",
    );
    expect(observed.closed).toBe(1);
    expect(observed.canceled).toBe(1);
  } finally {
    if (original) Object.defineProperty(globalThis, "MediaStreamTrackProcessor", original);
    else Reflect.deleteProperty(globalThis, "MediaStreamTrackProcessor");
  }
});
