import { expect, spyOn, test } from "bun:test";
import { addStats, noStats } from "@avoid.quest/media/sync";
import * as hiding from "../src/client/session/live-hider";
import { createLiveSources } from "../src/client/session/live-sources";

const { createLiveHider } = hiding;
const ms = 48;
const chunkFrames = 5 * ms;
const quantum = 128;
// Two notes, so that a place that fits is a matter of milliseconds. Its steps are far smaller than a click.
const note = (frame: number) =>
  0.3 * Math.sin((2 * Math.PI * 440 * frame) / 48_000) +
  0.2 * Math.sin((2 * Math.PI * 659 * frame) / 48_000);
const chunkAt = (frame: number, length = chunkFrames) => ({
  frame,
  stampUs: 0,
  // The right side is the left one turned over, at half its level.
  channels: [1, -0.5].map((level) =>
    Float32Array.from({ length }, (_, i) => level * note(frame + i)),
  ),
});
// When each chunk of a connection arrives, `lateMs` after its last frame was captured, and never before the one ahead.
const arrivals = (count: number, lateMs: (index: number) => number, length = chunkFrames) => {
  let last = 0;
  return Array.from({ length: count }, (_, index) => {
    last = Math.max(last, (index + 1) * length + lateMs(index) * ms);
    return { frame: index * length, at: last, length };
  });
};
// Plays them as a worklet does, on a clock that reads `ahead` frames more than the capture's. `delays` is in ms after the
// capture.
function play(
  chunks: { frame: number; at: number; length?: number }[],
  ahead = 0,
  callback = quantum,
) {
  const hider = createLiveHider(callback),
    length = Math.floor((chunks.at(-1)!.frame + chunkFrames) / quantum) * quantum,
    sound = new Float32Array(length),
    right = new Float32Array(length),
    delays: number[] = [],
    stats = noStats(),
    queue = [...chunks];
  for (let now = 0; now < length; now += quantum) {
    while (queue.length && queue[0]!.at <= now) {
      const { frame, length } = queue.shift()!;
      hider.push(chunkAt(frame, length), now + ahead);
    }
    hider.render(
      now + ahead,
      [sound, right].map((side) => side.subarray(now, now + quantum)),
    );
    delays.push((hider.delay(now + quantum + ahead) - ahead) / ms);
    addStats(stats, hider.takeStats());
  }
  return {
    sound,
    right,
    stats,
    delayAt: (second: number) => delays[Math.floor((second * 48_000) / quantum)]!,
  };
}
// The stretches of silence after its first sound (ms).
const silences = (sound: Float32Array) => {
  const found: number[] = [];
  let since = -1;
  for (let i = sound.findIndex((sample) => sample !== 0); i < sound.length; i++) {
    if (sound[i] === 0) since = since < 0 ? i : since;
    else if (since >= 0) {
      if (i - since > ms) found.push((i - since) / ms);
      since = -1;
    }
  }
  return found;
};
// The sharpest bend in it: a click is one many times the notes' own.
const bend = (sound: ArrayLike<number>, from = 0, to = sound.length) => {
  let most = 0;
  for (let i = from + 2; i < to; i++)
    most = Math.max(most, Math.abs(sound[i]! - 2 * sound[i - 1]! + sound[i - 2]!));
  return most;
};
const notesBend = bend(Array.from({ length: 48_000 }, (_, i) => note(i)));
// How much later than its capture the notes play at a frame (ms), by the best match.
const delayOf = (sound: Float32Array, from: number) => {
  let best = Infinity,
    delay = 0;
  for (let d = 0; d < 120 * ms; d++) {
    let off = 0;
    for (let i = 0; i < 480 && off < best; i += 4)
      off += (sound[from + i]! - note(from + i - d)) ** 2;
    if (off < best) [best, delay] = [off, d];
  }
  return delay / ms;
};
// What's repeated for too long dies away over this long.
const fadeMs = 120;
// Nothing comes for so long from 3 seconds on, then all at once.
const stalled = (stallMs: number) => (index: number) =>
  Math.max(0.3, index < 600 ? 0 : stallMs - (index - 600) * 5);

test("Live plays 7 ms after its chunks on a cable, wherever its output's clock stands", () => {
  for (const ahead of [0, 7_654_321]) {
    const { sound, stats, delayAt } = play(
      arrivals(2000, () => 0.3),
      ahead,
    );
    expect(silences(sound)).toEqual([]);
    expect(stats.lost).toBe(0);
    // A chunk is 5 ms long.
    for (const second of [1, 5, 9]) expect(delayAt(second)).toBeWithin(12, 15);
  }
});

test("a chunk that comes 25 ms late is hidden, and the delay it took goes again within seconds", () => {
  const { sound, stats, delayAt } = play(arrivals(2000, (index) => (index === 600 ? 25 : 0.3)));
  expect(silences(sound)).toEqual([]);
  expect(stats.lost).toBe(0);
  const before = delayAt(2.9);
  // It went back by more, and has left some of that out again.
  expect(delayAt(3.1) - before).toBeWithin(13, 40);
  // As it isn't waited for, that's under way at once.
  expect(delayAt(4.5) - before).toBeLessThan(15);
  // 0.5 % faster: 5 ms a second.
  expect(delayAt(3.5) - delayAt(4.5)).toBeWithin(4, 6);
  expect(delayAt(8) - before).toBeWithin(-1, 2);
});

test("a page that stands still twice in a row, as it collects its garbage, isn't waited for", () => {
  // For 40 ms, and 30 ms after that for 30 more.
  const stands = [
      [600, 40],
      [614, 30],
    ] as const,
    lateMs = (index: number) =>
      Math.max(
        0.3,
        ...stands.map(([from, late]) => (index < from ? 0 : late - (index - from) * 5)),
      ),
    { sound, stats, delayAt } = play(arrivals(2000, lateMs)),
    before = delayAt(2.9);
  expect(silences(sound)).toEqual([]);
  expect(stats.lost).toBe(0);
  // The delay it took goes again at once, as after one stall.
  expect(delayAt(4.5) - before).toBeLessThan(15);
  // Half a second later a third one tells that they keep coming.
  const third = play(
    arrivals(2000, (index) => Math.max(lateMs(index), index < 700 ? 0 : 30 - (index - 700) * 5)),
  );
  expect(third.delayAt(5) - before).toBeWithin(20, 40);
});

test("chunks that keep coming 30 ms late are waited for, not hidden again and again", () => {
  for (const everyMs of [80, 200])
    for (const chunkMs of [5, 10]) {
      const every = everyMs / chunkMs,
        { sound, delayAt } = play(
          arrivals(16_000 / chunkMs, (i) => (i % every === every - 1 ? 30 : 0.3), chunkMs * ms),
        );
      expect(silences(sound)).toEqual([]);
      // 30 ms, those of the chunk itself and 5 to spare.
      for (const second of [5, 10, 15])
        expect(delayAt(second)).toBeWithin(33 + chunkMs, 40 + chunkMs);
    }
});

test("an output whose clock runs faster than the capture's plays a little slower, and repeats nothing", () => {
  // 10 ms in 20 seconds.
  const { delayAt } = play(arrivals(4000, (index) => 0.3 + index * 0.0025));
  for (let second = 1; second < 19.8; second += 0.1)
    expect(Math.abs(delayAt(second + 0.1) - delayAt(second))).toBeLessThan(1);
});

test("a stall too long to hide falls silent once, and it goes on where it was", () => {
  const { sound, stats, delayAt } = play(arrivals(2000, (index) => (index === 600 ? 400 : 0.3)));
  const [silence, ...others] = silences(sound);
  // 400 ms less what it had in hand, what it hid and what died away.
  expect(silence).toBeWithin(300 - fadeMs, 385 - fadeMs);
  expect(others).toEqual([]);
  expect(stats.lost).toBe(1);
  expect(delayAt(9)).toBeWithin(12, 17);
});

test("what's repeated for too long dies away evenly", () => {
  const { sound } = play(arrivals(1200, stalled(400))),
    level = (at: number) =>
      Math.sqrt(sound.subarray(at - 240, at + 240).reduce((sum, sample) => sum + sample ** 2, 0)),
    silentAt = sound.findIndex((_, i) => i > 3 * 48_000 && !sound[i - 1] && !sound[i]) - 1;
  for (const share of [0.2, 0.4, 0.6, 0.8])
    expect(level(silentAt - share * fadeMs * ms) / level(2 * 48_000)).toBeCloseTo(share, 0.8);
  // It had some 12 ms in hand and hid 40 to 80.
  expect(silentAt / ms - 3000 - fadeMs).toBeWithin(50, 95);
});

test("the next sound takes the place of what dies away, at once and without a click", () => {
  // From when that has just begun to its last few ms.
  for (let stallMs = 85; stallMs < 80 + fadeMs; stallMs += 10) {
    const { sound, stats } = play(arrivals(1200, stalled(stallMs))),
      cameAt = (3005 + stallMs) * ms;
    expect(silences(sound)).toEqual([]);
    expect(stats.lost).toBe(1);
    expect(delayOf(sound, cameAt + 10 * ms)).toBeCloseTo(delayOf(sound, cameAt + 200 * ms), 0);
    expect(bend(sound)).toBeLessThan(2 * notesBend);
  }
});

test("after a stall, however long, it's back at its delay with the last of what was held", () => {
  for (const [stallMs, spreadMs] of [
    [300, 300],
    [1000, 50],
    [5000, 300],
  ] as const) {
    const held = (stallMs + spreadMs) / 5,
      lateMs = (index: number) =>
        Math.max(0.3, index < 600 ? 0 : stallMs * (1 - (index - 600) / held)),
      { sound, delayAt } = play(arrivals(2400, lateMs)),
      isBack = 3 + (stallMs + spreadMs) / 1000;
    expect(silences(sound)).toHaveLength(1);
    for (const later of [0.05, 0.3, 1, 2])
      expect(delayAt(isBack + later) - delayAt(2.9)).toBeWithin(-1, 10);
  }
});

test("with nearly 90 ms in hand already it hides no stall, as it would fall further behind", () => {
  // In hand 80 ms and what it has to spare, for the chunks that come that late.
  const { sound } = play(
    arrivals(1600, (index) => (index === 1200 ? 400 : index % 40 === 39 ? 80 : 0.3)),
  );
  // Once it knows them.
  const [silence, ...others] = silences(sound.subarray(3 * 48_000));
  expect(silence).toBeWithin(300 - fadeMs, 330 - fadeMs);
  expect(others).toEqual([]);
});

test("a stall right after the first sound repeats only that sound, not what was there before it", () => {
  for (const before of [false, true])
    for (const soundMs of [60, 80, 150]) {
      const hider = createLiveHider(),
        begin = 48_000,
        sound = new Float32Array(500 * ms);
      if (before) {
        // Another stream, far louder, up to where this one begins.
        const channels = [0, 1].map(() => new Float32Array(chunkFrames).fill(0.9));
        for (let frame = 0; frame < begin; frame += chunkFrames)
          hider.push({ frame, stampUs: 0, channels }, frame + chunkFrames);
        hider.reset();
      }
      for (let at = 0; at < sound.length; at += ms) {
        const frame = at - chunkFrames;
        if (frame >= 0 && frame < soundMs * ms && frame % chunkFrames === 0)
          hider.push(chunkAt(begin + frame), begin + at);
        hider.render(begin + at, [sound.subarray(at, at + ms)]);
      }
      expect(silences(sound)).toEqual([]);
      expect(bend(sound)).toBeLessThan(2 * notesBend);
      expect(sound.every((sample) => Math.abs(sample) < 0.51)).toBe(true);
      // It hid 40 ms at least, and died away over all of the rest.
      expect(sound.findLastIndex((sample) => sample !== 0) / ms).toBeWithin(
        soundMs + 40 + fadeMs,
        soundMs + 90 + fadeMs,
      );
    }
});

test("a stream that stalls in its first tenth of a second makes no click as what the stall held trickles in", () => {
  const half = chunkFrames / 2;
  for (let soundMs = 55; soundMs <= 115; soundMs += 10)
    for (let untilMs = 200; untilMs <= 320; untilMs += 24) {
      const hider = createLiveHider(),
        sound = new Float32Array(600 * ms);
      let sent = 0,
        nextAt = 0;
      for (let now = 0; now + quantum <= sound.length; now += quantum) {
        while (sent + half <= now && nextAt <= now) {
          if (sent + half > soundMs * ms && now < untilMs * ms) break;
          hider.push(
            {
              frame: sent,
              stampUs: 0,
              channels: [Float32Array.from({ length: half }, (_, i) => note(sent + i))],
            },
            now,
          );
          sent += half;
          // Less than a millisecond apart, once they come again.
          if (now >= untilMs * ms) nextAt = Math.max(nextAt, now - quantum) + 0.8 * ms;
        }
        hider.render(now, [sound.subarray(now, now + quantum)]);
      }
      expect(bend(sound)).toBeLessThan(2 * notesBend);
    }
});

test("a second long stall within two seconds isn't waited for either", () => {
  const lateMs = (index: number) =>
      Math.max(0.3, ...[600, 800].map((from) => (index < from ? 0 : 300 - (index - from) * 5))),
    { delayAt } = play(arrivals(1400, lateMs));
  for (const second of [4.5, 5, 6]) expect(delayAt(second) - delayAt(2.9)).toBeWithin(-1, 10);
});

test("air that always brings its sound in bursts is waited for, from the first sound on or once it begins", () => {
  // A Wi-Fi beacon comes each 102.4 ms, a phone that saves power listens to every other one or so.
  for (const everyMs of [97, 102.4, 150, 250])
    for (const from of [0, 400]) {
      const lateMs = (index: number) => {
          const at = (index + 1) * 5;
          return index < from ? 0.3 : Math.ceil(at / everyMs) * everyMs - at + 0.3;
        },
        { sound, stats } = play(arrivals(1600, lateMs));
      expect(sound.findIndex((sample) => sample !== 0) / ms).toBeLessThan(700);
      // Three bursts teach it.
      expect(silences(sound.subarray((from * 5 + 4 * everyMs) * ms))).toEqual([]);
      expect(stats.lost).toBeLessThan(5);
      expect(bend(sound)).toBeLessThan(2 * notesBend);
    }
});

test("bursts that aren't regular are waited for too", () => {
  // Each comes up to 30 ms later than its turn.
  let seed = 1;
  const more = Array.from(
    { length: 200 },
    () => ((seed = (seed * 48_271) % 2_147_483_647) % 300) / 10,
  );
  for (const everyMs of [150, 200, 300]) {
    const { sound } = play(
      arrivals(4000, (index) => {
        const at = (index + 1) * 5,
          burst = Math.ceil(at / everyMs);
        return burst * everyMs - at + more[burst]!;
      }),
    );
    // A second teaches it.
    const silent = silences(sound.subarray(2 * 48_000)).reduce((sum, length) => sum + length, 0);
    expect(silent).toBeLessThan(50);
  }
});

test("once such air is calm again a stall isn't waited for", () => {
  // Bursts for 3 seconds, calm for 4, then two stalls within two seconds.
  const lateMs = (index: number) =>
      index < 600
        ? 250 - (((index + 1) * 5) % 250) + 0.3
        : Math.max(
            0.3,
            ...[1400, 1600].map((from) => (index < from ? 0 : 200 - (index - from) * 5)),
          ),
    { delayAt } = play(arrivals(2200, lateMs));
  for (const second of [8.6, 9, 10]) expect(delayAt(second) - delayAt(6.9)).toBeWithin(-2, 10);
});

test("chunks that all come at once before its first sound don't delay it", () => {
  const { delayAt } = play(arrivals(800, (index) => Math.max(0.3, 300 - index * 5)));
  for (const second of [0.6, 1, 2, 3]) expect(delayAt(second)).toBeWithin(12, 18);
});

test("an output that stood still goes on with the newest sound, not with what it missed", () => {
  for (const stoodMs of [80, 465, 1000]) {
    // Chunks went on coming meanwhile: from then on they're that much sooner by its clock.
    const { sound, delayAt } = play(
      arrivals(2000, (index) => 0.3 - Math.min(stoodMs, Math.max(0, index - 600) * 5)),
    );
    expect(bend(sound)).toBeLessThan(2 * notesBend);
    expect(delayAt(3.2) + stoodMs).toBeWithin(5, 97);
    expect(delayAt(8) + stoodMs).toBeWithin(12, 17);
  }
});

test("what Core left out is silence, after what's in hand, and what follows plays when it's due", () => {
  for (const missingMs of [5, 100]) {
    // Where the notes are loud.
    const from = 144_240,
      chunks = arrivals(2000, (index) => (index % 40 === 39 ? 30 : 0.3)).filter(
        ({ frame }) => frame < from || frame >= from + missingMs * ms,
      ),
      { sound, stats, delayAt } = play(chunks),
      [silence, ...others] = silences(sound);
    expect(bend(sound)).toBeLessThan(0.04);
    // What it hides and what dies away takes most of 100 ms, and the edges take 2.
    expect(silence).toBeWithin(2, missingMs === 5 ? 6 : 40);
    expect(others).toEqual([]);
    expect(stats.lost).toBe(0);
    expect(delayAt(4) - delayAt(2.9)).toBeWithin(-3, 3);
  }
});

test("nothing clicks as it goes back, speeds up, leaves sound out, falls silent and comes back", () => {
  const lateMs = (index: number) =>
    index === 1500 ? 300 : index % 97 === 0 ? 28 : index % 41 === 0 ? 12 : 0.3;
  const { sound, right, stats } = play(arrivals(3000, lateMs));
  expect(stats.lost).toBe(1);
  expect(bend(sound)).toBeLessThan(2 * notesBend);
  expect(right.every((sample, i) => Math.abs(sample + sound[i]! / 2) < 1e-4)).toBe(true);
});

test("a chunk that comes while the way back blends in is played as if it had never gone back", () => {
  // 5 ms late, by cable: from 5.25 ms on it's hidden, wherever the output's callbacks fall. Before that nothing is later.
  for (let late = 600; late < 608; late++)
    for (let lateMs = 3; lateMs <= 5; lateMs += 0.25) {
      const { sound, delayAt } = play(
          arrivals(800, (index) => (index === late ? lateMs : 0.3)),
          0,
          Infinity,
        ),
        due = ((late + 1) * chunkFrames) / 48_000;
      expect(Math.abs(delayAt(due + 0.1) - delayAt(due - 0.01))).toBeLessThan(0.5);
      expect(bend(sound, 24_000)).toBeLessThan(2 * notesBend);
    }
}, 20_000);

test("a worklet goes back only where the sound ends before its next callback, which may bring the next chunk", () => {
  // Noise, which no stretch of it fits. Chunks of 2.5 ms, one of them late, and every place a callback may begin at.
  const length = 120,
    late = 400,
    noise = Float32Array.from(
      { length: (late + 2) * length },
      (_, i) => Math.sin(i * i * 12.9898) / 2,
    );
  for (const callback of [quantum, Infinity]) {
    let strays = 0;
    for (let begins = 0; begins < quantum; begins += 3) {
      const hider = createLiveHider(callback),
        out = [new Float32Array(quantum), new Float32Array(quantum)];
      let next = 0;
      for (let now = begins; next * length < noise.length; now += quantum) {
        for (; (next + 1) * length + (next === late ? 300 : 14) <= now; next++) {
          const side = noise.subarray(next * length, (next + 1) * length);
          hider.push({ frame: next * length, stampUs: 0, channels: [side, side] }, now);
        }
        if (next > late) break;
        // It may play between two frames.
        const place = now - hider.delay(now),
          at = Math.floor(place),
          part = place - at,
          heard = (i: number) => noise[at + i]! * (1 - part) + (noise[at + i + 1] ?? 0) * part;
        hider.render(now, out);
        if (next < late - 20) continue;
        if (next * length - place < quantum) break;
        strays += out[0]!.some((sample, i) => Math.abs(sample - heard(i)) > 1e-6) ? 1 : 0;
      }
    }
    // A page plans ahead: there a chunk may still come while it goes back, and turns that round.
    if (callback === quantum) expect(strays).toBe(0);
    else expect(strays).toBeGreaterThan(10);
  }
});

test("it leaves nothing out while a way back that turned round still blends out", () => {
  // Nothing fits in noise: with far too much in hand it looks every 50 ms, and after half a second it takes any stretch.
  const hider = createLiveHider(),
    noise = new Float32Array(5 * 48_000);
  for (let i = 0, seed = 1; i < noise.length; i++) {
    seed = (seed * 48_271) % 2_147_483_647;
    noise[i] = 0.6 * (seed / 2_147_483_647 - 0.5);
  }
  let now = 0,
    sent = 0;
  // The first two seconds they come every 40 ms.
  const take = () => {
    const to = now < 96_000 ? now - (now % (40 * ms)) : now;
    for (; (sent + 1) * chunkFrames <= to; sent++) {
      const frame = sent * chunkFrames,
        sound = noise.subarray(frame, frame + chunkFrames);
      hider.push({ frame, stampUs: 0, channels: [sound, sound] }, now);
    }
  };
  const go = (frames = ms) => {
    hider.render(now, [new Float32Array(frames)]);
    now += frames;
  };
  while (now < 96_000 || hider.save().since < 0) {
    take();
    go();
  }
  // Then none come, so that the sound runs out just after it would have taken one.
  const { since } = hider.save();
  while (now - since <= 500 * ms || hider.left + now - hider.save().lookedAt < 52 * ms) {
    take();
    go();
  }
  while (!hider.save().change) go();
  take();
  let { change } = hider.save();
  expect(change).toBeGreaterThan(1);
  while (change) {
    go(1);
    expect(hider.save().change).toBe(--change);
  }
});

test("an output that stood still while the way back blended in comes back with the new sound alone", () => {
  const hider = createLiveHider(),
    sound = new Float32Array(ms);
  let now = 0,
    sent = 0;
  const go = (comes: boolean) => {
    while (comes && (sent + 1) * chunkFrames <= now) hider.push(chunkAt(sent++ * chunkFrames), now);
    hider.render(now, [sound]);
    now += ms;
  };
  while (now < 48_000) go(true);
  while (!hider.save().change) go(false);
  hider.stopped();
  while (hider.save().isSilent) go(true);
  // It comes in over 5 ms.
  const from = now - hider.delay(now) - ms;
  for (const [i, sample] of sound.entries())
    expect(sample).toBeCloseTo((note(from + i) * (i + 1)) / (5 * ms), 4);
});

test("a chunk that comes just as what's repeated starts to die away is played, though it needs more delay now", () => {
  const hider = createLiveHider(),
    sound = new Float32Array(ms);
  let now = 0,
    sent = 0,
    late = 0;
  const go = (comes: boolean) => {
    while (comes && (sent + 1) * chunkFrames + late <= now)
      hider.push(chunkAt(sent++ * chunkFrames), now);
    hider.render(now, [sound]);
    now += ms;
  };
  while (now < 48_000) go(true);
  while (!hider.save().isDying) go(false);
  // From here on they all come as late as this one.
  late = now - (sent + 1) * chunkFrames;
  while (now < 96_000) {
    go(true);
    expect(hider.save().gain).toBeGreaterThan(0.95);
  }
});

test("what Core left out just as what's repeated starts to die away makes no click", () => {
  const hider = createLiveHider(),
    sound = new Float32Array(1500 * ms);
  let now = 0,
    sent = 0;
  const go = (comes: boolean) => {
    while (comes && (sent + 1) * chunkFrames <= now) hider.push(chunkAt(sent++ * chunkFrames), now);
    hider.render(now, [sound.subarray(now, now + ms)]);
    now += ms;
  };
  while (now < 48_000) go(true);
  while (!hider.save().isDying) go(false);
  // The way back still blends in, and the chunks from now on follow what was left out.
  expect(hider.save().change).toBeGreaterThan(0);
  sent = Math.floor(now / chunkFrames) - 1;
  while (now < sound.length) go(true);
  expect(bend(sound)).toBeLessThan(0.04);
});

test("what Core left out in a stall that dies away makes no click, though what follows is late too", () => {
  // How long it has died away by then.
  for (let diesMs = 30; diesMs <= 90; diesMs += 20) {
    const hider = createLiveHider(),
      sound = new Float32Array(1300 * ms);
    let now = 0,
      sent = 0;
    const go = (until: number) => {
      while (sent + chunkFrames <= until) {
        hider.push(chunkAt(sent), now);
        sent += chunkFrames;
      }
      hider.render(now, [sound.subarray(now, now + ms)]);
      now += ms;
    };
    while (now < 48_000) go(now);
    while (!hider.save().isDying) go(0);
    for (let i = 0; i < diesMs; i++) go(0);
    // One chunk of what the stall held, 30 ms after what's there, and only then the rest.
    sent += 30 * ms;
    go(sent + chunkFrames);
    for (let i = 0; i < 5; i++) go(0);
    while (now < sound.length) go(now);
    expect(bend(sound)).toBeLessThan(4 * notesBend);
  }
});

test("after what died away it goes on no sooner than where the sound ran out, though chunks come later now", () => {
  let returns = 0;
  for (const isHeldUp of [false, true])
    for (let stallMs = 75; stallMs < 100; stallMs++) {
      const hider = createLiveHider(),
        sound = new Float32Array(ms),
        queue = arrivals(400, (index) =>
          index % 40 === 39 ? 70 : index < 300 ? 0.3 : Math.max(3, stallMs - (index - 300) * 5),
        );
      let ranOutAt = -1;
      for (let now = 0; now < 1900 * ms; now += ms) {
        while (queue.length && queue[0]!.at <= now) hider.push(chunkAt(queue.shift()!.frame), now);
        // A page that's held up plays on to the end of its plan, and is silent from there on.
        if (isHeldUp && hider.save().isDying) hider.stopped();
        hider.render(now, [sound]);
        const place = hider.save();
        if (place.isDying) ranOutAt = place.dryAt;
        else if (ranOutAt >= 0) {
          expect(place.next - (place.isSilent ? 0 : ms)).toBeGreaterThanOrEqual(ranOutAt - 1);
          if (place.isSilent) continue;
          returns++;
          ranOutAt = -1;
        }
      }
    }
  expect(returns).toBeGreaterThan(20);
});

test("a sound that runs out again just as it comes back from what dies away makes no click", () => {
  // How much of it there is when it comes back, from too little to enough.
  for (let more = 0; more < 10 * ms; more += ms / 4) {
    const hider = createLiveHider(),
      sound = new Float32Array(1200 * ms);
    let now = 0,
      sent = 0;
    const send = (until: number) => {
      const { channels } = chunkAt(sent);
      hider.push(
        {
          frame: sent,
          stampUs: 0,
          channels: channels.map((side) => side.subarray(0, until - sent)),
        },
        now,
      );
      sent = until;
    };
    const go = () => {
      hider.render(now, [sound.subarray(now, now + ms)]);
      now += ms;
    };
    while (now < 48_000) {
      while (sent + chunkFrames <= now) send(sent + chunkFrames);
      go();
    }
    while (!hider.save().isDying || hider.save().change) go();
    // Nothing is loud here, so one of the nearest stretches will do.
    expect(hider.save().stretch).toBeLessThan(210 * ms);
    // It needs 7 ms at least.
    const until = now - 7 * ms + more;
    while (sent < until) send(Math.min(sent + chunkFrames, until));
    while (now < sound.length) go();
    expect(bend(sound)).toBeLessThan(2 * notesBend);
  }
});

test("a hit isn't heard again where a long stall dies away", () => {
  // Also one that's the other way round on the right, which both sides' sum doesn't show, a very short one, and one in the
  // long chunks another device may share its sound in.
  for (const [right, hitMs, size] of [
    [1, 20, chunkFrames],
    [-1, 20, chunkFrames],
    [1, 5, chunkFrames],
    [1, 20, 20 * ms],
  ] as const)
    for (let agoMs = 75; agoMs < 240; agoMs += 11) {
      const hider = createLiveHider(),
        stall = 48_000,
        sound = new Float32Array(stall + 400 * ms),
        hit = stall - agoMs * ms;
      // The stream before was louder, which no longer counts.
      hider.push(
        {
          frame: 2 * stall,
          stampUs: 0,
          channels: [1, 1].map((loud) => new Float32Array(64_000).fill(loud)),
        },
        0,
      );
      hider.reset();
      for (let now = 0; now < sound.length; now += ms) {
        const frame = now - size;
        if (frame >= 0 && frame % size === 0 && now <= stall)
          hider.push(
            {
              frame,
              stampUs: 0,
              // Five times as loud as the rest. The short one is noise that's gone at once.
              channels: [1, right].map((side) =>
                Float32Array.from({ length: size }, (_, i) => {
                  const at = frame + i - hit,
                    noise =
                      ((Math.sin(at * 82.03) * 43_758.5) % 1) * Math.exp((-3 * at) / (hitMs * ms)),
                    loud = hitMs === 5 ? 0.5 * noise : 0.8 * note(frame + i);
                  return 0.2 * note(frame + i) + (at >= 0 && at < hitMs * ms ? loud * side : 0);
                }),
              ),
            },
            now,
          );
        hider.render(now, [sound.subarray(now, now + ms)]);
      }
      expect(sound.subarray(stall + 20 * ms).every((sample) => Math.abs(sample) < 0.15)).toBe(true);
    }
});

test("where nothing fits, it goes back without a click: the sound it leaves fades into the one it repeats", () => {
  // The last chunk before the stall is a high note, which nothing before it is like.
  const hider = createLiveHider(),
    high = (frame: number) => 0.3 * Math.sin((2 * Math.PI * 3000 * frame) / 48_000),
    stall = 200 * chunkFrames,
    sound = new Float32Array(stall + 20 * ms);
  for (let now = 0; now < sound.length; now += ms) {
    const frame = now - chunkFrames;
    if (frame >= 0 && frame % chunkFrames === 0 && now <= stall) {
      const chunk = chunkAt(frame);
      if (now === stall)
        chunk.channels.forEach((channel, side) =>
          channel.forEach((_, i) => (channel[i] = (side ? -0.5 : 1) * high(frame + i))),
        );
      hider.push(chunk, now);
    }
    hider.render(now, [sound.subarray(now, now + ms)]);
  }
  // From within the high note on.
  const from = stall + 10 * ms;
  expect(bend(sound, from)).toBeLessThan(
    1.1 * bend(Array.from({ length: 480 }, (_, i) => high(i))),
  );
});

test("it goes back to where the sound that blends fits, not only the sound before that", () => {
  // Hits of a bass every 17 ms, and a quiet note that fits everywhere but there. The last hit comes 1 ms before the sound
  // runs out, when the blend has begun.
  const hider = createLiveHider(),
    ends = 200 * chunkFrames,
    every = 17 * ms,
    sound = (frame: number) => {
      const since = (((frame - ends + ms) % every) + every) % every;
      return (
        0.02 * Math.sin((2 * Math.PI * 440 * frame) / 48_000) +
        0.5 * Math.sin((2 * Math.PI * 300 * since) / 48_000) * Math.exp(-since / (1.5 * ms))
      );
    };
  let now = 0;
  while (!hider.save().change) {
    const frame = now - chunkFrames;
    if (frame >= 0 && frame < ends && frame % chunkFrames === 0) {
      const channel = Float32Array.from({ length: chunkFrames }, (_, i) => sound(frame + i));
      hider.push({ frame, stampUs: 0, channels: [channel, channel] }, now);
    }
    hider.render(now, [new Float32Array(ms)]);
    now += ms;
  }
  expect(now).toBeGreaterThan(ends);
  expect(-hider.save().leaves).toBeWithin(every - 2, every + 3);
});

test("a stream that starts anew counts none of the last one's silences", () => {
  const hider = createLiveHider(),
    // One stall of 200 ms, and a second of calm.
    chunks = arrivals(400, (index) => Math.max(0.3, index < 200 ? 0 : 200 - (index - 200) * 5));
  for (let now = 0; now < 96_000; now += 48) {
    while (chunks[0] && chunks[0].at <= now) hider.push(chunkAt(chunks.shift()!.frame), now);
    hider.render(now, [new Float32Array(48)]);
  }
  hider.reset();
  expect(hider.takeStats().lost).toBe(0);
});

test("a stream that ends, or starts anew, doesn't click", () => {
  const hider = createLiveHider(),
    sound = new Float32Array(48_000);
  for (let now = 0; now < 47_000; now += 48) {
    if (now % chunkFrames === 0) hider.push(chunkAt(now), now);
    if (now === 45_600) hider.reset();
    hider.render(now, [sound.subarray(now, now + 48)]);
  }
  expect(sound[45_599]).not.toBe(0);
  expect(sound.subarray(45_800).every((sample) => sample === 0)).toBe(true);
  expect(bend(sound, 24_000)).toBeLessThan(2 * notesBend);
});

// An output that plays what the page starts, with its clock and timers in the test's hands.
function playSources(
  chunks: { frame: number; at: number }[],
  timerLateMs: () => number,
  // How long the page works after each time it looks at the clock: as a chunk comes, before it plans, and while it does.
  worksMs = (_index: number): number[] => [],
  // The chunk a new stream begins with.
  startsAnew = -1,
  // How long the page takes for each millisecond it plans.
  planMs = (_index: number) => 0,
  // How long the page takes to make a source.
  makeMs = (_index: number) => 0,
  // How long the page holds the sound's graph once it has planned with a chunk.
  graphMs = (_index: number) => 0,
  // The player as Firefox loads it, and then sources that take what a buffer holds as it's set.
  firefox?: typeof createLiveSources,
  // The chunk before which the page is seen again. Only one with the shared ring is told, and that takes all that waits
  // at once.
  seenAgain = -1,
) {
  const context = {
    state: "running",
    sampleRate: 48_000,
    baseLatency: 4 / 1000,
    now: 0,
    // It runs on by these after each look, while the page works on a chunk.
    works: [] as number[],
    get currentTime() {
      const { now } = this;
      this.now += (this.works.shift() ?? 0) / 1000;
      return now;
    },
    set currentTime(sec: number) {
      this.now = sec;
    },
  };
  type Buffer = { length: number; sound: Float32Array };
  // joined: when its source was connected or got its buffer, whichever came last.
  type Started = { from: number; to: number; sound: Float32Array; joined: number };
  const started: Started[] = [],
    holds: { from: number; to: number }[] = [],
    length = chunks.at(-1)!.at,
    sound = new Float32Array(length),
    layers = new Uint8Array(length);
  let played = 0,
    buffers = 0,
    keeps = 0;
  // What's heard up to a frame, and how many sources play each. While the page holds the graph, the output knows only the
  // sources that were in it as it last rendered.
  const playTo = (frame: number) => {
    for (const { from, to, sound: piece, joined } of started)
      for (let i = Math.max(from, played); i < Math.min(to, frame, length); i++) {
        if (holds.some((hold) => i >= hold.from && i < hold.to && joined > hold.from - 128))
          continue;
        sound[i]! += piece[i - from]!;
        layers[i]!++;
      }
    played = Math.max(played, frame);
  };
  Object.assign(context, {
    createBuffer(_channels: number, length: number) {
      buffers++;
      return {
        length,
        sound: new Float32Array(length),
        // As in Chrome and Safari, what still plays from this buffer changes with it.
        copyToChannel(from: Float32Array, channel: number) {
          playTo(Math.floor(context.now * 48_000));
          if (!channel) this.sound.set(from);
        },
        getChannelData() {
          return this.sound;
        },
      };
    },
  });
  const stats = noStats();
  const wakes: number[] = [];
  let late = 0,
    plansMs = 0,
    makesMs = 0;
  class Source {
    private piece = { from: 0, to: 0, sound: new Float32Array(), joined: 0 };
    private set: Buffer | null = null;
    constructor() {
      context.now += makesMs / 1000;
    }
    get buffer() {
      return this.set;
    }
    set buffer(buffer) {
      this.set = firefox && buffer ? { ...buffer, sound: buffer.sound.slice() } : buffer;
      this.connect();
    }
    connect() {
      this.piece.joined = context.now * 48_000;
    }
    start(when: number, offset = 0, duration = Infinity) {
      // What the output plays next is rendered already.
      if (when < context.now + context.baseLatency) late++;
      const from = Math.round(when * 48_000),
        begins = Math.round(offset * 48_000),
        // Chrome plays a frame more than it's asked for, where a length isn't quite whole.
        sound = this.set!.sound.subarray(begins, begins + Math.floor(duration * 48_000) + 1);
      Object.assign(this.piece, { from, to: from + sound.length, sound });
      started.push(this.piece);
    }
    // As browsers do: the last call counts, and nothing plays past the buffer's end.
    stop(when: number) {
      const { from, sound } = this.piece;
      this.piece.to = Math.max(from, Math.min(from + sound.length, Math.round(when * 48_000)));
    }
  }
  const nodes = globalThis as { AudioBufferSourceNode?: unknown },
    before = nodes.AudioBufferSourceNode;
  nodes.AudioBufferSourceNode = Source;
  let timer: { run: () => void; at: number } | undefined;
  const spies = [
    spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, afterMs: number) => {
      timer = { run, at: context.currentTime * 48_000 + (afterMs + timerLateMs()) * ms };
      return timer;
    }) as unknown as typeof setTimeout),
    spyOn(globalThis, "clearTimeout").mockImplementation(() => void (timer = undefined)),
    spyOn(hiding, "createLiveHider").mockImplementation(() => {
      const hider = createLiveHider(),
        { render } = hider;
      return Object.assign(hider, {
        render(now: number, output: readonly Float32Array[]) {
          context.now += plansMs / 1000;
          render(now, output);
        },
      });
    }),
  ];
  try {
    const create = firefox ?? createLiveSources,
      sources = create(context as unknown as AudioContext, {} as AudioNode),
      given: ReturnType<typeof chunkAt>[] = [];
    for (const [index, { frame, at }] of chunks.entries()) {
      while (timer && timer.at < at) {
        const { run, at: due } = timer;
        timer = undefined;
        context.currentTime = Math.max(context.now, due / 48_000);
        wakes.push(context.now);
        run();
      }
      context.currentTime = Math.max(context.now, at / 48_000);
      context.works = worksMs(index);
      plansMs = planMs(index);
      makesMs = makeMs(index);
      if (index === startsAnew) sources.reset();
      if (index === seenAgain) sources.comesBack();
      const chunk = chunkAt(index < startsAnew ? frame : frame - (chunks[startsAnew]?.frame ?? 0));
      given.push(chunk);
      const waiting = sources.length;
      sources.push(chunk);
      // The shared ring uses no array again that one of them still has.
      expect(sources.length).toBe(waiting + 1);
      if (seenAgain >= 0 && chunks[index + 1] && chunks[index + 1]!.at <= context.now * 48_000)
        continue;
      sources.planIfDue();
      const from = context.now * 48_000,
        to = from + graphMs(index) * ms;
      if (to > from) holds.push({ from, to });
      context.now = to / 48_000;
    }
    addStats(stats, sources.takeStats());
    keeps = given.filter(({ channels }) => channels.some(({ length }) => length)).length;
  } finally {
    for (const spy of spies) spy.mockRestore();
    nodes.AudioBufferSourceNode = before;
  }
  playTo(length);
  const starts = started.length;
  return {
    sound,
    layers: layers.subarray(layers.indexOf(1)),
    late,
    stats,
    wakes,
    starts,
    buffers,
    keeps,
  };
}

test("a page that starts the sound itself plays each frame once, though its timers come late", () => {
  let turn = 0;
  const { sound, layers, late, stats, starts, buffers, keeps } = playSources(
    arrivals(2000, (index) => (index % 97 === 0 ? 28 : index % 41 === 0 ? 12 : 0.3)),
    () => (turn++ * 1.7) % 5,
  );
  expect(late).toBe(0);
  expect(stats.lost).toBe(0);
  expect(layers.every((count) => count === 1)).toBe(true);
  expect(silences(sound)).toEqual([]);
  // Mostly what's there and what hides the next chunk at once, from a few buffers it fills again.
  expect(starts).toBeLessThan(1500);
  expect(buffers).toBeLessThan(20);
  // Of the chunks only those that still wait to be planned: the others would be garbage of a phone's page.
  expect(keeps).toBeLessThan(10);
  expect(bend(sound)).toBeLessThan(2 * notesBend);
});

test("a page with enough in hand plays a chunk that waited in time, though it's held up, and goes back for none", () => {
  const { sound } = playSources(
    arrivals(1600, (index) => (index % 40 === 39 ? 30 : 0.3)),
    // As its timers are late.
    () => 15,
  );
  // It has come down from its start by then.
  const delays = [4, 5, 6, 7].map((second) => delayOf(sound, second * 48_000));
  expect(Math.max(...delays) - Math.min(...delays)).toBeLessThan(1);
});

test("a page hides a stall as long as a worklet does, falls silent once, and rests until chunks come", () => {
  // Nothing comes from 4 seconds on, for 2.
  const lateMs = (index: number) => Math.max(0.3, index < 800 ? 0 : 6000 - (index + 1) * 5),
    { sound, wakes } = playSources(arrivals(1600, lateMs), () => 0),
    [silence, ...others] = silences(sound);
  expect(silence).toBeWithin(1900 - fadeMs, 1965 - fadeMs);
  expect(others).toEqual([]);
  expect(bend(sound)).toBeLessThan(2 * notesBend);
  expect(wakes.filter((sec) => sec > 4.2 && sec < 5.9)).toEqual([]);
});

test("a page plays the next sound at once, not only once what it repeats has died away", () => {
  for (const stallMs of [90, 130, 180]) {
    const { sound, late, stats } = playSources(arrivals(1200, stalled(stallMs)), () => 0),
      cameAt = (3005 + stallMs) * ms;
    expect(late).toBe(0);
    expect(stats.lost).toBe(1);
    expect(silences(sound)).toEqual([]);
    // What the output has already takes 7 to 9 ms, and the blend 5.
    expect(delayOf(sound, cameAt + 15 * ms)).toBeCloseTo(delayOf(sound, cameAt + 200 * ms), 0);
    expect(bend(sound)).toBeLessThan(2 * notesBend);
  }
}, 20_000);

test("a page that's slow to plan what hides the next chunk plays none of it while there's sound", () => {
  // As a phone's now and then: once in 3 seconds it takes 12 ms for 60 ms of sound, with 7 left.
  const { sound, late } = playSources(
      arrivals(1700, () => 0.3),
      () => 0,
      undefined,
      -1,
      (index) => (index % 600 === 599 ? 0.2 : 0),
    ),
    from = 5.9 * 48_000,
    off = (delay: number, at: number) => Math.abs(sound[at]! - note(at - delay));
  // The place it keeps, before it's slow and after.
  let delay = 0;
  while (delay < 80 * ms && [0, 7, 31, 95].some((i) => off(delay, from + i) > 0.005)) delay++;
  expect(late).toBe(0);
  expect(sound.subarray(from, from + 9600).every((_, i) => off(delay, from + i) < 0.01)).toBe(true);
});

test("a page that can't plan the hiding in time falls silent and comes back without a click", () => {
  // 30 ms for it, with 12 in hand.
  const { sound, late } = playSources(
    arrivals(1700, () => 0.3),
    () => 0,
    undefined,
    -1,
    (index) => (index % 600 === 599 ? 0.6 : 0),
  );
  expect(late).toBe(0);
  expect(silences(sound).length).toBeGreaterThan(0);
  expect(bend(sound)).toBeLessThan(0.04);
});

test("a page held up, as it takes a chunk or while it plans, goes on without a click and counts one silence", () => {
  for (const works of [[0], [0, 0]])
    for (const heldMs of [30, 40, 45, 48, 60, 100, 300])
      for (const index of [200, 201]) {
        const { sound, late, stats } = playSources(
            arrivals(360, () => 0.3),
            () => 0,
            (at) => (at === index ? [...works, heldMs] : []),
          ),
          [silence = 0, ...others] = silences(sound);
        expect(late).toBe(0);
        expect(silence).toBeWithin(heldMs - 60, Math.max(1, heldMs));
        expect(others).toEqual([]);
        expect(stats.lost).toBeWithin(silence ? 1 : 0, 2);
        expect(bend(sound)).toBeLessThan(0.04);
      }
}, 20_000);

// A page that's held up for so long as it takes these chunks, and seen again before one. As on a phone, 140 ms take it 5 ms
// to plan.
const held = (times: Record<number, number>, seenAgain: number) =>
  playSources(
    arrivals(1200, () => 0.3),
    () => 0,
    (at) => (times[at] ? [times[at]] : []),
    undefined,
    () => 0.04,
    undefined,
    undefined,
    undefined,
    seenAgain,
  );

test("a page that's seen again hides that it's held up for 130 ms just after, and plans as ever a second later", () => {
  for (const index of [401, 406, 414]) {
    const { sound, late, stats } = held({ [index]: 130, 610: 130 }, 400);
    expect(late).toBe(0);
    // Only the one that comes later is heard as silence.
    expect(silences(sound.subarray(0, 3 * 48_000))).toEqual([]);
    expect(silences(sound)).toHaveLength(1);
    expect(stats.lost).toBe(2);
    expect(bend(sound)).toBeLessThan(0.04);
  }
});

test("what holds a page up again and again as it's seen again isn't waited for", () => {
  // As a phone's did once.
  const later = (seenAgain: number) => {
    const { sound } = held({ 410: 130, 440: 130, 480: 290 }, seenAgain);
    return delayOf(sound, 3.6 * 48_000) - delayOf(sound, 1.9 * 48_000);
  };
  expect(later(-1)).toBeGreaterThan(50);
  expect(later(400)).toBeLessThan(20);
});

test("chunks that keep coming in bursts as the page is seen again are waited for after three", () => {
  // 70 ms of sound at a time, for a second.
  const { sound } = playSources(
      arrivals(700, (at) => (at >= 400 && at < 600 ? (13 - ((at - 400) % 14)) * 5 : 0.3)),
      () => 0,
      undefined,
      undefined,
      () => 0.04,
      undefined,
      undefined,
      undefined,
      400,
    ),
    delays = Array.from({ length: 50 }, (_, at) => delayOf(sound, 2.5 * 48_000 + at * 480));
  expect(Math.max(...delays) - Math.min(...delays)).toBeLessThan(15);
});

test("a page held up for longer than it had planned plays nothing its buffers held before", () => {
  // Chunks come up to 8 ms late, so what it starts is longer at one time and shorter at the next.
  for (let index = 200; index < 212; index++) {
    const { sound, late } = playSources(
      arrivals(230, (at) => (at * 7) % 9),
      () => 0,
      (at) => (at === index ? [60] : []),
    );
    expect(late).toBe(0);
    expect(silences(sound)).toHaveLength(1);
    expect(bend(sound)).toBeLessThan(0.04);
  }
});

test("a page that works for longer than it had leaves no gap and no click where the new sound begins", () => {
  // A chunk comes late every 3 seconds, and takes the page longer than the sound that can't change any more lasts.
  const isLate = (index: number) => index % 600 === 599;
  for (const plansMs of [6, 20]) {
    const { sound, layers, late } = playSources(
      arrivals(2000, (index) => (isLate(index) ? 18 : 0.3)),
      () => 0,
      (index) => (isLate(index) ? [0, 0, plansMs] : []),
    );
    expect(late).toBe(0);
    expect(layers.every((count) => count === 1)).toBe(true);
    expect(bend(sound)).toBeLessThan(2 * notesBend);
  }
});

test("a page that's slow to make a source leaves no hole between the last sound and the new one", () => {
  // A chunk comes late every half second. What hides it is replaced at once.
  const isLate = (index: number) => index % 100 === 99;
  for (const makesMs of [4, 6]) {
    const { sound, layers, late } = playSources(
      arrivals(2000, (index) => (isLate(index) ? 18 : 0.3)),
      () => 0,
      undefined,
      -1,
      undefined,
      (index) => (isLate(index) ? makesMs : 0),
    );
    expect(late).toBe(0);
    expect(layers.every((count) => count === 1)).toBe(true);
    // What it had may run out first. It dies away then, from wherever the notes were, but doesn't jump.
    expect(bend(sound)).toBeLessThan(0.04);
  }
});

test("a page that holds the sound's graph right after it has planned leaves no hole", () => {
  // Chrome deletes all the sources it has collected at once, and its output takes in no new one meanwhile.
  // It may have been held up just before, and plan again and again for the chunks that waited.
  for (const heldMs of [0, 25])
    for (let index = 200; index < 206; index++) {
      const { sound, layers, late } = playSources(
        arrivals(230, (at) => (at * 7) % 9),
        () => 0,
        undefined,
        -1,
        undefined,
        undefined,
        (at) => (at === index ? heldMs : at === index + 2 ? 30 : 0),
      );
      expect(late).toBe(0);
      expect(layers.every((count) => count === 1)).toBe(true);
      expect(bend(sound)).toBeLessThan(0.04);
    }
});

test("Firefox plays the same from the page, though it takes what a buffer holds as it's set", async () => {
  const { userAgent } = navigator,
    be = (value: string) =>
      Object.defineProperty(navigator, "userAgent", { configurable: true, value });
  be("Firefox/146.0");
  const path = `${import.meta.dir}/../src/client/session/live-sources?firefox`,
    { createLiveSources: firefox } = await import(path).finally(() => be(userAgent)),
    chunks = arrivals(800, (index) => (index % 97 === 0 ? 28 : 0.3)),
    soundOf = (player?: typeof createLiveSources) =>
      playSources(chunks, () => 0, undefined, -1, undefined, undefined, undefined, player).sound;
  expect(soundOf(firefox)).toEqual(soundOf());
});

test("a stream that starts anew on the page's player ends the old one, without a click", () => {
  for (let chunk = 1000; chunk < 1009; chunk += 2) {
    // With 35 ms in hand, of which some wait to be planned.
    const { sound, layers, late } = playSources(
        arrivals(1200, (index) => (index % 40 === 39 && index < chunk ? 30 : 0.3)),
        () => 0,
        undefined,
        chunk,
      ),
      [silence, ...others] = silences(sound);
    expect(late).toBe(0);
    expect(layers.every((count) => count <= 1)).toBe(true);
    // The new one learns for 50 ms.
    expect(silence).toBeWithin(30, 80);
    expect(others).toEqual([]);
    // It ends wherever the notes were, on their steepest part too (0.036 a frame), but doesn't jump.
    expect(bend(sound)).toBeLessThan(0.04);
  }
});

test("a stream that starts anew while the page is slow doesn't sound together with the old one", () => {
  for (let chunk = 1000; chunk < 1009; chunk++) {
    const { layers, late, sound } = playSources(
      arrivals(1200, (index) => (index % 40 === 39 && index < chunk ? 30 : 0.3)),
      () => 0,
      undefined,
      chunk,
      undefined,
      // Too slow to stop the old one in time.
      (index) => (index === chunk ? 4 : 0),
    );
    expect(late).toBe(0);
    expect(layers.every((count) => count <= 1)).toBe(true);
    expect(bend(sound)).toBeLessThan(0.04);
  }
});
