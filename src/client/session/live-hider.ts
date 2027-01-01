import { noStats, type LiveChunk } from "@avoid.quest/media/sync";

// Plays Live's chunks as one sound with little in hand, and hides what comes late instead of waiting for all of it.
// Where the next sound isn't there yet it goes back by a stretch that fits and plays on from there: the listener is
// that much later. Once more was in hand than needed for a while it plays a little faster, and leaves a fitting stretch
// out where it's far too much. So the delay follows the air within seconds, up and down. A longer stall fades out.
// (WebRTC's NetEq does the same for speech: its expand.cc and accelerate.cc.)
// On the audio thread of Couch's player (live-worklet.ts), and ahead of it where the page starts buffers itself
// (live-sources.ts). Frames count at 48 kHz, Core's wire and the rate the context opens at.
const ms = 48;
// What stays in hand: beyond the latest chunk of these last two seconds, half of how far they lie apart, 5 ms at most.
const memory = 20;
const partFrames = 100 * ms;
const mostSpare = 5 * ms;
// And this much at least, as on a cable.
const leastInHand = 7 * ms;
// A chunk this much later than those is hidden and not waited for, unless one comes that late again within those two
// seconds.
const stray = 5 * ms;
// This soon after it, it's still the same stall: as Chrome collects a phone's garbage the page stands still, and right
// after that once more, to delete the sources it has played. That one's chunks mostly came 20 to 84 ms after the first's,
// and longer would only keep it from learning sooner that the air is worse now.
const sameStall = 100 * ms;
// What a stall held comes sooner and sooner, and tells nothing about the air. Once this much sound came no sooner any
// more it has learned how late chunks are now, also before its first sound. More of it made nothing better on recorded
// phones and cables.
const learns = 50 * ms;
// As a page is seen again, Chrome on Android may style all of it anew. Couch's was held up one to three times in the first
// 0.6 s, mostly for 30 to 130 ms, once for 290. This soon after, so many aren't waited for. More are the Wi-Fi's.
const returns = 1000 * ms;
const holds = 3;
// A stretch that's played again or left out.
const least = 5 * ms;
const most = 20 * ms;
const mostLeftOut = 60 * ms;
// It goes back this much before the sound runs out, so that both sides are there to blend. A chunk that comes by the
// time they have blended turns that round. A worklet waits for the callback the sound ends in: none comes within that.
const ahead = 1.5 * ms;
// Too much in hand: it plays this much faster, which Sendspin allows, and slower with too little, as where the output's
// clock runs faster than the capture's. A stretch goes from here on.
const speed = 0.005;
const farTooMuch = 15 * ms;
// The two sides of what's left out have to fit this well, for half a second. Then the best there is goes.
const fits = 0.8;
const patience = 500 * ms;
const pause = 50 * ms;
// A stall is hidden this long; what's repeated longer is heard as such. So from there on it dies away over this long. The
// next sound comes in over 5 ms, at the delay from before the stall.
const hides = 40 * ms;
const fadeOut = 120 * ms;
// It comes from this much of the last sound: more than a beat, so that there's mostly a stretch in it without a hit.
const furthestBack = 6 * fadeOut;
// Where exactly that begins is up to the fit, within this much.
const loose = 10 * ms;
const fadeIn = 5 * ms;
// It never falls further behind the soonest chunk than this: from there on a stall isn't hidden. Further only where the
// air is like that all the time, as where a Wi-Fi brings its packets in bursts, or at the third such stall within seconds:
// this much further than it has learned, as bursts aren't regular.
const mostDelay = 90 * ms;
const uneven = 50 * ms;
// How much sound two places are compared by: up to the end of the blend into what's played again, and after what's left
// out.
const heard = 4 * ms;
const overlap = 5 * ms;
// A step between two sounds goes over this many frames.
const settles = 2 * ms;
// A step nobody hears, as a buffer's samples are rounded.
const noStep = 1e-4;
const channels = 2;
const size = 1 << 17;
const mask = size - 1;

// Everything that playing changes, so that the page can plan ahead and take it back.
const atRest = () => ({
  // Before its first sound, and after a stall too long to hide.
  isSilent: true,
  // The stall is too long to hide: what it repeats dies away, unless the next sound is there before that.
  isDying: false,
  // The frame of sound that's played next, and how far past it.
  next: 0,
  part: 0,
  gain: 0,
  // Where the sound ran out (-1: it hasn't), how much was repeated since, and by which stretch last.
  dryAt: -1,
  repeated: 0,
  stretch: 0,
  // Since when far too much is in hand, and when it last looked for a stretch to leave out.
  since: -1,
  lookedAt: -1e9,
  // The stretch that's being left out, or played again (less than 0), over how long, and how much of that is to come.
  leaves: 0,
  length: 1,
  change: 0,
  // The step that's settling, per channel, and what was heard last.
  settling: 0,
  step0: 0,
  step1: 0,
  last0: 0,
  last1: 0,
  // How often it fell silent.
  lost: 0,
});
export type Place = ReturnType<typeof atRest>;

export function createLiveHider(callback = Infinity) {
  // The last 2.7 s of sound by frame, and both channels' sum, which places are compared by.
  const sound = Array.from({ length: channels }, () => new Float32Array(size)),
    sum = new Float32Array(size);
  // How loud the louder side gets in each 10 ms of the last 1.3 s, and which of those is the newest. What dies away is
  // chosen by that: reading all the sound for it takes longer than an output's callback has.
  const peaks = new Float32Array(128);
  let newest = 0;
  // Where this stream's sound begins, and ends (-1: there's none).
  let begin = 0,
    end = -1;
  // How late the chunks of each tenth of a second came, at most and at least.
  const latest = new Float64Array(memory),
    soonest = new Float64Array(memory);
  let tenth = 0,
    filled = 0,
    strayAt = -Infinity,
    // When the last two stalls were that it didn't wait for.
    stalledAt = -Infinity,
    stalledBefore = -Infinity,
    // When the page that plays it was last seen again, and the stalls since.
    seenAt = -Infinity,
    stalls = 0;
  // Whether it learns, and what from: the chunks since the last one that came sooner than all before it.
  let isLearning = true,
    furthest = mostDelay;
  const learned = { frames: 0, late: 0, soon: Infinity };
  const place = atRest();
  // The silences it has told of.
  let told = 0;

  // The latest and the soonest of all those tenths, worked out once a chunk.
  const air = { late: -Infinity, soon: Infinity };
  const forget = () => {
    latest.fill(-Infinity);
    soonest.fill(Infinity);
    air.late = -Infinity;
    air.soon = Infinity;
    furthest = mostDelay;
  };
  forget();
  const count = (late: number, frames: number) => {
    filled += frames;
    if (filled > partFrames) {
      filled = 0;
      tenth = (tenth + 1) % memory;
      latest[tenth] = -Infinity;
      soonest[tenth] = Infinity;
    }
    latest[tenth] = Math.max(latest[tenth]!, late);
    soonest[tenth] = Math.min(soonest[tenth]!, late);
    let last = -Infinity,
      first = Infinity;
    for (let i = 0; i < memory; i++) {
      last = Math.max(last, latest[i]!);
      first = Math.min(first, soonest[i]!);
    }
    air.late = last;
    air.soon = first;
    // Once it's calm again the old limit holds.
    furthest = Math.max(mostDelay, Math.min(furthest, air.late - air.soon + uneven));
  };
  // The delay it needs now.
  const need = () =>
    Math.max(air.late + Math.min(mostSpare, (air.late - air.soon) / 2), air.soon + leastInHand);

  // Whether the page that plays it was seen again just now.
  const isBack = (now: number) => now - seenAt < returns;

  // Takes in how late a chunk came.
  const learn = (late: number, now: number, frames: number) => {
    const { late: known, soon } = air;
    // The output stood still: what came before tells nothing.
    if (late < known - furthest) forget();
    const isStray = late > known + stray,
      isLong = late > soon + furthest,
      since = now - (isLong ? stalledBefore : strayAt),
      isSame = (isBack(now) && stalls < holds) || (!isLong && since < sameStall);
    if (!isLearning && isStray && (isSame || since > memory * partFrames)) {
      isLearning = true;
      stalls++;
      if (isLong) [stalledBefore, stalledAt] = [stalledAt, now];
      // Chunks that keep coming late are waited for that long after the first of them.
      else if (!isSame) strayAt = now;
    }
    if (isLearning && isStray) {
      if (late < learned.soon - stray) Object.assign(learned, { frames: 0, late, soon: late });
      learned.late = Math.max(learned.late, late);
      learned.frames += frames;
      if (learned.frames < learns) return;
      forget();
      count(learned.late, 0);
      count(learned.soon, 0);
      furthest = learned.late - learned.soon + uneven;
    } else if (isLong) furthest = late - soon + uneven;
    isLearning = false;
    learned.soon = Infinity;
    count(late, frames);
  };

  // How alike two places are, from -1 to 1. every: looks at one frame in so many.
  const alike = (a: number, b: number, length: number, every: number) => {
    let ab = 0,
      aa = 1e-9,
      bb = 1e-9;
    for (let i = 0; i < length; i += every) {
      const u = sum[(a + i) & mask]!,
        v = sum[(b + i) & mask]!;
      ab += u * v;
      aa += u * u;
      bb += v * v;
    }
    return ab / Math.sqrt(aa * bb);
  };
  // The stretch between two lengths whose sides fit best: roughly, then to the frame. back: the last sound there is, which
  // blends from `at` on, against the sound a stretch before it; else the sound from `at` on against the sound a stretch after.
  const found = { stretch: 0, fit: 0 };
  const search = (at: number, from: number, to: number, back: boolean) => {
    const length = back ? heard : overlap,
      a = back ? Math.min(at + ahead, end) - length : at;
    let fit = -2,
      stretch = from;
    const look = (value: number, every: number) => {
      const b = back ? a - value : a + value;
      const score = alike(a, b, length, every);
      if (score <= fit) return;
      fit = score;
      stretch = value;
    };
    for (let value = from; value <= to; value += 6) look(value, 10);
    const near = stretch;
    fit = -2;
    for (let value = Math.max(from, near - 5); value <= Math.min(to, near + 5); value++)
      look(value, 3);
    found.stretch = stretch;
    found.fit = fit;
  };

  const read = (from: Float32Array, at: number) => {
    const value = from[at & mask]!;
    return place.part ? value + (from[(at + 1) & mask]! - value) * place.part : value;
  };
  // How loud it gets from a frame on, as it dies away, as far as it takes to tell that it's no softer than another.
  const loudest = (from: number, length: number, other: number) => {
    const first = Math.floor(from / loose);
    let most = 0;
    for (let i = 0; i * loose <= length && most < other; i++)
      most = Math.max(most, peaks[(first + i) & 127]! * (1 - (i * loose) / (fadeOut + 2 * loose)));
    return most;
  };
  // How much sound follows what it plays next, before it has to go back.
  const left = () => end - ahead - place.next;
  // The sound runs out: goes back by a stretch between two lengths, and no further than this stream's sound goes.
  const goBack = (from: number, to: number) => {
    const there = place.next + ahead - heard - begin;
    search(place.next, Math.min(from, there), Math.min(to, there), true);
    const { stretch } = found;
    // Past the sound's end the two sides stay as far apart as they were there. They come to that without a bend.
    for (const x of sound) {
      const apart = (i: number) => x[i & mask]! - x[(i - stretch) & mask]!;
      for (let i = end; i < place.next + ahead; i++)
        x[i & mask] = x[(i - stretch) & mask]! + apart(i - 1) + 0.7 * (apart(i - 1) - apart(i - 2));
    }
    place.stretch = stretch;
    place.repeated += stretch;
    place.next -= stretch;
    place.leaves = -stretch;
    place.change = place.length = ahead;
  };
  // The next sound came before the way back has blended in: that fades out again from where it is.
  const stay = () => {
    const blended = place.next - place.dryAt - place.leaves;
    if (callback < Infinity || place.dryAt < 0 || place.leaves >= 0 || blended > ahead) return;
    if (left() + place.leaves <= blended) return;
    place.next -= place.leaves;
    place.repeated += place.leaves;
    place.leaves *= -1;
    place.change = blended + 1;
  };
  // Falls silent, without a click from what was played last.
  const hush = () => {
    place.isSilent = true;
    place.isDying = false;
    place.gain = 0;
    // What died away lies further back than where the sound ran out.
    place.next = Math.max(place.next, place.dryAt);
    place.step0 = place.last0;
    place.step1 = place.last1;
    place.settling = place.last0 || place.last1 ? settles : 0;
  };
  const settle = () => {
    if (!place.settling) return 0;
    const share = place.settling-- / settles;
    return share * share * (3 - 2 * share);
  };
  // Goes on at the delay it needs: as before a stall, once all that it held is there.
  const comeBack = (now: number) => {
    const at = Math.round(now - need());
    // What dies away may still blend from one place into another, and has to blend into this before it runs out again.
    if (place.isDying && place.change) return;
    if (at < Math.max(place.next, place.dryAt)) return;
    if (end - at <= (place.isDying ? fadeIn + ahead : overlap)) return;
    // Counted only now, as a page that plans ahead takes most of the silence it plans back. What Core left out is none.
    if (place.dryAt >= 0) place.lost++;
    place.leaves = at - place.next;
    place.change = place.isDying ? fadeIn : 0;
    place.length = fadeIn;
    place.next = at;
    place.isSilent = place.isDying = false;
    place.dryAt = -1;
    place.repeated = place.stretch = 0;
  };
  // How much faster or slower it plays, having left a stretch out if far too much is in hand.
  const comeDown = (now: number, frames: number) => {
    const over = now - place.next - need(),
      there = left() - frames,
      spare = Math.floor(Math.min(over, there - overlap)),
      // More than it may be behind, once the output stood still.
      beyond = Math.ceil(now - place.next - air.soon - furthest);
    if (over < farTooMuch) place.since = -1;
    else if (place.since < 0) place.since = now;
    if (isFar(now) && !place.change && spare >= least && there - overlap >= beyond) {
      place.lookedAt = now;
      search(place.next, Math.max(least, beyond), Math.min(mostLeftOut, spare), false);
      if (found.fit >= fits || now - place.since > patience || beyond > 0) {
        place.leaves = found.stretch;
        place.next += found.stretch;
        place.change = place.length = overlap;
        place.since = -1;
      }
    }
    return over > ms && there > 2 ? speed : over < -ms ? -speed : 0;
  };
  // Whether it's time to look for a stretch to leave out, which takes sound in hand.
  const isFar = (now: number) => place.since >= 0 && now - place.lookedAt >= pause;

  return {
    // It keeps no chunk, only its sound.
    length: 0,
    // A chunk that follows the last one, as it's there for the sound from `now` on.
    push({ frame, channels: from }: LiveChunk, now: number) {
      const length = from[0]?.length ?? 0;
      if (!length) return;
      if (end < 0) {
        place.next = end = begin = frame;
        newest = Math.floor(frame / loose) - 1;
      }
      // Core left something out: that's silence, after what's in hand. It dies away and comes in again over 2 ms.
      const isApart = frame > end;
      if (isApart) {
        if (place.isSilent || place.isDying) place.dryAt = -1;
        for (const channel of [...sound, sum]) {
          const last = channel[(end - 1) & mask]!;
          for (let i = Math.max(end, frame - size); i < frame; i++)
            channel[i & mask] = last * Math.max(0, 1 - (i - end) / settles);
        }
      }
      let loud = 0,
        slot = Math.floor(frame / loose);
      for (let i = 0; i < length; i++) {
        const at = (frame + i) & mask,
          part = isApart ? Math.min(1, i / settles) : 1,
          left = from[0]![i]! * part,
          right = (from[1] ?? from[0]!)[i]! * part;
        sound[0]![at] = left;
        sound[1]![at] = right;
        sum[at] = left + right;
        loud = Math.max(loud, Math.abs(left), Math.abs(right));
        if (i + 1 < length && frame + i + 1 < (slot + 1) * loose) continue;
        while (newest < slot) peaks[(newest = Math.max(newest + 1, slot - 127)) & 127] = 0;
        peaks[slot & 127] = Math.max(peaks[slot & 127]!, loud);
        slot++;
        loud = 0;
      }
      end = Math.max(end, frame + length);
      stay();
      learn(now - frame, now, length);
    },
    // The sound that plays from frame `now` on.
    render(now: number, output: readonly Float32Array[]) {
      const frames = output[0]!.length;
      if (place.isSilent || place.isDying) comeBack(now);
      const isPlaying = !place.isSilent && !place.isDying && place.dryAt < 0,
        faster = isPlaying ? comeDown(now, frames) : 0;
      for (let i = 0; i < frames; i++) {
        if (place.dryAt >= 0 && place.next > place.dryAt + 1) {
          place.dryAt = -1;
          place.repeated = place.stretch = 0;
          place.isDying = false;
        }
        if (!place.isSilent && left() - (place.part ? 1 : 0) < Math.min(1, callback - ahead - i)) {
          if (place.dryAt < 0) place.dryAt = callback < Infinity ? end - 1 : place.next;
          // The same few milliseconds over and over would buzz, so it goes further back each time.
          const from = place.stretch ? place.stretch + 2 * ms : least,
            room = air.soon + furthest - (now + i - place.next);
          place.isDying ||= place.repeated >= hides || from > room;
          // What dies away goes back only once, by at least as long as that takes, if there's as much. A hit in it would be
          // heard twice, so it's the nearest that gets no louder than what was just played, or else the calmest.
          if (place.isDying) {
            const before = loudest(place.next - hides, hides, Infinity),
              there = Math.min(furthestBack, place.next - begin);
            let calmest = fadeOut + loose,
              softest = Infinity;
            for (let back = calmest; back <= there && softest > before; back += loose) {
              const loud = loudest(place.next - back, fadeOut + loose, softest);
              if (loud < softest) [calmest, softest] = [back, loud];
            }
            goBack(calmest - loose, calmest);
          } else goBack(from, Math.min(room, place.stretch ? from + most : most));
        }
        const rest = settle();
        if (place.isSilent) {
          output[0]![i] = place.last0 = place.step0 * rest;
          place.last1 = place.step1 * rest;
          if (output[1]) output[1][i] = place.last1;
          continue;
        }
        let value0 = read(sound[0]!, place.next),
          value1 = read(sound[1]!, place.next);
        if (place.change) {
          const old = 0.5 - 0.5 * Math.cos((Math.PI * (place.change - 0.5)) / place.length),
            at = place.next - place.leaves;
          value0 += (read(sound[0]!, at) - value0) * old;
          value1 += (read(sound[1]!, at) - value1) * old;
          place.change--;
        }
        place.gain = place.isDying
          ? Math.max(0, place.gain - 1 / fadeOut)
          : Math.min(1, place.gain + 1 / fadeIn);
        place.last0 = value0 * place.gain + place.step0 * rest;
        place.last1 = value1 * place.gain + place.step1 * rest;
        output[0]![i] = place.last0;
        if (output[1]) output[1][i] = place.last1;
        if (!place.gain) hush();
        place.next++;
        place.part += faster;
        if (place.part >= 1) {
          place.part -= 1;
          place.next++;
        } else if (place.part < 0) {
          place.part += 1;
          place.next--;
        }
      }
    },
    get isQuiet() {
      return !place.settling && place.isSilent;
    },
    isFar,
    // What dies away isn't the sound that's there: that takes its place as soon as it can.
    get left() {
      return place.isDying ? 0 : left() - 2;
    },
    // How much later than its capture's frame it plays what it plays from `now` on, in frames.
    delay: (now: number) => now - place.next - place.part,
    // Goes on from what was heard last. Whether that's another sound than it played last: the step between them settles
    // too, with what was settling.
    meet(heard0: number, heard1: number) {
      const step0 = heard0 - place.last0,
        step1 = heard1 - place.last1;
      if (Math.abs(step0) + Math.abs(step1) < noStep) return false;
      const rest = settle();
      place.step0 = place.step0 * rest + step0;
      place.step1 = place.step1 * rest + step1;
      place.settling = settles;
      place.last0 = heard0;
      place.last1 = heard1;
      return true;
    },
    // Nothing was played for a while: it has been silent.
    stopped() {
      if (!place.isSilent && !place.isDying) place.dryAt = place.next;
      place.last0 = place.last1 = 0;
      hush();
    },
    save: (into?: Place) => Object.assign(into ?? atRest(), place),
    restore: (from: Place) => void Object.assign(place, from),
    takeStats() {
      const lost = Math.max(0, place.lost - told);
      told += lost;
      return { ...noStats(), lost };
    },
    comesBack(now: number) {
      seenAt = now;
      stalls = 0;
    },
    isBack,
    reset() {
      end = -1;
      strayAt = stalledAt = stalledBefore = -Infinity;
      forget();
      isLearning = true;
      learned.soon = Infinity;
      told = 0;
      hush();
      const { step0, step1, settling, last0, last1 } = place;
      Object.assign(place, atRest(), { step0, step1, settling, last0, last1 });
    },
  };
}
