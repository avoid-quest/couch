import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

import { present, standIn } from "./values.fixture";

const bundle = await Bun.build({
  entrypoints: ["app/live-audio.ts"],
  target: "node",
  format: "cjs",
  external: ["electron"],
  plugins: [
    {
      name: "native-input-test-boundary",
      setup(build) {
        build.onResolve({ filter: /native-audio-input$/u }, () => ({
          path: "native-input-test",
          external: true,
        }));
      },
    },
  ],
});
if (!bundle.success) throw new Error("Live audio module did not build.");
const code = await present(bundle.outputs[0]).text();
const format = {
  sampleRate: 48000,
  channels: 2,
  native: { requestedFrames: 120, reportedFrames: 256 },
};
type Given = Parameters<
  (typeof import("../app/live-audio"))["createLiveAudio"]
>;
type Owner = NonNullable<ReturnType<Given[0]>>;
type Capture = Given[1];
const granted = () => Promise.resolve();
function harness() {
  const frame = { url: "http://localhost:4100/", detached: false };
  const owner = Object.assign(
    new EventEmitter(),
    standIn<Owner>({
      mainFrame: standIn<Owner["mainFrame"]>(frame),
      isDestroyed: () => false,
      send: () => {},
    })
  );
  const calls = { consumed: 0, spawned: 0, stopped: 0, commands: 0 };
  let grant = granted;
  let signal: AbortSignal | undefined;
  const module = { exports: standIn<typeof import("../app/live-audio")>({}) };
  runInNewContext(code, {
    module,
    exports: module.exports,
    URL,
    Promise,
    AbortController,
    setTimeout,
    clearTimeout,
    __dirname: "/test",
    require: (name: string) => {
      if (name === "node:path") return { join };
      if (name === "electron")
        return {
          ipcMain: new EventEmitter(),
          BrowserWindow: class {
            constructor() {
              throw new Error("Native capture must not open a renderer");
            }
          },
        };
      if (name === "native-input-test")
        return {
          nativeAudioInputs: () =>
            Promise.resolve([
              {
                uid: "umc",
                name: "UMC",
                channels: 4,
                nominalRate: 48000,
                ownerHalBufferFrames: 512,
              },
            ]),
          nativeAudioInput: (...args: unknown[]) => {
            calls.spawned++;
            signal = args[5] instanceof AbortSignal ? args[5] : undefined;
            return {
              prepare: () => Promise.resolve(format),
              stop: () =>
                Promise.try(() => {
                  calls.stopped++;
                }),
              command: () =>
                Promise.try(() => {
                  calls.commands++;
                  return undefined;
                }),
            };
          },
        };
      throw new Error(`Unexpected import ${name}`);
    },
  });
  const capture = {
    prepare: async () => {
      await grant();
    },
    consumeMicrophone: () => {
      calls.consumed++;
    },
    clear: () => {},
  };
  const live = module.exports.createLiveAudio(
    () => owner,
    standIn<Capture>(capture),
    "http://localhost:4100",
    () => "test-token",
    "/test/capture"
  );
  return {
    live,
    frame,
    owner,
    calls,
    signal: () => signal,
    grant: (fn: typeof grant) => {
      grant = fn;
    },
  };
}
const selection = {
  op: "prepare",
  id: "publication",
  deviceId: "native:umc",
  bufferFrames: 120,
};

test("native preparation requires microphone authority and consumes it before spawn", async () => {
  const h = harness();
  h.grant(() => Promise.reject(new Error("Microphone denied")));
  await expect(h.live.action(selection)).rejects.toThrow("Microphone denied");
  expect(h.calls.spawned).toBe(0);
  expect(h.calls.consumed).toBe(0);
  h.grant(granted);
  expect(await h.live.action(selection)).toEqual(format);
  expect(h.calls.consumed).toBe(1);
  expect(h.calls.spawned).toBe(1);
  await h.live.stop();
  expect(h.signal()?.aborted).toBe(true);
  expect(h.calls.stopped).toBe(1);
});

test("native selection and uploads retain local owner, publication and token boundaries", async () => {
  const h = harness();
  h.frame.url = "https://other.example/";
  await expect(h.live.action(selection)).rejects.toThrow("this computer");
  expect(h.calls.spawned).toBe(0);
  h.frame.url = "http://localhost:4100/";
  await expect(
    h.live.action({ ...selection, deviceId: "native:missing" })
  ).rejects.toThrow("no longer available");
  await h.live.action(selection);
  await expect(
    h.live.action({
      op: "upload",
      id: "publication",
      uploadId: "one",
      url:
        "ws://localhost:4100/api/live/upload?token=wrong&sourceId=publication&key=" +
        "a".repeat(64) +
        "&uploadId=one",
    })
  ).rejects.toThrow("this publication");
  expect(h.calls.commands).toBe(0);
  h.owner.emit(
    "did-start-navigation",
    {},
    "http://localhost:4100/",
    false,
    true
  );
  expect(h.signal()?.aborted).toBe(true);
  await h.live.stop();
});

test.each(["frame", "origin", "detached"] as const)(
  "capture rejects %s replacement after preparation",
  async (change) => {
    const h = harness();
    try {
      await h.live.action(selection);
      if (change === "frame")
        Object.assign(h.owner, { mainFrame: { ...h.frame } });
      else if (change === "origin") h.frame.url = "https://other.example/saved";
      else h.frame.detached = true;
      await expect(
        h.live.action({ op: "mute", id: selection.id, muted: true })
      ).rejects.toThrow("canceled");
      expect(h.calls.commands).toBe(0);
    } finally {
      await h.live.stop();
    }
  }
);
