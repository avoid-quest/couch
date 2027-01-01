import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";

import { present } from "./values.fixture";

const posted: { ready?: boolean; consumed?: boolean; error?: string }[] = [];
const scope = globalThis as unknown as {
  self: { onmessage?: (event: { data: unknown }) => Promise<void> };
  postMessage: (message: (typeof posted)[number]) => void;
  WebSocket: unknown;
};
const real = {
  self: scope.self,
  postMessage: scope.postMessage,
  WebSocket: scope.WebSocket,
};
let connection: Connection;
class Connection {
  static OPEN = 1;
  readyState = 1;
  bufferedAmount = 0;
  sent: ArrayBuffer[] = [];
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  constructor() {
    connection = this;
    queueMicrotask(() => this.onopen?.());
  }
  send(data: string | ArrayBuffer) {
    if (typeof data !== "string") return void this.sent.push(data);
    const { type, clientUs } = JSON.parse(data);
    if (type === "clock")
      queueMicrotask(() =>
        this.onmessage?.({
          data: JSON.stringify({ type: "clock", clientUs, serverUs: clientUs }),
        })
      );
  }
  close() {}
}
beforeEach(() => {
  posted.length = 0;
  Object.assign(scope, {
    self: {},
    postMessage: (message: (typeof posted)[number]) => posted.push(message),
    WebSocket: Connection,
  });
});
afterEach(() => {
  Object.assign(scope, real);
});

test("a connection that takes nothing for a moment costs only that sound; one that stays full ends the share", async () => {
  await import("../src/client/session/capture-audio-worker");
  const send = (data: unknown) => present(scope.self.onmessage)({ data });
  await send({ url: "ws://couch" });
  expect(posted).toEqual([{ ready: true }]);
  let ms = 1_000;
  const clock = spyOn(performance, "now").mockImplementation(() => ms);
  try {
    const share = async (seconds: number) => {
      for (let i = 0; i < seconds * 100; i++, ms += 10)
        await send({
          timeOrigin: performance.timeOrigin,
          frame: {
            timestamp: ms * 1000,
            sampleRate: 48_000,
            numberOfChannels: 2,
            numberOfFrames: 480,
            copyTo: (plane: Float32Array) => plane.fill(0.25),
            close() {},
          },
        });
    };
    const errors = () => posted.flatMap(({ error }) => error ?? []);
    const starts = () =>
      connection.sent.map(
        (packet) => Number(new DataView(packet).getBigUint64(16, true)) / 480
      );
    await share(1);
    for (let i = 0; i < 2; i++) {
      connection.bufferedAmount = 192_000;
      await share(3);
      connection.bufferedAmount = 100_000;
      await share(5);
    }
    expect(errors()).toEqual([]);
    expect(starts()).toEqual([
      ...Array.from({ length: 100 }, (_, i) => i),
      ...[400, 1200].flatMap((from) =>
        Array.from({ length: 500 }, (_, i) => from + i)
      ),
    ]);
    for (let i = 0; i < 6; i++) {
      connection.bufferedAmount = i % 2 ? 0 : 192_000;
      await share(0.75);
    }
    expect(errors()).toEqual([]);
    connection.bufferedAmount = 192_000;
    await share(0.01);
    expect(errors()).toEqual([
      "The connection cannot keep up with audio capture.",
    ]);
  } finally {
    clock.mockRestore();
  }
});
