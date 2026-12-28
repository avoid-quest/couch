import { expect, test } from "bun:test";
import { AudioScheduler } from "@sendspin/sendspin-js";
import { sendspinVolume } from "../src/shared/volume";

// What the official Sendspin player plays a volume at, with its own code.
const sdkGain = (volume: number) => {
  const gainNode = { gain: { value: Number.NaN } };
  const scheduler = { gainNode, stateManager: { volume, muted: false }, useHardwareVolume: false };
  AudioScheduler.prototype.updateVolume.call(scheduler as unknown as AudioScheduler);
  return gainNode.gain.value;
};
const dB = (gain: number, wanted: number) => Math.abs(20 * Math.log10(gain / wanted));

// A lone Device plays volume v at gain v/100. The player takes whole numbers, which cost at most 0.3 dB from 10 up.
test("a speaker in a group plays a volume as loud as a lone Device does", () => {
  expect(sdkGain(sendspinVolume(0))).toBe(0);
  for (let volume = 10; volume <= 100; volume++)
    expect(dB(sdkGain(sendspinVolume(volume)), volume / 100)).toBeLessThan(0.3);
  for (let volume = 1; volume < 10; volume++)
    expect(dB(sdkGain(sendspinVolume(volume)), volume / 100)).toBeLessThan(1);
});
