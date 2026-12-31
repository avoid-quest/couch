/** A Device's Bass and Treble, in whole dB. There is none where both are 0. */
export type Tone = { bass: number; treble: number };
/** Up to twice as strong, or half. */
export const MAX_TONE = 6;

/** The filters it takes. They turn where FFmpeg's bass and treble do, about as a hi-fi's knobs. */
export const toneBands = ({ bass, treble }: Tone = { bass: 0, treble: 0 }) =>
  [
    { type: "lowshelf", frequency: 100, gain: bass },
    { type: "highshelf", frequency: 3000, gain: treble },
  ] as const;

/** The same for mpv. A slope of 1 is the only one that a browser's filters have. */
export const toneFilter = (tone: Tone) =>
  toneBands(tone)
    .map(({ type, frequency, gain }) => `${type}=f=${frequency}:g=${gain}:t=s:w=1:r=f32`)
    .join(",");

/**
 * A volume held back so that what is raised isn't cut off: by all of it at 100, by half of it at 50. So louder is always
 * louder, and a quiet Device loses little.
 */
export const heldBack = (volume: number, { bass, treble }: Tone = { bass: 0, treble: 0 }) =>
  volume * 10 ** ((-Math.max(0, bass, treble) * volume) / 100 / 20);
