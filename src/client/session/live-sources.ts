import type { LiveChunk } from "@avoid.quest/media/sync";
import { createLiveHider, type Place } from "./live-hider";

// Plays the hider's sound through buffers the page starts itself, where an AudioWorklet can't play well (sendspin.ts
// playsWorklets). It plans ahead, with what hides a stall, and takes back what isn't due yet once the next chunks are
// there. So the sound goes on while the page is held up.
const block = 48;
// The hider's place at each block of the last second, to go back to.
const blocks = 1024;
// The most it plans at once. The rest waits for the next time.
const longest = 160 * block;
// It plans anew once less than this is left of the chunks it has: a phone's page may take 20 ms to get to it. With each
// chunk it would be busy with little else.
const enough = 24 * block;
// It plans this far ahead, as long as a phone holds its page up. Just after the page is seen again that's up to 130 ms, on
// top of the wait for the next chunk and of the plan's own time.
const reach = 48 * block;
const reachBack = 140 * block;
// The step from one plan to the next has settled after this long.
const settles = 2 * block;
// Firefox takes what a buffer holds as it's set, where the standard says as its source starts.
const takesAsSet = /Firefox/.test(globalThis.navigator?.userAgent ?? "");

// from: the frame its buffer begins at. end: of its sound, or of the 2 ms it dies away in where nothing follows in time.
type Piece = { source: AudioBufferSourceNode; buffer: AudioBuffer; from: number; end: number };

// keeps: its chunks' arrays are used again (live-ring.ts).
export function createLiveSources(context: AudioContext, output: AudioNode, keeps = false) {
  const rate = context.sampleRate,
    hider = createLiveHider(),
    places: Place[] = Array.from({ length: blocks }, () => hider.save()),
    sound = [0, 1].map(() => new Float32Array(longest + settles)),
    parts = Array.from({ length: longest / block }, (_, i) =>
      sound.map((channel) => channel.subarray(i * block, (i + 1) * block)),
    );
  // What was started and may still sound. It holds what the hider has up to `known`, and from there to `end` what hides
  // the next chunk.
  const pieces: Piece[] = [];
  // The next to start, connected and with a buffer already. Chrome's sound takes in neither a connection nor a buffer while
  // the page holds its graph, up to 22 ms on a phone, as it deletes all the sources it has collected. One connected just
  // before would stay silent, though the one before it stops in time. Four, as a page that was held up may plan twice in a
  // row for the chunks that waited, and starts two at a time.
  const spares: Pick<Piece, "source" | "buffer">[] = [];
  let known = 0,
    end = 0,
    came: { chunk: LiveChunk; at: number }[] = [],
    timer: ReturnType<typeof setTimeout> | undefined;

  // The first frame that can still change. The page's clock stands while a callback is rendered.
  const changeable = () =>
    (Math.ceil(((context.currentTime + context.baseLatency) * rate + 128) / block) + 1) * block;
  // Starts the hider's sound from a frame on: what it has where chunks came, and what hides the next one up to a frame.
  const plan = (from: number, to: number, isNew = false) => {
    let count = 0;
    if (isNew) known = from;
    // What was started has ended: the page was held up for longer than it had planned.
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
  // What was started before may not lead to this plan's sound: it hid what this one has, or has ended. The step between
  // them settles.
  const meet = (now: number, from: number) => {
    const last = pieces.find((piece) => piece.end >= now),
      heard = (side: number) => last?.buffer.getChannelData(side)[now - last.from - 1] ?? 0;
    hider.restore(places[(now / block) % blocks]!);
    if (hider.meet(heard(0), heard(1)))
      for (let at = now; at < Math.min(now + settles, end); at += block) {
        hider.save(places[(at / block) % blocks]);
        hider.render(at, parts[(at - from) / block]!);
      }
    hider.restore(places[(end / block) % blocks]!);
  };
  const makeSpare = () => {
    // A buffer that has been played is filled again. New ones leave garbage, and collecting that holds the page up.
    const played = pieces.findIndex((piece) => piece.end < context.currentTime * rate),
      buffer =
        pieces[played]?.buffer ?? context.createBuffer(sound.length, longest + settles, rate),
      source = new AudioBufferSourceNode(context);
    if (played >= 0) pieces.splice(played, 1);
    source.connect(output);
    if (!takesAsSet) source.buffer = buffer;
    spares.push({ source, buffer });
  };
  for (let i = 0; i < 4; i++) makeSpare();
  // Puts the new plan in the place of the last one.
  const start = (from: number) => {
    // Planning may have taken longer than there was. From here on it's quick: were it slow, the last plan's sound would
    // have ended before this one's is there.
    const at = Math.max(from, changeable());
    if (at >= end) return;
    const { source, buffer } = spares.shift()!;
    meet(at, from);
    const length = end - from;
    sound.forEach((channel, side) => {
      for (let i = 0; i < settles; i++)
        channel[length + i] = channel[length - 1]! * (1 - i / settles);
      buffer.copyToChannel(channel.subarray(at - from, length + settles), side);
    });
    source.buffer ??= buffer;
    for (const piece of pieces) {
      if (piece.end <= at) continue;
      piece.source.stop(at / rate);
      // A later stop would let it sound for longer again.
      piece.end = at;
    }
    // Chrome rounds the length up, and what follows in a buffer that's filled again is old sound. The last frame of what
    // settles is next to silent, so it can go.
    source.start(at / rate, 0, (end - at + settles - 1) / rate);
    pieces.push({ source, buffer, from: at, end: end + settles });
    makeSpare();
  };
  const takeBack = (from: number) => {
    if (from < end) hider.restore(places[(from / block) % blocks]!);
  };
  // Plans what's there with the chunks that came since, at once, and what hides the next one, as far as the page may be held
  // up, and further while none comes.
  const planAnew = () => {
    clearTimeout(timer);
    const earliest = changeable(),
      furthest = earliest + (hider.isBack(earliest) ? reachBack : reach);
    if (came.length) {
      const from = Math.max(earliest, Math.min(end, hider.isFar(end) ? earliest : known));
      takeBack(from);
      for (const { chunk, at } of came.splice(0)) {
        hider.push(chunk, at);
        // The hider has a copy. A phone's browser would keep the chunk until it collects all its garbage, and does that
        // the sooner the more there is: it holds up the page, the Worker and the sound's own thread.
        if (!keeps) for (const { buffer } of chunk.channels) (buffer as ArrayBuffer).transfer?.(0);
      }
      // Both in one buffer, as each start costs a phone much and leaves garbage. With little left before it, what's there
      // goes out first.
      plan(from, known - earliest < enough / 3 ? 0 : furthest, true);
    }
    plan(Math.max(end, earliest), furthest);
    // Again before little is left of what's there, or else of what hides the next chunk.
    if (hider.isQuiet || context.state !== "running") return;
    const until = known - earliest > enough ? known : end;
    timer = setTimeout(planAnew, ((until - earliest - enough) / rate) * 1000);
  };

  return {
    takeStats: hider.takeStats,
    // The chunks that wait to be planned.
    get length() {
      return came.length;
    },
    // A chunk that follows the last one, as it comes. A context that waits for a tap plays nothing: what it was given would
    // pile up, and its arrays may be used again.
    push(chunk: LiveChunk) {
      if (context.state === "running") came.push({ chunk, at: changeable() });
      else came = [];
    },
    // Once for all that came. They can wait while enough of the sound before them is planned.
    planIfDue() {
      if (came.length && (known - changeable() <= enough || hider.isFar(end))) planAnew();
    },
    // The page is seen again.
    comesBack() {
      hider.comesBack(changeable());
      planAnew();
    },
    reset() {
      clearTimeout(timer);
      const from = changeable();
      takeBack(from);
      hider.reset();
      // The last of its sound settles. Where the page took too long for that, the next plan stops what still sounds.
      plan(from, Infinity);
      came = [];
      known = end = 0;
    },
  };
}
