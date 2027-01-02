/* oxlint-disable typescript/no-non-null-assertion -- It runs for all the sound that plays, and a check in place of each `!` would cost time there. */
import type { LiveChunk } from "@avoid.quest/media/sync";

import { createLiveHider, type Place } from "./live-hider";

const block = 48;
const blocks = 1024;
const longest = 160 * block;
const enough = 24 * block;
const reach = 48 * block;
const reachBack = 140 * block;
const settles = 2 * block;
const takesAsSet = /Firefox/u.test(globalThis.navigator?.userAgent ?? "");

type Piece = {
  source: AudioBufferSourceNode;
  buffer: AudioBuffer;
  from: number;
  end: number;
};

export function createLiveSources(
  context: AudioContext,
  output: AudioNode,
  keeps = false
) {
  const rate = context.sampleRate,
    hider = createLiveHider(),
    places: Place[] = Array.from({ length: blocks }, () => hider.save()),
    sound = [0, 1].map(() => new Float32Array(longest + settles)),
    parts = Array.from({ length: longest / block }, (_, i) =>
      sound.map((channel) => channel.subarray(i * block, (i + 1) * block))
    );
  const pieces: Piece[] = [];
  const spares: Pick<Piece, "source" | "buffer">[] = [];
  let known = 0,
    end = 0,
    came: { chunk: LiveChunk; at: number }[] = [],
    timer: ReturnType<typeof setTimeout> | undefined;

  const changeable = () =>
    (Math.ceil(
      ((context.currentTime + context.baseLatency) * rate + 128) / block
    ) +
      1) *
    block;
  const plan = (from: number, to: number, isNew = false) => {
    let count = 0;
    if (isNew) known = from;
    if (from > (pieces.at(-1)?.end ?? 0) - settles) hider.stopped();
    while (count < parts.length) {
      const at = from + count * block;
      if (isNew && known === at && hider.left >= block) known += block;
      else if (at >= to) break;
      hider.save(places[(at / block) % blocks]);
      hider.render(at, parts[count]!);
      if (hider.isQuiet) break;
      count++;
    }
    end = from + count * block;
    hider.save(places[(end / block) % blocks]);
    if (count) start(from);
  };
  const meet = (now: number, from: number) => {
    const last = pieces.find((piece) => piece.end >= now),
      heard = (side: number) =>
        last?.buffer.getChannelData(side)[now - last.from - 1] ?? 0;
    hider.restore(places[(now / block) % blocks]!);
    if (hider.meet(heard(0), heard(1)))
      for (let at = now; at < Math.min(now + settles, end); at += block) {
        hider.save(places[(at / block) % blocks]);
        hider.render(at, parts[(at - from) / block]!);
      }
    hider.restore(places[(end / block) % blocks]!);
  };
  const makeSpare = () => {
    const played = pieces.findIndex(
        (piece) => piece.end < context.currentTime * rate
      ),
      buffer =
        pieces[played]?.buffer ??
        context.createBuffer(sound.length, longest + settles, rate),
      source = new AudioBufferSourceNode(context);
    if (played >= 0) pieces.splice(played, 1);
    source.connect(output);
    if (!takesAsSet) source.buffer = buffer;
    spares.push({ source, buffer });
  };
  for (let i = 0; i < 4; i++) makeSpare();
  const start = (from: number) => {
    const at = Math.max(from, changeable());
    if (at >= end) return;
    const { source, buffer } = spares.shift()!;
    meet(at, from);
    const length = end - from;
    for (let side = 0; side < sound.length; side++) {
      const channel = sound[side]!;
      for (let i = 0; i < settles; i++)
        channel[length + i] = channel[length - 1]! * (1 - i / settles);
      buffer.copyToChannel(channel.subarray(at - from, length + settles), side);
    }
    source.buffer ??= buffer;
    for (const piece of pieces) {
      if (piece.end <= at) continue;
      piece.source.stop(at / rate);
      piece.end = at;
    }
    source.start(at / rate, 0, (end - at + settles - 1) / rate);
    pieces.push({ source, buffer, from: at, end: end + settles });
    makeSpare();
  };
  const takeBack = (from: number) => {
    if (from < end) hider.restore(places[(from / block) % blocks]!);
  };
  const planAnew = () => {
    clearTimeout(timer);
    const earliest = changeable(),
      furthest = earliest + (hider.isBack(earliest) ? reachBack : reach);
    if (came.length) {
      const from = Math.max(
        earliest,
        Math.min(end, hider.isFar(end) ? earliest : known)
      );
      takeBack(from);
      for (const { chunk, at } of came.splice(0)) {
        hider.push(chunk, at);
        if (!keeps)
          for (const { buffer } of chunk.channels)
            // oxlint-disable-next-line typescript/consistent-type-assertions -- This sound is never in shared memory, which the type leaves open.
            (buffer as ArrayBuffer).transfer?.(0);
      }
      plan(from, known - earliest < enough / 3 ? 0 : furthest, true);
    }
    plan(Math.max(end, earliest), furthest);
    if (hider.isQuiet || context.state !== "running") return;
    const until = known - earliest > enough ? known : end;
    timer = setTimeout(planAnew, ((until - earliest - enough) / rate) * 1000);
  };

  return {
    takeStats: hider.takeStats,
    get length() {
      return came.length;
    },
    push(chunk: LiveChunk) {
      if (context.state === "running") came.push({ chunk, at: changeable() });
      else came = [];
    },
    planIfDue() {
      if (came.length && (known - changeable() <= enough || hider.isFar(end)))
        planAnew();
    },
    comesBack() {
      hider.comesBack(changeable());
      planAnew();
    },
    reset() {
      clearTimeout(timer);
      const from = changeable();
      takeBack(from);
      hider.reset();
      plan(from, Infinity);
      came = [];
      known = end = 0;
    },
  };
}
