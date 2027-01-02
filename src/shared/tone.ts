export type Tone = { bass: number; treble: number };
export const MAX_TONE = 6;
const flat: Tone = { bass: 0, treble: 0 };

export const toneBands = ({ bass, treble }: Tone = flat) =>
  [
    { type: "lowshelf", frequency: 100, gain: bass },
    { type: "highshelf", frequency: 3000, gain: treble },
  ] as const;

export const toneFilter = (tone: Tone) =>
  toneBands(tone)
    .map(
      ({ type, frequency, gain }) =>
        `${type}=f=${frequency}:g=${gain}:t=s:w=1:r=f32`
    )
    .join(",");

export const heldBack = (volume: number, { bass, treble }: Tone = flat) =>
  volume * 10 ** ((-Math.max(0, bass, treble) * volume) / 100 / 20);
