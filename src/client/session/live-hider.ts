/* oxlint-disable typescript/no-non-null-assertion -- It runs for all the sound that plays, and a check in place of each `!` would cost time there. */
import { noStats, type LiveChunk } from "@avoid.quest/media/sync";

const ms = 48;
const memory = 20;
const partFrames = 100 * ms;
const mostSpare = 5 * ms;
const leastInHand = 7 * ms;
const stray = 5 * ms;
const sameStall = 100 * ms;
const learns = 50 * ms;
const returns = 1000 * ms;
const holds = 3;
const least = 5 * ms;
const most = 20 * ms;
const mostLeftOut = 60 * ms;
const ahead = 1.5 * ms;
const speed = 0.005;
const farTooMuch = 15 * ms;
const fits = 0.8;
const patience = 500 * ms;
const pause = 50 * ms;
const hides = 40 * ms;
const fadeOut = 120 * ms;
const furthestBack = 6 * fadeOut;
const loose = 10 * ms;
const fadeIn = 5 * ms;
const mostDelay = 90 * ms;
const uneven = 50 * ms;
const heard = 4 * ms;
const overlap = 5 * ms;
const settles = 2 * ms;
const noStep = 1e-4;
const channels = 2;
const size = 1 << 17;
const mask = size - 1;

const atRest = () => ({
  isSilent: true,
  isDying: false,
  next: 0,
  part: 0,
  gain: 0,
  dryAt: -1,
  repeated: 0,
  stretch: 0,
  since: -1,
  lookedAt: -1e9,
  leaves: 0,
  length: 1,
  change: 0,
  settling: 0,
  step0: 0,
  step1: 0,
  last0: 0,
  last1: 0,
  lost: 0,
});
export type Place = ReturnType<typeof atRest>;

export function createLiveHider() {
  const sound = Array.from({ length: channels }, () => new Float32Array(size)),
    sum = new Float32Array(size);
  const peaks = new Float32Array(128);
  let newest = 0;
  let begin = 0,
    end = -1;
  const latest = new Float64Array(memory),
    soonest = new Float64Array(memory);
  let tenth = 0,
    filled = 0,
    strayAt = -Infinity,
    stalledAt = -Infinity,
    stalledBefore = -Infinity,
    seenAt = -Infinity,
    stalls = 0;
  let isLearning = true,
    furthest = mostDelay;
  const learned = { frames: 0, late: 0, soon: Infinity };
  const place = atRest();
  let told = 0;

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
    furthest = Math.max(
      mostDelay,
      Math.min(furthest, air.late - air.soon + uneven)
    );
  };
  const need = () =>
    Math.max(
      air.late + Math.min(mostSpare, (air.late - air.soon) / 2),
      air.soon + leastInHand
    );

  const isBack = (now: number) => now - seenAt < returns;

  const learn = (late: number, now: number, frames: number) => {
    const { late: known, soon } = air;
    if (late < known - furthest) forget();
    const isStray = late > known + stray,
      isLong = late > soon + furthest,
      since = now - (isLong ? stalledBefore : strayAt),
      isSame =
        (isBack(now) && stalls < holds) || (!isLong && since < sameStall);
    if (!isLearning && isStray && (isSame || since > memory * partFrames)) {
      isLearning = true;
      stalls++;
      if (isLong) [stalledBefore, stalledAt] = [stalledAt, now];
      else if (!isSame) strayAt = now;
    }
    if (isLearning && isStray) {
      if (late < learned.soon - stray)
        Object.assign(learned, { frames: 0, late, soon: late });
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
  const found = { stretch: 0, fit: 0 };
  const search = (at: number, from: number, to: number, back: boolean) => {
    const length = back ? heard : overlap,
      a = back ? at + ahead - length : at;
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
    for (
      let value = Math.max(from, near - 5);
      value <= Math.min(to, near + 5);
      value++
    )
      look(value, 3);
    found.stretch = stretch;
    found.fit = fit;
  };

  const read = (from: Float32Array, at: number) => {
    const value = from[at & mask]!;
    return place.part
      ? value + (from[(at + 1) & mask]! - value) * place.part
      : value;
  };
  const loudest = (from: number, length: number, other: number) => {
    const first = Math.floor(from / loose);
    let peak = 0;
    for (let i = 0; i * loose <= length && peak < other; i++)
      peak = Math.max(
        peak,
        peaks[(first + i) & 127]! * (1 - (i * loose) / (fadeOut + 2 * loose))
      );
    return peak;
  };
  const left = () => end - ahead - place.next;
  const goBack = (from: number, to: number) => {
    const there = place.next + ahead - heard - begin;
    search(place.next, Math.min(from, there), Math.min(to, there), true);
    const { stretch } = found;
    place.stretch = stretch;
    place.repeated += stretch;
    place.next -= stretch;
    place.leaves = -stretch;
    place.change = place.length = ahead;
  };
  const stay = () => {
    const blended = place.next - place.dryAt - place.leaves;
    if (place.dryAt < 0 || place.leaves >= 0 || blended > ahead) return;
    if (left() + place.leaves <= blended) return;
    place.next -= place.leaves;
    place.repeated += place.leaves;
    place.leaves *= -1;
    place.change = blended + 1;
  };
  const hush = () => {
    place.isSilent = true;
    place.isDying = false;
    place.gain = 0;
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
  const comeBack = (now: number) => {
    const at = Math.round(now - need());
    if (place.isDying && place.change) return;
    if (at < Math.max(place.next, place.dryAt)) return;
    if (end - at <= (place.isDying ? fadeIn + ahead : overlap)) return;
    if (place.dryAt >= 0) place.lost++;
    place.leaves = at - place.next;
    place.change = place.isDying ? fadeIn : 0;
    place.length = fadeIn;
    place.next = at;
    place.isSilent = place.isDying = false;
    place.dryAt = -1;
    place.repeated = place.stretch = 0;
  };
  const comeDown = (now: number, frames: number) => {
    const over = now - place.next - need(),
      there = left() - frames,
      spare = Math.floor(Math.min(over, there - overlap)),
      beyond = Math.ceil(now - place.next - air.soon - furthest);
    if (over < farTooMuch) place.since = -1;
    else if (place.since < 0) place.since = now;
    if (
      isFar(now) &&
      !place.change &&
      spare >= least &&
      there - overlap >= beyond
    ) {
      place.lookedAt = now;
      search(
        place.next,
        Math.max(least, beyond),
        Math.min(mostLeftOut, spare),
        false
      );
      if (found.fit >= fits || now - place.since > patience || beyond > 0) {
        place.leaves = found.stretch;
        place.next += found.stretch;
        place.change = place.length = overlap;
        place.since = -1;
      }
    }
    return over > ms && there > 2 ? speed : over < -ms ? -speed : 0;
  };
  const isFar = (now: number) =>
    place.since >= 0 && now - place.lookedAt >= pause;

  return {
    length: 0,
    push({ frame, channels: from }: LiveChunk, now: number) {
      const length = from[0]?.length ?? 0;
      if (!length) return;
      if (end < 0) {
        place.next = end = begin = frame;
        newest = Math.floor(frame / loose) - 1;
      }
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
          leftSample = from[0]![i]! * part,
          right = (from[1] ?? from[0]!)[i]! * part;
        sound[0]![at] = leftSample;
        sound[1]![at] = right;
        sum[at] = leftSample + right;
        loud = Math.max(loud, Math.abs(leftSample), Math.abs(right));
        if (i + 1 < length && frame + i + 1 < (slot + 1) * loose) continue;
        while (newest < slot)
          peaks[(newest = Math.max(newest + 1, slot - 127)) & 127] = 0;
        peaks[slot & 127] = Math.max(peaks[slot & 127]!, loud);
        slot++;
        loud = 0;
      }
      end = Math.max(end, frame + length);
      stay();
      learn(now - frame, now, length);
    },
    // oxlint-disable-next-line complexity -- Its steps belong together, and their order is the point.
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
        if (!place.isSilent && left() <= (place.part ? 1 : 0)) {
          if (place.dryAt < 0) place.dryAt = place.next;
          const from = place.stretch ? place.stretch + 2 * ms : least,
            room = air.soon + furthest - (now + i - place.next);
          place.isDying ||= place.repeated >= hides || from > room;
          if (place.isDying) {
            const before = loudest(place.next - hides, hides, Infinity),
              there = Math.min(furthestBack, place.next - begin);
            let calmest = fadeOut + loose,
              softest = Infinity;
            for (
              let back = calmest;
              back <= there && softest > before;
              back += loose
            ) {
              const loud = loudest(place.next - back, fadeOut + loose, softest);
              if (loud < softest) [calmest, softest] = [back, loud];
            }
            goBack(calmest - loose, calmest);
          } else
            goBack(from, Math.min(room, place.stretch ? from + most : most));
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
          const old =
              0.5 -
              0.5 * Math.cos((Math.PI * (place.change - 0.5)) / place.length),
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
    get left() {
      return place.isDying ? 0 : left() - 2;
    },
    delay: (now: number) => now - place.next - place.part,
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
    stopped() {
      if (!place.isSilent && !place.isDying) place.dryAt = place.next;
      place.last0 = place.last1 = 0;
      hush();
    },
    save: (into?: Place) => Object.assign(into ?? atRest(), place),
    restore: (from: Place) => void Object.assign(place, from),
    takeStats(this: void) {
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
