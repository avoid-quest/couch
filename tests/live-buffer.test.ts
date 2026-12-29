import { expect, test } from "bun:test";
import { followArrivals, followLoss, noLoss } from "../src/client/session/live-buffer";
import { createLiveLead } from "../src/server/live-lead";
import { recurringMs } from "../src/shared/live-need";

const repeat = (count: number, ms: number) => Array<number>(count).fill(ms);
// What a listener adds for its arrivals after each of these seconds, from what it measured before its first sound.
const follow = (firstMs: number, secondsMs: number[]) => {
  let networkMs: number | undefined = firstMs;
  return secondsMs.map(
    (_, i) => (networkMs = followArrivals(networkMs, secondsMs.slice(0, i + 1))!),
  );
};

test("a listener starts from the lateness that recurred in its first half second, and spare for what scatters", () => {
  expect(followArrivals(undefined, [3, 4, 2, 5])).toBeUndefined();
  expect(followArrivals(undefined, [3, 9, 2, 9, 2])).toBe(13);
  // One stall doesn't set it, even one that drains across two tenths.
  expect(followArrivals(undefined, [2, 2, 300, 290, 2])).toBe(7);
  // Only the last five tenths count: an output may take longer to settle.
  expect(followArrivals(undefined, [300, 300, 2, 2, 2, 2, 2])).toBe(7);
  // Arrivals the synced clock puts before Core sent them add nothing.
  expect(followArrivals(undefined, repeat(5, -2))).toBe(7);
  // Up to 7 ms, as on a cable, it needs nothing more. Beyond, twice as much to spare, 12 ms at most.
  expect([0, 6, 7, 8, 10, 44].map((ms) => followArrivals(undefined, repeat(5, ms)))).toEqual([
    7, 7, 7, 10, 16, 56,
  ]);
});

// It runs every half second on Core's audio thread, where listing all pairs held the sound up.
test("the lateness that recurs is found without listing every pair of readings", () => {
  const byPairs = (latestMs: number[], apart: number) =>
    Math.max(
      ...latestMs.flatMap((ms, i) => latestMs.slice(i + apart).map((other) => Math.min(ms, other))),
    );
  for (let length = 0; length < 40; length++) {
    const latestMs = Array.from({ length }, (_, i) => (i * 7919 + length * 104_729) % 31);
    for (const apart of [1, 2, 5, 10])
      expect(recurringMs(latestMs, apart)).toBe(byPairs(latestMs, apart));
  }
  // An hour of half seconds has 26 million pairs, more than fit in a call.
  expect(
    recurringMs(
      Array.from({ length: 7200 }, (_, i) => i % 1000),
      10,
    ),
  ).toBe(999);
});

test("a phone whose Wi-Fi wakes up measures until that's over, for a second and a half at most", () => {
  // As the lab's phone after a press: held back at first, and once more half a second later.
  const tenths = [66, 77, 12, 9, 8, 62, 72];
  const measured = (count: number) => followArrivals(undefined, tenths.slice(0, count));
  expect([5, 6, 7].map(measured)).toEqual([undefined, undefined, 22]);
  const falling = Array.from({ length: 20 }, (_, tenth) => 200 - 10 * tenth);
  expect(followArrivals(undefined, falling.slice(0, 14))).toBeUndefined();
  expect(followArrivals(undefined, falling.slice(0, 15))).toBe(92);
});

test("a listener's need rises as soon as lateness comes back, and one stall doesn't raise it", () => {
  const stall = (atS: number[], seconds: number) =>
    Array.from({ length: seconds }, (_, second) => (atS.includes(second) ? 60 : 4));
  expect(new Set(follow(12, stall([20], 120)))).toEqual(new Set([12]));
  const twice = follow(12, stall([20, 40], 60));
  expect(twice[39]).toBe(12);
  expect(twice[40]).toBe(72);
});

test("a listener's need stays for a stall that comes every 20 seconds, and falls a minute after the last but one", () => {
  const seconds = Array.from({ length: 300 }, (_, second) =>
      second % 20 === 0 && second <= 200 ? 60 : 4,
    ),
    needs = follow(12, seconds);
  expect(new Set(needs.slice(20, 240))).toEqual(new Set([72]));
  expect(needs[240]).toBe(7);
});

test("a need that measured a phone's Wi-Fi waking up falls once its arrivals are calm", () => {
  expect(follow(128, repeat(5, 4))).toEqual([128, 128, 128, 128, 7]);
  // Not for a few ms: each move changes the sound's speed for a while.
  expect(follow(12, repeat(100, 4)).at(-1)).toBe(12);
});

test("a connection that breaks off for seconds holds nobody back for seconds", () => {
  const seconds = [...repeat(20, 4), 3000, ...repeat(15, 4), 2800, ...repeat(9, 4)];
  // 130 ms later than usual at most, and 12 ms.
  expect(follow(12, seconds).at(-1)).toBe(146);
  // One that's always late waits for all of it.
  expect(follow(12, repeat(5, 400)).at(-1)).toBe(412);
});

test("a burst of stalls that's over within five seconds moves nobody, a longer one does while it lasts", () => {
  const burst = (seconds: number) =>
    follow(7, [...repeat(30, 4), ...repeat(seconds, 90), ...repeat(60, 4)]);
  // A phone's roam scan, 60 to 110 ms late every 0.3 s.
  expect(new Set(burst(3))).toEqual(new Set([7]));
  expect(new Set(burst(5))).toEqual(new Set([7]));
  expect(burst(11).slice(34, 36)).toEqual([7, 102]);
});

test("eight seconds running that all lost sound add 10 ms, 130 at most", () => {
  const after = (seconds: boolean[]) => seconds.reduce(followLoss, noLoss).addedMs;
  const lost = (count: number) => Array<boolean>(count).fill(true);
  expect(after(lost(7))).toBe(0);
  expect(after(lost(8))).toBe(10);
  expect(after(lost(15))).toBe(10);
  expect(after(lost(16))).toBe(20);
  // Seven of eight, over and over, are the network's.
  expect(after(Array.from({ length: 100 }, (_, second) => second % 8 > 0))).toBe(0);
  expect(after([...lost(8), ...Array<boolean>(1000).fill(false)])).toBe(10);
  expect(after(lost(1000))).toBe(130);
});

// Seconds of chunks on one wire that took `ms` from capture to Core, one each tenth: the first reading
// is the encoder's start, which doesn't count, and the last chunk only closes the reading before it.
const measure = (
  lead: ReturnType<typeof createLiveLead>,
  ms: number,
  from = 0,
  seconds = 6,
  wire: "opus" | "pcm" = "opus",
) => {
  for (let atMs = from * 1000; atMs < (from + seconds + 1) * 1000; atMs += 100)
    lead.arrived(wire, (atMs - ms) * 1000, atMs * 1000);
};

// A second like the others, but one chunk took `lateMs`.
const oneLate = (
  lead: ReturnType<typeof createLiveLead>,
  ms: number,
  lateMs: number,
  atS: number,
) => {
  for (let tenth = 0; tenth < 10; tenth++) {
    const atMs = atS * 1000 + tenth * 100;
    lead.arrived("opus", (atMs - (tenth === 7 ? lateMs : ms)) * 1000, atMs * 1000);
  }
};

test("one listener's need moves nobody else", () => {
  const lead = createLiveLead();
  measure(lead, 12);
  expect(lead.leadMs("earbuds", "opus", 75)).toBe(87);
  expect(lead.leadMs("bluetooth", "opus", 200)).toBe(212);
  expect(lead.leadMs("earbuds", "opus", 75)).toBe(87);
});

test("Core's measured input-side time counts towards each listener's need", () => {
  const lead = createLiveLead();
  measure(lead, 30);
  expect(lead.leadMs("phone", "opus", 80)).toBe(110);
});

test("a listener waits at 0 for the input side, then moves once, within a second", () => {
  const lead = createLiveLead();
  // The encoder's start: its backlog arrives late and doesn't count.
  lead.arrived("opus", 0, 300_000);
  for (const atMs of [800, 1000, 1200]) lead.arrived("opus", (atMs - 15) * 1000, atMs * 1000);
  expect(lead.leadMs("phone", "opus", 75)).toBe(0);
  lead.arrived("opus", 1_285_000, 1_300_000);
  expect(lead.leadMs("phone", "opus", 75)).toBe(90);
});

test("each wire has its own input-side time", () => {
  const lead = createLiveLead();
  measure(lead, 40, 0, 6, "opus");
  measure(lead, 10, 0, 6, "pcm");
  expect(lead.leadMs("phone", "opus", 75)).toBe(115);
  expect(lead.leadMs("laptop", "pcm", 75)).toBe(85);
});

test("a listener moves later at once and sooner by 2 ms a second", () => {
  const lines: string[] = [];
  let now = 0;
  const lead = createLiveLead(
    (line) => lines.push(line),
    () => now,
  );
  measure(lead, 10);
  expect(lead.leadMs("phone", "opus", 112, "Phone")).toBe(122);
  const places: number[] = [];
  for (now = 1000; now <= 13_000; now += 1000)
    places.push(lead.leadMs("phone", "opus", 90, "Phone"));
  expect(places).toEqual([120, 118, 116, 114, 112, 110, 108, 106, 104, 102, 100, 100, 100]);
  expect(lead.leadMs("phone", "opus", 95, "Phone")).toBe(105);
  expect(lines).toContain(
    'live listener "Phone" opus: declares 90 ms, input side 10 ms, plays 100 ms after capture, on its way there from 102 ms',
  );
  // It's placed anew when it comes back.
  lead.left("phone");
  expect(lead.leadMs("phone", "opus", 0)).toBe(10);
});

test("one stall in a capture's first second doesn't keep everyone later", () => {
  // Core gets what came in between at the end of it. The second leaves only two tenths of its reading with chunks.
  for (const [fromMs, toMs] of [
    [700, 800],
    [500, 900],
  ] as const) {
    const lead = createLiveLead();
    for (let atMs = 0; atMs <= 1500; atMs += 20)
      lead.arrived("opus", (atMs - 10) * 1000, (atMs > fromMs && atMs < toMs ? toMs : atMs) * 1000);
    expect(lead.leadMs("wired", "opus", 40)).toBe(50);
  }
});

test("two stalls just after a capture begins don't keep everyone later", () => {
  // They leave three readings in a row with chunks in fewer than three of their tenths.
  const stalls = [
    [190, 700],
    [1190, 700],
  ] as const;
  const lead = createLiveLead();
  for (let atMs = 0; atMs <= 3500; atMs += 20) {
    const [fromMs, ms] = stalls.find(([from, ms]) => atMs > from && atMs < from + ms) ?? [atMs, 0];
    lead.arrived("opus", (atMs - 10) * 1000, (fromMs + ms) * 1000);
  }
  expect(lead.leadMs("wired", "opus", 40)).toBe(50);
});

test("a source that sends only four times a second is heard too", () => {
  // Each half second has chunks in only two of its tenths.
  for (const everyMs of [240, 250]) {
    const lead = createLiveLead();
    for (let atMs = 0; atMs <= 2200; atMs += everyMs)
      for (let ms = everyMs - 20; ms >= 0; ms -= 20)
        lead.arrived("opus", (atMs - 10 - ms) * 1000, atMs * 1000);
    expect(lead.leadMs("wired", "opus", 40)).toBe(everyMs - 10 + 40);
  }
});

test("one slow second doesn't move the input-side time", () => {
  const lead = createLiveLead();
  measure(lead, 10);
  lead.arrived("opus", 6_000_000, 6_900_000);
  measure(lead, 10, 7);
  expect(lead.leadMs("wired", "opus", 40)).toBe(50);
});

test("the input side follows what nine in ten half seconds stay under, up and down", () => {
  const lead = createLiveLead();
  measure(lead, 16, 0, 40);
  expect(lead.leadMs("linux", "opus", 95)).toBe(111);
  // A chunk that's 5 ms late once or twice a minute moves nobody, nor does a slow second.
  for (const atS of [41, 60]) {
    oneLate(lead, 16, 21, atS);
    measure(lead, 16, atS + 1, 17);
    expect(lead.leadMs("laptop", "opus", 95)).toBe(111);
  }
  measure(lead, 25, 79, 0);
  measure(lead, 16, 80, 9);
  expect(lead.leadMs("laptop", "opus", 95)).toBe(111);
  // A slow spell moves everybody, as long as it's in the last minute.
  measure(lead, 30, 90, 9);
  expect(lead.leadMs("phone", "opus", 95)).toBe(125);
  measure(lead, 16, 100, 70);
  expect(lead.leadMs("tablet", "opus", 95)).toBe(111);
  // Nobody waits for an encoder that falls seconds behind: 130 ms more than usual at most.
  measure(lead, 3000, 171, 12);
  expect(lead.leadMs("late", "opus", 95)).toBe(95 + 16 + 130);
});

test("an upload whose Wi-Fi stalls every ten seconds is waited for beyond the 7 ms every listener has", () => {
  const lead = createLiveLead();
  measure(lead, 16, 0, 12);
  for (const atS of [13, 23]) {
    expect(lead.leadMs("phone", "opus", 95)).toBe(111);
    oneLate(lead, 16, 76, atS);
    measure(lead, 16, atS + 1, 8);
  }
  expect(lead.leadMs("phone", "opus", 95)).toBe(95 + 76 - 7);
});

test("a listener waits for its need, then plays at it to the millisecond", () => {
  const lines: string[] = [];
  const lead = createLiveLead((line) => lines.push(line));
  measure(lead, 26);
  // Not measured yet: it waits at 0, where Core sends it nothing.
  expect(lead.leadMs("phone", "opus", undefined, "Phone")).toBe(0);
  expect(lead.leadMs("phone", "opus", 55, "Phone")).toBe(81);
  expect(lead.leadMs("laptop", "opus", 58, "Laptop")).toBe(84);
  expect(lead.leadMs("wired", "opus", 47, "Wired")).toBe(73);
  expect(lead.leadMs("phone", "opus", 55, "Phone")).toBe(81);
  expect(lines).toEqual([
    "live input side opus: 26 ms",
    'live listener "Phone" opus: declares 55 ms, input side 26 ms, plays 81 ms after capture',
    'live listener "Laptop" opus: declares 58 ms, input side 26 ms, plays 84 ms after capture',
    'live listener "Wired" opus: declares 47 ms, input side 26 ms, plays 73 ms after capture',
  ]);
});

test("a restarted capture keeps its input side until the new encoder's is measured", () => {
  const lines: string[] = [];
  const lead = createLiveLead((line) => lines.push(line));
  measure(lead, 26);
  expect(lead.leadMs("phone", "opus", 55, "Phone")).toBe(81);
  lead.restart();
  // Listeners play again at once, where the last input side puts them.
  expect(lead.leadMs("phone", "opus", 55, "Phone")).toBe(81);
  // The new encoder's own, once measured, replaces it, lower or not.
  measure(lead, 10, 100, 2);
  expect(lead.leadMs("laptop", "opus", 55, "Laptop")).toBe(65);
  expect(lines).toContain("live input side opus: 10 ms");
});

test("a listener's log line comes at most every ten seconds unless it rose by more than 5 ms", () => {
  const lines: string[] = [];
  let now = 0;
  const lead = createLiveLead(
    (line) => lines.push(line),
    () => now,
  );
  measure(lead, 26);
  lines.length = 0;
  for (let flip = 0; flip < 100; flip++) lead.leadMs("phone", "opus", flip % 2 ? 50 : 55, "Phone");
  expect(lines).toHaveLength(1);
  now = 10_000;
  lead.leadMs("phone", "opus", 57, "Phone");
  // Much later is always logged.
  lead.leadMs("phone", "opus", 80, "Phone");
  expect(lines).toHaveLength(3);
  // Leaving and joining again at the same place isn't.
  lead.left("phone");
  lead.leadMs("phone", "opus", 80, "Phone");
  expect(lines).toHaveLength(3);
});
