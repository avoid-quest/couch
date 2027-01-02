import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

import { present } from "./values.fixture";

const built = await Bun.build({
  entrypoints: ["src/client/session/live-video-pacer-worker.ts"],
  target: "browser",
  format: "iife",
});
if (!built.success) throw new Error("Video pacer worker did not build");
const code = await present(built.outputs[0]).text();

test("the pacer presents a lone first frame at the next display tick and releases it", async () => {
  let tick!: () => void;
  const writes: unknown[] = [];
  const frame = {
    close() {
      closed++;
    },
  };
  let closed = 0;
  const input = new ReadableStream({
    start(controller) {
      controller.enqueue(frame);
    },
  });
  const output = new WritableStream({
    write(value) {
      writes.push(value);
    },
  });
  const scope = {
    onmessage: (_event: { data: unknown }): Promise<void> =>
      Promise.reject(new Error("The worker doesn't listen.")),
    requestAnimationFrame(draw: () => void) {
      tick = draw;
      return 1;
    },
    cancelAnimationFrame() {},
    postMessage() {},
  };
  runInNewContext(code, { self: scope, ReadableStream, WritableStream });
  const running = scope.onmessage({
    data: { readable: input, writable: output },
  });
  await Bun.sleep(1);
  expect(writes).toEqual([]);
  tick();
  await Bun.sleep(1);
  expect(writes).toEqual([frame]);
  expect(closed).toBe(1);
  tick();
  await Promise.resolve();
  expect(writes).toHaveLength(1);
  await scope.onmessage({ data: { stop: true } });
  await running;
});
