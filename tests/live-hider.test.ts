import { expect, spyOn, test } from "bun:test";

import { addStats, noStats } from "@avoid.quest/media/sync";

import * as hiding from "../src/client/session/live-hider";
import { createLiveSources } from "../src/client/session/live-sources";
import { present, standIn, replaced } from "./values.fixture";

const { createLiveHider } = hiding;
const ms = 48;
const chunkFrames = 5 * ms;
const quantum = 128;
const note = (frame: number) =>
  0.3 * Math.sin((2 * Math.PI * 440 * frame) / 48_000) +
  0.2 * Math.sin((2 * Math.PI * 659 * frame) / 48_000);
const chunkAt = (frame: number, length = chunkFrames) => ({
  frame,
  stampUs: 0,
  channels: [1, -0.5].map((level) =>
    Float32Array.from({ length }, (_, i) => level * note(frame + i))
  ),
});
const arrivals = (
  count: number,
  lateMs: (index: number) => number,
  length = chunkFrames
) => {
  let last = 0;
  return Array.from({ length: count }, (_, index) => {
    last = Math.max(last, (index + 1) * length + lateMs(index) * ms);
    return { frame: index * length, at: last, length };
  });
};
function play(
  chunks: { frame: number; at: number; length?: number }[],
  ahead = 0
) {
  const hider = createLiveHider(),
    length =
      Math.floor((present(chunks.at(-1)).frame + chunkFrames) / quantum) *
      quantum,
    sound = new Float32Array(length),
    right = new Float32Array(length),
    delays: number[] = [],
    stats = noStats(),
    queue = [...chunks];
  for (let now = 0; now < length; now += quantum) {
    while (queue.length && present(queue[0]).at <= now) {
      const { frame, length: frameCount } = present(queue.shift());
      hider.push(chunkAt(frame, frameCount), now + ahead);
    }
    hider.render(
      now + ahead,
      [sound, right].map((side) => side.subarray(now, now + quantum))
    );
    delays.push((hider.delay(now + quantum + ahead) - ahead) / ms);
    addStats(stats, hider.takeStats());
  }
  return {
    sound,
    right,
    stats,
    delayAt: (second: number) =>
      present(delays[Math.floor((second * 48_000) / quantum)]),
  };
}
const silences = (sound: Float32Array) => {
  const found: number[] = [];
  let since = -1;
  for (
    let i = sound.findIndex((sample) => sample !== 0);
    i < sound.length;
    i++
  ) {
    if (sound[i] === 0) since = since < 0 ? i : since;
    else if (since >= 0) {
      if (i - since > ms) found.push((i - since) / ms);
      since = -1;
    }
  }
  return found;
};
const bend = (sound: ArrayLike<number>, from = 0, to = sound.length) => {
  let most = 0;
  for (let i = from + 2; i < to; i++)
    most = Math.max(
      most,
      Math.abs(
        present(sound[i]) - 2 * present(sound[i - 1]) + present(sound[i - 2])
      )
    );
  return most;
};
const notesBend = bend(Array.from({ length: 48_000 }, (_, i) => note(i)));
const delayOf = (sound: Float32Array, from: number) => {
  let best = Infinity,
    delay = 0;
  for (let d = 0; d < 120 * ms; d++) {
    let off = 0;
    for (let i = 0; i < 480 && off < best; i += 4)
      off += (present(sound[from + i]) - note(from + i - d)) ** 2;
    if (off < best) [best, delay] = [off, d];
  }
  return delay / ms;
};
const fadeMs = 120;
const stalled = (stallMs: number) => (index: number) =>
  Math.max(0.3, index < 600 ? 0 : stallMs - (index - 600) * 5);

test("Live plays 7 ms after its chunks on a cable, wherever its output's clock stands", () => {
  for (const ahead of [0, 7_654_321]) {
    const { sound, stats, delayAt } = play(
      arrivals(2000, () => 0.3),
      ahead
    );
    expect(silences(sound)).toEqual([]);
    expect(stats.lost).toBe(0);
    for (const second of [1, 5, 9]) expect(delayAt(second)).toBeWithin(12, 15);
  }
});

test("a chunk that comes 25 ms late is hidden, and the delay it took goes again within seconds", () => {
  const { sound, stats, delayAt } = play(
    arrivals(2000, (index) => (index === 600 ? 25 : 0.3))
  );
  expect(silences(sound)).toEqual([]);
  expect(stats.lost).toBe(0);
  const before = delayAt(2.9);
  expect(delayAt(3.1) - before).toBeWithin(13, 40);
  expect(delayAt(4.5) - before).toBeLessThan(15);
  expect(delayAt(3.5) - delayAt(4.5)).toBeWithin(4, 6);
  expect(delayAt(8) - before).toBeWithin(-1, 2);
});

test("a page that stands still twice in a row, as it collects its garbage, isn't waited for", () => {
  const stands = [
      [600, 40],
      [614, 30],
    ] as const,
    lateMs = (index: number) =>
      Math.max(
        0.3,
        ...stands.map(([from, late]) =>
          index < from ? 0 : late - (index - from) * 5
        )
      ),
    { sound, stats, delayAt } = play(arrivals(2000, lateMs)),
    before = delayAt(2.9);
  expect(silences(sound)).toEqual([]);
  expect(stats.lost).toBe(0);
  expect(delayAt(4.5) - before).toBeLessThan(15);
  const third = play(
    arrivals(2000, (index) =>
      Math.max(lateMs(index), index < 700 ? 0 : 30 - (index - 700) * 5)
    )
  );
  expect(third.delayAt(5) - before).toBeWithin(20, 40);
});

test("chunks that keep coming 30 ms late are waited for, not hidden again and again", () => {
  for (const everyMs of [80, 200])
    for (const chunkMs of [5, 10]) {
      const every = everyMs / chunkMs,
        { sound, delayAt } = play(
          arrivals(
            16_000 / chunkMs,
            (i) => (i % every === every - 1 ? 30 : 0.3),
            chunkMs * ms
          )
        );
      expect(silences(sound)).toEqual([]);
      for (const second of [5, 10, 15])
        expect(delayAt(second)).toBeWithin(33 + chunkMs, 40 + chunkMs);
    }
});

test("an output whose clock runs faster than the capture's plays a little slower, and repeats nothing", () => {
  const { delayAt } = play(arrivals(4000, (index) => 0.3 + index * 0.0025));
  for (let second = 1; second < 19.8; second += 0.1)
    expect(Math.abs(delayAt(second + 0.1) - delayAt(second))).toBeLessThan(1);
});

test("a stall too long to hide falls silent once, and it goes on where it was", () => {
  const { sound, stats, delayAt } = play(
    arrivals(2000, (index) => (index === 600 ? 400 : 0.3))
  );
  const [silence, ...others] = silences(sound);
  expect(silence).toBeWithin(300 - fadeMs, 385 - fadeMs);
  expect(others).toEqual([]);
  expect(stats.lost).toBe(1);
  expect(delayAt(9)).toBeWithin(12, 17);
});

test("what's repeated for too long dies away evenly", () => {
  const { sound } = play(arrivals(1200, stalled(400))),
    level = (at: number) =>
      Math.sqrt(
        sound
          .subarray(at - 240, at + 240)
          .reduce((sum, sample) => sum + sample ** 2, 0)
      ),
    silentAt =
      sound.findIndex((_, i) => i > 3 * 48_000 && !sound[i - 1] && !sound[i]) -
      1;
  for (const share of [0.2, 0.4, 0.6, 0.8])
    expect(
      level(silentAt - share * fadeMs * ms) / level(2 * 48_000)
    ).toBeCloseTo(share, 0.8);
  expect(silentAt / ms - 3000 - fadeMs).toBeWithin(50, 95);
});

test("the next sound takes the place of what dies away, at once and without a click", () => {
  for (let stallMs = 85; stallMs < 80 + fadeMs; stallMs += 10) {
    const { sound, stats } = play(arrivals(1200, stalled(stallMs))),
      cameAt = (3005 + stallMs) * ms;
    expect(silences(sound)).toEqual([]);
    expect(stats.lost).toBe(1);
    expect(delayOf(sound, cameAt + 10 * ms)).toBeCloseTo(
      delayOf(sound, cameAt + 200 * ms),
      0
    );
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
  const { sound } = play(
    arrivals(1600, (index) =>
      index === 1200 ? 400 : index % 40 === 39 ? 80 : 0.3
    )
  );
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
        const channels = [0, 1].map(() =>
          new Float32Array(chunkFrames).fill(0.9)
        );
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
      expect(sound.findLastIndex((sample) => sample !== 0) / ms).toBeWithin(
        soundMs + 40 + fadeMs,
        soundMs + 90 + fadeMs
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
          const from = sent;
          hider.push(
            {
              frame: from,
              stampUs: 0,
              channels: [
                Float32Array.from({ length: half }, (_, i) => note(from + i)),
              ],
            },
            now
          );
          sent += half;
          if (now >= untilMs * ms)
            nextAt = Math.max(nextAt, now - quantum) + 0.8 * ms;
        }
        hider.render(now, [sound.subarray(now, now + quantum)]);
      }
      expect(bend(sound)).toBeLessThan(2 * notesBend);
    }
});

const lateByStalls = (index: number) =>
  Math.max(
    0.3,
    ...[600, 800].map((from) => (index < from ? 0 : 300 - (index - from) * 5))
  );
test("a second long stall within two seconds isn't waited for either", () => {
  const { delayAt } = play(arrivals(1400, lateByStalls));
  for (const second of [4.5, 5, 6])
    expect(delayAt(second) - delayAt(2.9)).toBeWithin(-1, 10);
});

test("air that always brings its sound in bursts is waited for, from the first sound on or once it begins", () => {
  for (const everyMs of [97, 102.4, 150, 250])
    for (const from of [0, 400]) {
      const lateMs = (index: number) => {
          const at = (index + 1) * 5;
          return index < from
            ? 0.3
            : Math.ceil(at / everyMs) * everyMs - at + 0.3;
        },
        { sound, stats } = play(arrivals(1600, lateMs));
      expect(sound.findIndex((sample) => sample !== 0) / ms).toBeLessThan(700);
      expect(silences(sound.subarray((from * 5 + 4 * everyMs) * ms))).toEqual(
        []
      );
      expect(stats.lost).toBeLessThan(5);
      expect(bend(sound)).toBeLessThan(2 * notesBend);
    }
});

test("bursts that aren't regular are waited for too", () => {
  let seed = 1;
  const more = Array.from(
    { length: 200 },
    () => ((seed = (seed * 48_271) % 2_147_483_647) % 300) / 10
  );
  for (const everyMs of [150, 200, 300]) {
    const { sound } = play(
      arrivals(4000, (index) => {
        const at = (index + 1) * 5,
          burst = Math.ceil(at / everyMs);
        return burst * everyMs - at + present(more[burst]);
      })
    );
    const silent = silences(sound.subarray(2 * 48_000)).reduce(
      (sum, length) => sum + length,
      0
    );
    expect(silent).toBeLessThan(50);
  }
});

const lateInWaves = (index: number) =>
  index < 600
    ? 250 - (((index + 1) * 5) % 250) + 0.3
    : Math.max(
        0.3,
        ...[1400, 1600].map((from) =>
          index < from ? 0 : 200 - (index - from) * 5
        )
      );
test("once such air is calm again a stall isn't waited for", () => {
  const { delayAt } = play(arrivals(2200, lateInWaves));
  for (const second of [8.6, 9, 10])
    expect(delayAt(second) - delayAt(6.9)).toBeWithin(-2, 10);
});

test("chunks that all come at once before its first sound don't delay it", () => {
  const { delayAt } = play(
    arrivals(800, (index) => Math.max(0.3, 300 - index * 5))
  );
  for (const second of [0.6, 1, 2, 3])
    expect(delayAt(second)).toBeWithin(12, 18);
});

test("an output that stood still goes on with the newest sound, not with what it missed", () => {
  for (const stoodMs of [80, 465, 1000]) {
    const { sound, delayAt } = play(
      arrivals(
        2000,
        (index) => 0.3 - Math.min(stoodMs, Math.max(0, index - 600) * 5)
      )
    );
    expect(bend(sound)).toBeLessThan(2 * notesBend);
    expect(delayAt(3.2) + stoodMs).toBeWithin(5, 97);
    expect(delayAt(8) + stoodMs).toBeWithin(12, 17);
  }
});

test("what Core left out is silence, after what's in hand, and what follows plays when it's due", () => {
  for (const missingMs of [5, 100]) {
    const from = 144_240,
      chunks = arrivals(2000, (index) => (index % 40 === 39 ? 30 : 0.3)).filter(
        ({ frame }) => frame < from || frame >= from + missingMs * ms
      ),
      { sound, stats, delayAt } = play(chunks),
      [silence, ...others] = silences(sound);
    expect(bend(sound)).toBeLessThan(0.04);
    expect(silence).toBeWithin(2, missingMs === 5 ? 6 : 40);
    expect(others).toEqual([]);
    expect(stats.lost).toBe(0);
    expect(delayAt(4) - delayAt(2.9)).toBeWithin(-3, 3);
  }
});

const lateNowAndThen = (index: number) =>
  index === 1500 ? 300 : index % 97 === 0 ? 28 : index % 41 === 0 ? 12 : 0.3;
test("nothing clicks as it goes back, speeds up, leaves sound out, falls silent and comes back", () => {
  const { sound, right, stats } = play(arrivals(3000, lateNowAndThen));
  expect(stats.lost).toBe(1);
  expect(bend(sound)).toBeLessThan(2 * notesBend);
  expect(
    right.every((sample, i) => Math.abs(sample + present(sound[i]) / 2) < 1e-4)
  ).toBe(true);
});

// oxlint-disable-next-line avoid/no-test-timeout-or-unreasoned-skip -- It calculates seconds of sound, sample by sample, and a busy computer can need more than Bun's five seconds for that.
test("a chunk that comes while the way back blends in is played as if it had never gone back", () => {
  for (let late = 600; late < 608; late++)
    for (let lateMs = 3; lateMs <= 5; lateMs += 0.25) {
      const { sound, delayAt } = play(
          arrivals(800, (index) => (index === late ? lateMs : 0.3))
        ),
        due = ((late + 1) * chunkFrames) / 48_000;
      expect(Math.abs(delayAt(due + 0.1) - delayAt(due - 0.01))).toBeLessThan(
        0.5
      );
      expect(bend(sound, 24_000)).toBeLessThan(2 * notesBend);
    }
}, 20_000);

test("it leaves nothing out while a way back that turned round still blends out", () => {
  const hider = createLiveHider(),
    noise = new Float32Array(5 * 48_000);
  for (let i = 0, seed = 1; i < noise.length; i++) {
    seed = (seed * 48_271) % 2_147_483_647;
    noise[i] = 0.6 * (seed / 2_147_483_647 - 0.5);
  }
  let now = 0,
    sent = 0;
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
  const { since } = hider.save();
  while (
    now - since <= 500 * ms ||
    hider.left + now - hider.save().lookedAt < 52 * ms
  ) {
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
    while (comes && (sent + 1) * chunkFrames <= now)
      hider.push(chunkAt(sent++ * chunkFrames), now);
    hider.render(now, [sound]);
    now += ms;
  };
  while (now < 48_000) go(true);
  while (!hider.save().change) go(false);
  hider.stopped();
  while (hider.save().isSilent) go(true);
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
    while (comes && (sent + 1) * chunkFrames <= now)
      hider.push(chunkAt(sent++ * chunkFrames), now);
    hider.render(now, [sound.subarray(now, now + ms)]);
    now += ms;
  };
  while (now < 48_000) go(true);
  while (!hider.save().isDying) go(false);
  expect(hider.save().change).toBeGreaterThan(0);
  sent = Math.floor(now / chunkFrames) - 1;
  while (now < sound.length) go(true);
  expect(bend(sound)).toBeLessThan(0.04);
});

test("what Core left out in a stall that dies away makes no click, though what follows is late too", () => {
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
          index % 40 === 39
            ? 70
            : index < 300
              ? 0.3
              : Math.max(3, stallMs - (index - 300) * 5)
        );
      let ranOutAt = -1;
      for (let now = 0; now < 1900 * ms; now += ms) {
        while (queue.length && present(queue[0]).at <= now)
          hider.push(chunkAt(present(queue.shift()).frame), now);
        if (isHeldUp && hider.save().isDying) hider.stopped();
        hider.render(now, [sound]);
        const place = hider.save();
        if (place.isDying) ranOutAt = place.dryAt;
        else if (ranOutAt >= 0) {
          expect(place.next - (place.isSilent ? 0 : ms)).toBeGreaterThanOrEqual(
            ranOutAt - 1
          );
          if (place.isSilent) continue;
          returns++;
          ranOutAt = -1;
        }
      }
    }
  expect(returns).toBeGreaterThan(20);
});

test("a sound that runs out again just as it comes back from what dies away makes no click", () => {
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
        now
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
    expect(hider.save().stretch).toBeLessThan(210 * ms);
    const until = now - 7 * ms + more;
    while (sent < until) send(Math.min(sent + chunkFrames, until));
    while (now < sound.length) go();
    expect(bend(sound)).toBeLessThan(2 * notesBend);
  }
});

test("a hit isn't heard again where a long stall dies away", () => {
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
      hider.push(
        {
          frame: 2 * stall,
          stampUs: 0,
          channels: [1, 1].map((loud) => new Float32Array(64_000).fill(loud)),
        },
        0
      );
      hider.reset();
      for (let now = 0; now < sound.length; now += ms) {
        const frame = now - size;
        if (frame >= 0 && frame % size === 0 && now <= stall)
          hider.push(
            {
              frame,
              stampUs: 0,
              channels: [1, right].map((side) =>
                Float32Array.from({ length: size }, (_, i) => {
                  const at = frame + i - hit,
                    noise =
                      ((Math.sin(at * 82.03) * 43_758.5) % 1) *
                      Math.exp((-3 * at) / (hitMs * ms)),
                    loud = hitMs === 5 ? 0.5 * noise : 0.8 * note(frame + i);
                  return (
                    0.2 * note(frame + i) +
                    (at >= 0 && at < hitMs * ms ? loud * side : 0)
                  );
                })
              ),
            },
            now
          );
        hider.render(now, [sound.subarray(now, now + ms)]);
      }
      expect(
        sound
          .subarray(stall + 20 * ms)
          .every((sample) => Math.abs(sample) < 0.15)
      ).toBe(true);
    }
});

const highNote = (frame: number) =>
  0.3 * Math.sin((2 * Math.PI * 3000 * frame) / 48_000);
test("where nothing fits, it goes back without a click: the sound it leaves fades into the one it repeats", () => {
  const hider = createLiveHider(),
    stall = 200 * chunkFrames,
    sound = new Float32Array(stall + 20 * ms);
  for (let now = 0; now < sound.length; now += ms) {
    const frame = now - chunkFrames;
    if (frame >= 0 && frame % chunkFrames === 0 && now <= stall) {
      const chunk = chunkAt(frame);
      if (now === stall)
        for (const [side, channel] of chunk.channels.entries())
          channel.set(
            channel.map((_, i) => (side ? -0.5 : 1) * highNote(frame + i))
          );
      hider.push(chunk, now);
    }
    hider.render(now, [sound.subarray(now, now + ms)]);
  }
  const from = stall + 10 * ms;
  expect(bend(sound, from)).toBeLessThan(
    1.1 * bend(Array.from({ length: 480 }, (_, i) => highNote(i)))
  );
});

test("it goes back to where the sound that blends fits, not only the sound before that", () => {
  const hider = createLiveHider(),
    ends = 200 * chunkFrames,
    every = 17 * ms,
    sound = (frame: number) => {
      const since = (((frame - ends + ms) % every) + every) % every;
      return (
        0.02 * Math.sin((2 * Math.PI * 440 * frame) / 48_000) +
        0.5 *
          Math.sin((2 * Math.PI * 300 * since) / 48_000) *
          Math.exp(-since / (1.5 * ms))
      );
    };
  let now = 0;
  while (!hider.save().change) {
    const frame = now - chunkFrames;
    if (frame >= 0 && frame < ends && frame % chunkFrames === 0) {
      const channel = Float32Array.from({ length: chunkFrames }, (_, i) =>
        sound(frame + i)
      );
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
    chunks = arrivals(400, (index) =>
      Math.max(0.3, index < 200 ? 0 : 200 - (index - 200) * 5)
    );
  for (let now = 0; now < 96_000; now += 48) {
    while (chunks[0] && chunks[0].at <= now)
      hider.push(chunkAt(present(chunks.shift()).frame), now);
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

const clocks: {
  setTimeout: (run: () => void, afterMs?: number) => unknown;
} = globalThis;
function playSources(
  chunks: { frame: number; at: number }[],
  timerLateMs: () => number,
  worksMs = (_index: number): number[] => [],
  startsAnew = -1,
  planMs = (_index: number) => 0,
  makeMs = (_index: number) => 0,
  graphMs = (_index: number) => 0,
  firefox?: typeof createLiveSources,
  seenAgain = -1
) {
  const context = {
    state: "running" as const,
    sampleRate: 48_000,
    baseLatency: 4 / 1000,
    now: 0,
    works: new Array<number>(),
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
  type Started = {
    from: number;
    to: number;
    sound: Float32Array;
    joined: number;
  };
  const started: Started[] = [],
    holds: { from: number; to: number }[] = [],
    length = Math.floor(present(chunks.at(-1)).at),
    sound = new Float32Array(length),
    layers = new Uint8Array(length);
  let played = 0,
    buffers = 0,
    keeps = 0;
  const playTo = (frame: number) => {
    for (const { from, to, sound: piece, joined } of started)
      for (
        let i = Math.max(from, played);
        i < Math.min(to, frame, length);
        i++
      ) {
        if (
          holds.some(
            (hold) => i >= hold.from && i < hold.to && joined > hold.from - 128
          )
        )
          continue;
        sound[i] = present(sound[i]) + present(piece[i - from]);
        layers[i] = present(layers[i]) + 1;
      }
    played = Math.max(played, frame);
  };
  Object.assign(context, {
    createBuffer(_channels: number, frameCount: number) {
      buffers++;
      return {
        length: frameCount,
        sound: new Float32Array(frameCount),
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
  const isBehind = (next?: { at: number }) =>
    !!next && next.at <= context.now * 48_000;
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
      this.set =
        firefox && buffer ? { ...buffer, sound: buffer.sound.slice() } : buffer;
      this.connect();
    }
    connect() {
      this.piece.joined = context.now * 48_000;
    }
    start(when: number, offset = 0, duration = Infinity) {
      if (when < context.now + context.baseLatency) late++;
      const from = Math.round(when * 48_000),
        begins = Math.round(offset * 48_000),
        heardSound = present(this.set).sound.subarray(
          begins,
          begins + Math.floor(duration * 48_000) + 1
        );
      Object.assign(this.piece, {
        from,
        to: from + heardSound.length,
        sound: heardSound,
      });
      started.push(this.piece);
    }
    stop(when: number) {
      const { from, sound: heardSound } = this.piece;
      this.piece.to = Math.max(
        from,
        Math.min(from + heardSound.length, Math.round(when * 48_000))
      );
    }
  }
  using _nodes = replaced(globalThis, "AudioBufferSourceNode", Source);
  let timer: { run: () => void; at: number } | undefined;
  const spies = [
    spyOn(clocks, "setTimeout").mockImplementation((run, afterMs = 0) => {
      timer = {
        run,
        at: context.currentTime * 48_000 + (afterMs + timerLateMs()) * ms,
      };
      return timer;
    }),
    spyOn(globalThis, "clearTimeout").mockImplementation(
      () => void (timer = undefined)
    ),
    spyOn(hiding, "createLiveHider").mockImplementation(() => {
      const hider = createLiveHider(),
        render = hider.render.bind(hider);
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
      sources = create(standIn<AudioContext>(context), standIn<AudioNode>({})),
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
      const chunk = chunkAt(
        index < startsAnew ? frame : frame - (chunks[startsAnew]?.frame ?? 0)
      );
      given.push(chunk);
      const waiting = sources.length;
      sources.push(chunk);
      expect(sources.length).toBe(waiting + 1);
      if (seenAgain >= 0 && isBehind(chunks[index + 1])) continue;
      sources.planIfDue();
      const from = context.now * 48_000,
        to = from + graphMs(index) * ms;
      if (to > from) holds.push({ from, to });
      context.now = to / 48_000;
    }
    addStats(stats, sources.takeStats());
    keeps = given.filter(({ channels }) =>
      channels.some(({ length: frameCount }) => frameCount)
    ).length;
  } finally {
    for (const spy of spies) spy.mockRestore();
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
    arrivals(2000, (index) =>
      index % 97 === 0 ? 28 : index % 41 === 0 ? 12 : 0.3
    ),
    () => (turn++ * 1.7) % 5
  );
  expect(late).toBe(0);
  expect(stats.lost).toBe(0);
  expect(layers.every((count) => count === 1)).toBe(true);
  expect(silences(sound)).toEqual([]);
  expect(starts).toBeLessThan(1500);
  expect(buffers).toBeLessThan(20);
  expect(keeps).toBeLessThan(10);
  expect(bend(sound)).toBeLessThan(2 * notesBend);
});

test("a page with enough in hand plays a chunk that waited in time, though it's held up, and goes back for none", () => {
  const { sound } = playSources(
    arrivals(1600, (index) => (index % 40 === 39 ? 30 : 0.3)),
    () => 15
  );
  const delays = [4, 5, 6, 7].map((second) => delayOf(sound, second * 48_000));
  expect(Math.max(...delays) - Math.min(...delays)).toBeLessThan(1);
});

const lateAfterStall = (index: number) =>
  Math.max(0.3, index < 800 ? 0 : 6000 - (index + 1) * 5);
test("a page hides a stall as long as a worklet does, falls silent once, and rests until chunks come", () => {
  const { sound, wakes } = playSources(arrivals(1600, lateAfterStall), () => 0),
    [silence, ...others] = silences(sound);
  expect(silence).toBeWithin(1900 - fadeMs, 1965 - fadeMs);
  expect(others).toEqual([]);
  expect(bend(sound)).toBeLessThan(2 * notesBend);
  expect(wakes.filter((sec) => sec > 4.2 && sec < 5.9)).toEqual([]);
});

// oxlint-disable-next-line avoid/no-test-timeout-or-unreasoned-skip -- It calculates seconds of sound, sample by sample, and a busy computer can need more than Bun's five seconds for that.
test("a page plays the next sound at once, not only once what it repeats has died away", () => {
  for (const stallMs of [90, 130, 180]) {
    const { sound, late, stats } = playSources(
        arrivals(1200, stalled(stallMs)),
        () => 0
      ),
      cameAt = (3005 + stallMs) * ms;
    expect(late).toBe(0);
    expect(stats.lost).toBe(1);
    expect(silences(sound)).toEqual([]);
    expect(delayOf(sound, cameAt + 15 * ms)).toBeCloseTo(
      delayOf(sound, cameAt + 200 * ms),
      0
    );
    expect(bend(sound)).toBeLessThan(2 * notesBend);
  }
}, 20_000);

test("a page that's slow to plan what hides the next chunk plays none of it while there's sound", () => {
  const { sound, late } = playSources(
      arrivals(1700, () => 0.3),
      () => 0,
      undefined,
      -1,
      (index) => (index % 600 === 599 ? 0.2 : 0)
    ),
    from = 5.9 * 48_000,
    off = (delay: number, at: number) =>
      Math.abs(present(sound[at]) - note(at - delay));
  let delay = 0;
  while (
    delay < 80 * ms &&
    [0, 7, 31, 95].some((i) => off(delay, from + i) > 0.005)
  )
    delay++;
  expect(late).toBe(0);
  expect(
    sound
      .subarray(from, from + 9600)
      .every((_, i) => off(delay, from + i) < 0.01)
  ).toBe(true);
});

test("a page that can't plan the hiding in time falls silent and comes back without a click", () => {
  const { sound, late } = playSources(
    arrivals(1700, () => 0.3),
    () => 0,
    undefined,
    -1,
    (index) => (index % 600 === 599 ? 0.6 : 0)
  );
  expect(late).toBe(0);
  expect(silences(sound).length).toBeGreaterThan(0);
  expect(bend(sound)).toBeLessThan(0.04);
});

// oxlint-disable-next-line avoid/no-test-timeout-or-unreasoned-skip -- It calculates seconds of sound, sample by sample, and a busy computer can need more than Bun's five seconds for that.
test("a page held up, as it takes a chunk or while it plans, goes on without a click and counts one silence", () => {
  for (const works of [[0], [0, 0]])
    for (const heldMs of [30, 40, 45, 48, 60, 100, 300])
      for (const index of [200, 201]) {
        const { sound, late, stats } = playSources(
            arrivals(360, () => 0.3),
            () => 0,
            (at) => (at === index ? [...works, heldMs] : [])
          ),
          [silence = 0, ...others] = silences(sound);
        expect(late).toBe(0);
        expect(silence).toBeWithin(heldMs - 60, Math.max(1, heldMs));
        expect(others).toEqual([]);
        expect(stats.lost).toBeWithin(silence ? 1 : 0, 2);
        expect(bend(sound)).toBeLessThan(0.04);
      }
}, 20_000);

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
    seenAgain
  );

test("a page that's seen again hides that it's held up for 130 ms just after, and plans as ever a second later", () => {
  for (const index of [401, 406, 414]) {
    const { sound, late, stats } = held({ [index]: 130, 610: 130 }, 400);
    expect(late).toBe(0);
    expect(silences(sound.subarray(0, 3 * 48_000))).toEqual([]);
    expect(silences(sound)).toHaveLength(1);
    expect(stats.lost).toBe(2);
    expect(bend(sound)).toBeLessThan(0.04);
  }
});

const laterMs = (seenAgain: number) => {
  const { sound } = held({ 410: 130, 440: 130, 480: 290 }, seenAgain);
  return delayOf(sound, 3.6 * 48_000) - delayOf(sound, 1.9 * 48_000);
};
test("what holds a page up again and again as it's seen again isn't waited for", () => {
  expect(laterMs(-1)).toBeGreaterThan(50);
  expect(laterMs(400)).toBeLessThan(20);
});

test("chunks that keep coming in bursts as the page is seen again are waited for after three", () => {
  const { sound } = playSources(
      arrivals(700, (at) =>
        at >= 400 && at < 600 ? (13 - ((at - 400) % 14)) * 5 : 0.3
      ),
      () => 0,
      undefined,
      undefined,
      () => 0.04,
      undefined,
      undefined,
      undefined,
      400
    ),
    delays = Array.from({ length: 50 }, (_, at) =>
      delayOf(sound, 2.5 * 48_000 + at * 480)
    );
  expect(Math.max(...delays) - Math.min(...delays)).toBeLessThan(15);
});

test("a page held up for longer than it had planned plays nothing its buffers held before", () => {
  for (let index = 200; index < 212; index++) {
    const { sound, late } = playSources(
      arrivals(230, (at) => (at * 7) % 9),
      () => 0,
      (at) => (at === index ? [60] : [])
    );
    expect(late).toBe(0);
    expect(silences(sound)).toHaveLength(1);
    expect(bend(sound)).toBeLessThan(0.04);
  }
});

const isLateEvery600 = (index: number) => index % 600 === 599;
test("a page that works for longer than it had leaves no gap and no click where the new sound begins", () => {
  for (const plansMs of [6, 20]) {
    const { sound, layers, late } = playSources(
      arrivals(2000, (index) => (isLateEvery600(index) ? 18 : 0.3)),
      () => 0,
      (index) => (isLateEvery600(index) ? [0, 0, plansMs] : [])
    );
    expect(late).toBe(0);
    expect(layers.every((count) => count === 1)).toBe(true);
    expect(bend(sound)).toBeLessThan(2 * notesBend);
  }
});

const isLateEvery100 = (index: number) => index % 100 === 99;
test("a page that's slow to make a source leaves no hole between the last sound and the new one", () => {
  for (const makesMs of [4, 6]) {
    const { sound, layers, late } = playSources(
      arrivals(2000, (index) => (isLateEvery100(index) ? 18 : 0.3)),
      () => 0,
      undefined,
      -1,
      undefined,
      (index) => (isLateEvery100(index) ? makesMs : 0)
    );
    expect(late).toBe(0);
    expect(layers.every((count) => count === 1)).toBe(true);
    expect(bend(sound)).toBeLessThan(0.04);
  }
});

test("a page that holds the sound's graph right after it has planned leaves no hole", () => {
  for (const heldMs of [0, 25])
    for (let index = 200; index < 206; index++) {
      const { sound, layers, late } = playSources(
        arrivals(230, (at) => (at * 7) % 9),
        () => 0,
        undefined,
        -1,
        undefined,
        undefined,
        (at) => (at === index ? heldMs : at === index + 2 ? 30 : 0)
      );
      expect(late).toBe(0);
      expect(layers.every((count) => count === 1)).toBe(true);
      expect(bend(sound)).toBeLessThan(0.04);
    }
});

const beBrowser = (value: string) =>
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value,
  });
test("Firefox plays the same from the page, though it takes what a buffer holds as it's set", async () => {
  const { userAgent } = navigator;
  beBrowser("Firefox/146.0");
  const path = "../src/client/session/live-sources?firefox";
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- The page is loaded anew, as in Firefox, and an address like this has no type.
  const page: typeof import("../src/client/session/live-sources") =
    await import(path).finally(() => beBrowser(userAgent));
  const chunks = arrivals(800, (index) => (index % 97 === 0 ? 28 : 0.3)),
    soundOf = (player?: typeof createLiveSources) =>
      playSources(
        chunks,
        () => 0,
        undefined,
        -1,
        undefined,
        undefined,
        undefined,
        player
      ).sound;
  expect(soundOf(page.createLiveSources)).toEqual(soundOf());
});

test("a stream that starts anew on the page's player ends the old one, without a click", () => {
  for (let chunk = 1000; chunk < 1009; chunk += 2) {
    const { sound, layers, late } = playSources(
        arrivals(1200, (index) =>
          index % 40 === 39 && index < chunk ? 30 : 0.3
        ),
        () => 0,
        undefined,
        chunk
      ),
      [silence, ...others] = silences(sound);
    expect(late).toBe(0);
    expect(layers.every((count) => count <= 1)).toBe(true);
    expect(silence).toBeWithin(30, 80);
    expect(others).toEqual([]);
    expect(bend(sound)).toBeLessThan(0.04);
  }
});

test("a stream that starts anew while the page is slow doesn't sound together with the old one", () => {
  for (let chunk = 1000; chunk < 1009; chunk++) {
    const { layers, late, sound } = playSources(
      arrivals(1200, (index) =>
        index % 40 === 39 && index < chunk ? 30 : 0.3
      ),
      () => 0,
      undefined,
      chunk,
      undefined,
      (index) => (index === chunk ? 4 : 0)
    );
    expect(late).toBe(0);
    expect(layers.every((count) => count <= 1)).toBe(true);
    expect(bend(sound)).toBeLessThan(0.04);
  }
});
