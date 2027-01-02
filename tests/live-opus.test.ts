import "./vite-url.fixture";
import { expect, test } from "bun:test";

import { encodeOpus, noteAt, opusFrames as frames } from "./opus.fixture";
import { present } from "./values.fixture";

const { loadOpusDecoder } = await import("../src/client/session/live-opus");

test("Live's Opus packets come out as the sound that went in, each at once and on its own side", async () => {
  const packets = await encodeOpus(100, (frame, channel) =>
      channel ? 0 : noteAt(frame)
    ),
    decoder = await loadOpusDecoder(),
    sides = [new Float32Array(100 * frames), new Float32Array(100 * frames)];
  for (const [i, packet] of packets.entries())
    for (const [side, samples] of decoder.decode(packet).entries()) {
      expect(samples).toHaveLength(frames);
      present(sides[side]).set(samples, i * frames);
    }
  const behind = 120;
  let off = 0;
  for (let frame = 4800; frame < 100 * frames; frame++)
    off = Math.max(
      off,
      Math.abs(present(present(sides[0])[frame]) - noteAt(frame - behind))
    );
  expect(off).toBeLessThan(0.02);
  expect(Math.max(...present(sides[1]).subarray(4800))).toBeLessThan(0.02);
});

test("after a reset another encoder's packets begin without the end of the last one's sound", async () => {
  const loud = await encodeOpus(
      20,
      (frame) => 0.5 * Math.sin((2 * Math.PI * 440 * frame) / 48_000)
    ),
    [silent] = await encodeOpus(1, () => 0),
    decoder = await loadOpusDecoder();
  for (const packet of loud) decoder.decode(packet);
  decoder.reset();
  expect(
    Math.max(...present(decoder.decode(present(silent))[0]).map(Math.abs))
  ).toBeLessThan(0.001);
});
