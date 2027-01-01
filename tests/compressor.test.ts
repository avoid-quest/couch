import { expect, test } from "bun:test";

import { parseCommand } from "../src/server/validation";

const command = (settings: unknown) =>
  JSON.stringify({
    type: "command",
    requestId: "request",
    action: { type: "compressor", playbackId: "playing", settings },
  });
test("compressor commands admit bounded partial edits and reject invalid DSP values", () => {
  expect(
    parseCommand(command({ enabled: true, threshold: -24, attack: 0.1 })).action
  ).toEqual({
    type: "compressor",
    playbackId: "playing",
    settings: { enabled: true, threshold: -24, attack: 0.1 },
  });
  for (const settings of [
    {},
    null,
    { enabled: 1 },
    { threshold: -61 },
    { ratio: 21 },
    { gain: "1,anull" },
    { detector: "peak" },
    { threshold: Number.NaN },
  ]) {
    expect(() => parseCommand(command(settings))).toThrow();
  }
});
