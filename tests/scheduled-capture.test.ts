import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { createRequire } from "node:module";
import { createEncoder } from "libopus-wasm";
import { createScheduledCapture } from "../src/server/scheduled-capture";

mock.module("opus-encdec/dist/libopus-decoder.wasm.min.wasm?url", () => ({
  default: createRequire(import.meta.url).resolve("opus-encdec/dist/libopus-decoder.wasm.min.wasm"),
}));
const { loadOpusDecoder } = await import("../src/client/session/live-opus");
afterEach(() => mock.restore());

type Chunk = { wire: "opus" | "pcm"; at: number; duration: number; data: Buffer };
function open(relaxed = false) {
  const errors: string[] = [],
    chunks: Chunk[] = [],
    source = createScheduledCapture((error) => errors.push(error), relaxed);
  source.subscribe((event) => void (event.type === "chunk" && chunks.push(event)));
  let sequence = 0,
    samplePosition = 0,
    generation = "first";
  return {
    errors,
    chunks,
    of: (wire: Chunk["wire"]) => chunks.filter((chunk) => chunk.wire === wire),
    skip: (frames: number) => void (samplePosition += frames),
    startAnew() {
      generation = "second";
      sequence = samplePosition = 0;
    },
    // A block of stereo: sound tells it at each µs since the capture began, for the left side (0) and the right.
    write(frames: number, sampleRate: number, sound: (us: number, side: number) => number) {
      const usAt = (position: number) => (position / sampleRate) * 1e6,
        from = samplePosition;
      samplePosition += frames;
      return source.write({
        generation,
        sequence: sequence++,
        samplePosition: from,
        capturedAtUs: Math.round(beganUs + usAt(from)),
        sampleRate,
        channels: 2,
        pcm: Float32Array.from({ length: frames * 2 }, (_, i) =>
          sound(usAt(from + (i >> 1)), i % 2),
        ),
      });
    },
  };
}
const beganUs = 5_000_000;
// Its encoder opens and answers within microtasks once the library is there.
await createEncoder();
const settled = () => Bun.sleep(0);

// The loudest sample's time by its chunk's stamp.
const loudestUs = (chunks: { at: number; left: ArrayLike<number> }[]) => {
  let most = 0,
    us = 0;
  for (const { at, left } of chunks)
    for (let i = 0; i < left.length; i++)
      if (left[i]! > most) {
        most = left[i]!;
        us = at + (i / 48_000) * 1e6;
      }
  return us;
};
const leftOf = (data: Buffer) =>
  Float32Array.from({ length: data.length / 4 }, (_, i) => data.readInt16LE(i * 4));

for (const sampleRate of [44_100, 48_000, 96_000])
  for (const relaxed of [false, true])
    test(`both wires tell when a sound was captured (${sampleRate} Hz${relaxed ? ", relaxed" : ""})`, async () => {
      const { write, of, errors } = open(relaxed),
        decoder = await loadOpusDecoder(),
        // A pulse of a third of a millisecond, anywhere in a block.
        pulseUs = 612_345,
        pulse = (us: number) => 0.8 * Math.exp(-(((us - pulseUs) / 150) ** 2));
      decoder.reset();
      for (let block = 0; block < sampleRate / 120; block++) write(120, sampleRate, pulse);
      await settled();
      expect(errors).toEqual([]);
      const pcm = of("pcm").map(({ at, data }) => ({ at, left: leftOf(data) })),
        opus = of("opus").map(({ at, data }) => ({ at, left: decoder.decode(data)[0]! }));
      // Within a sample of the wire and one of the capture.
      expect(Math.abs(loudestUs(pcm) - beganUs - pulseUs)).toBeLessThan(45);
      expect(Math.abs(loudestUs(opus) - beganUs - pulseUs)).toBeLessThan(45);
      expect(new Set(of("opus").map(({ duration }) => duration))).toEqual(
        new Set([relaxed ? 60_000 : 5_000]),
      );
    });

for (const sampleRate of [44_100, 48_000, 96_000])
  for (const relaxed of [false, true])
    test(`after a long hole neither wire has sound from before it (${sampleRate} Hz${relaxed ? ", relaxed" : ""})`, async () => {
      const { write, skip, of } = open(relaxed),
        decoder = await loadOpusDecoder(),
        block = sampleRate / 300,
        tone = (us: number) => 0.5 * Math.sin((2 * Math.PI * 800 * us) / 1e6),
        gapEndsUs = beganUs + (151 / 300 + 2) * 1e6;
      // It stops in the middle of a packet, and silence follows two seconds later.
      for (let i = 0; i < 151; i++) write(block, sampleRate, tone);
      await settled();
      skip(2 * sampleRate);
      for (let i = 0; i < 150; i++) write(block, sampleRate, () => 0);
      await settled();
      const loudest = (samples: ArrayLike<number>) => Math.max(...Array.from(samples, Math.abs)),
        isAfter = ({ at }: { at: number }) => at > beganUs + 1e6;
      const pcm = of("pcm").filter(isAfter),
        opus = of("opus").filter(isAfter);
      expect(Math.max(...pcm.map(({ data }) => loudest(leftOf(data))))).toBeLessThan(2);
      // The first packet begins with what the encoder looks ahead, and that's silence too.
      expect(Math.abs(opus[0]!.at - gapEndsUs)).toBeLessThan(8000);
      expect(Math.max(...opus.map(({ data }) => loudest(decoder.decode(data)[0]!)))).toBeLessThan(
        0.002,
      );
    });

test("a capture whose encoder fails ends alone", async () => {
  // The first of two breaks at its third packet, as a fault inside its WebAssembly does.
  const encoder = Object.getPrototypeOf(await createEncoder()),
    encode = encoder.encodeFloat;
  let first: unknown,
    packets = 0;
  spyOn(encoder, "encodeFloat").mockImplementation(function (this: unknown, sound: unknown) {
    first ??= this;
    if (this === first && ++packets === 3) throw new WebAssembly.RuntimeError("unreachable");
    return encode.call(this, sound);
  });
  // What's left of it can't be freed either.
  const free = encoder.free;
  spyOn(encoder, "free").mockImplementation(function (this: unknown) {
    if (this === first) throw new WebAssembly.RuntimeError("unreachable");
    free.call(this);
  });
  const broken = open(),
    whole = open();
  for (const { write } of [broken, whole])
    for (let block = 0; block < 10; block++) expect(write(240, 48_000, () => 0.5)).toBe(true);
  await settled();
  expect(broken.errors).toEqual(["unreachable"]);
  expect(broken.of("opus")).toHaveLength(2);
  expect(broken.write(240, 48_000, () => 0.5)).toBe(false);
  expect(whole.errors).toEqual([]);
  expect(whole.of("opus")).toHaveLength(10);
});

// The steps in a wire's times over 1 ms, in ms.
const steps = (chunks: Chunk[]) =>
  chunks.slice(1).flatMap(({ at }, i) => {
    const step = (at - chunks[i]!.at - chunks[i]!.duration) / 1000;
    return Math.abs(step) > 1 ? [Math.round(step)] : [];
  });
for (const [holeMs, relaxed] of [120, 250, 500, 510, 900].flatMap((ms) => [
  [ms, false] as const,
  [ms, true] as const,
]))
  test(`a hole of ${holeMs} ms in a ${relaxed ? "relaxed" : "Live"} capture`, async () => {
    const { write, skip, of } = open(relaxed);
    for (let block = 0; block < 203; block++) write(480, 48_000, () => 0.1);
    skip(holeMs * 48);
    for (let block = 0; block < 100; block++) write(480, 48_000, () => 0.1);
    await settled();
    for (const wire of ["pcm", "opus"] as const) {
      const found = steps(of(wire));
      // A group's player doesn't follow a step of less than 200 ms: it would play the rest too early.
      if (relaxed && holeMs <= 500) expect(found).toEqual([]);
      else {
        expect(found).toHaveLength(1);
        // What isn't silence of a tenth of a second is left out, and what of it didn't fill a chunk.
        expect(found[0]).toBeWithin(holeMs - 100 - 5, holeMs - 100 + (relaxed ? 101 : 6));
        if (relaxed) expect(found[0]).toBeGreaterThan(200);
      }
    }
  });

test("after a hole a packet begins with the sound that follows it, also where Core reads both sides at once", async () => {
  const { write, skip, of } = open();
  // Three quarters of a packet are there when it begins.
  write(180, 48_000, () => 0.1);
  skip(96_000);
  write(240, 48_000, () => 0.1);
  await settled();
  expect(of("opus").at(-1)!.at).toBe(beganUs + ((180 + 96_000) / 48_000) * 1e6 - 2500);
});

for (const relaxed of [false, true])
  test(`each side of the sound comes out as it went in, at the whole bitrate${relaxed ? ", relaxed" : ""}`, async () => {
    // Dull noise, another one on each side: an encoder short of bits runs them together.
    const dull = [0, 0],
      dullest = [0, 0],
      sound: number[] = [],
      noise = (_us: number, side: number) => {
        dull[side]! += 0.1 * (Math.random() - 0.5 - dull[side]!);
        dullest[side]! += 0.02 * (dull[side]! - dullest[side]!);
        return sound[sound.push(dull[side]! - dullest[side]!) - 1]!;
      };
    const { write, of } = open(relaxed),
      decoder = await loadOpusDecoder();
    decoder.reset();
    for (let block = 0; block < 400; block++) write(120, 48_000, noise);
    await settled();
    const packets = of("opus"),
      heard = packets.map(({ data }) => decoder.decode(data)),
      // What the encoder looks ahead.
      behind = ((beganUs - packets[0]!.at) / 1e6) * 48_000,
      frames = heard[0]![0]!.length;
    const db = [0, 1].map((side) => {
      let whole = 0,
        wrong = 0;
      for (let i = 4800; i < heard.length * frames - behind; i++) {
        const at = i + behind,
          got = heard[Math.floor(at / frames)]![side]![at % frames]!,
          due = sound[2 * i + side]!;
        whole += due ** 2;
        wrong += (got - due) ** 2;
      }
      return 10 * Math.log10(whole / wrong);
    });
    const kbps =
      (packets.reduce((sum, { data }) => sum + data.length, 0) * 8) /
      (packets.length * (relaxed ? 60 : 5));
    // 17 with the bits it has, 8 where the sides run together.
    expect(Math.min(...db)).toBeGreaterThan(13);
    expect(kbps).toBeWithin(280, 340);
  });

test("Live's PCM leaves before the Opus of the same blocks is made", async () => {
  const { write, chunks } = open();
  for (let block = 0; block < 4; block++) write(120, 48_000, () => 0.1);
  await settled();
  expect(chunks.map(({ wire }) => wire)).toEqual(["pcm", "opus", "opus"]);
});

for (const relaxed of [false, true])
  test(`a capture that starts anew has nothing of the last one${relaxed ? ", relaxed" : ""}`, async () => {
    const { write, startAnew, chunks } = open(relaxed),
      decoder = await loadOpusDecoder();
    decoder.reset();
    // Its last blocks still wait, and begin a packet.
    for (let block = 0; block < 3; block++) write(120, 48_000, () => 0.5);
    startAnew();
    for (let block = 0; block < 80; block++) write(120, 48_000, () => 0);
    await settled();
    expect(Math.min(...chunks.map(({ at }) => at))).toBeWithin(beganUs - 6600, beganUs);
    for (const { wire, data } of chunks)
      expect(
        Math.max(...(wire === "pcm" ? leftOf(data) : decoder.decode(data)[0]!).map(Math.abs)),
      ).toBeLessThan(0.002);
  });
