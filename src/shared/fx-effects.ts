import {
  isContainerType,
  OPENDAW_EFFECTS,
  type EffectConfig,
  type NumberParameter,
} from "@avoid.quest/media/opendaw";

// One flat chain of knobs is what a listener tunes from the sound panel. These need more than knobs, or cost the picture.
const LEFT_OUT = {
  Autotune: "Its shift makes the sound 0.15 seconds late, behind the picture",
  NeuralAmp: "Plays a model of an amp, a file that somebody has to find first",
  PitchShifter: "Makes the sound 0.15 seconds late, behind the picture",
  Werkstatt: "Runs a script, and Core takes no code from a page",
};

// Not offered for now. A saved chain with one still plays.
const NOT_FOR_NOW = {
  Gate: "Starts shut below -6 dB, which silences most films until its threshold is turned down",
  Vocoder: "Turns speech into noise, and the panel has no choices to change what it listens to",
};

/** What Core plays: all the effects openDAW has, so its next one is here after an update. */
export const FX_EFFECTS = OPENDAW_EFFECTS.filter(
  ({ type }) => !isContainerType(type) && !Object.hasOwn(LEFT_OUT, type),
);

/** What the panel offers to add. */
export const OFFERED_FX_EFFECTS = FX_EFFECTS.filter(
  ({ type }) => !Object.hasOwn(NOT_FOR_NOW, type),
);

/** The switch of the band that a knob belongs to, as an equalizer has one for each. */
const bandSwitch = (effect: EffectConfig, { part }: NumberParameter) => {
  const key = `${part}.enabled`;
  return part && Object.hasOwn(effect, key) ? key : undefined;
};

/** Whether a knob does nothing yet: openDAW starts most bands of its equalizer off. */
export const isBandOff = (effect: EffectConfig, knob: NumberParameter) => {
  const key = bandSwitch(effect, knob);
  return key !== undefined && Reflect.get(effect, key) === false;
};

/** The knob that is heard first: a band's gain, or the frequency of a pass filter, which has none. */
const isBandLevel = (effect: EffectConfig, { key, part }: NumberParameter) =>
  key === `${part}.${Object.hasOwn(effect, `${part}.gain`) ? "gain" : "frequency"}`;

/**
 * `effect` with a knob turned. The panel has no switches for bands: a band's gain switches it on. Its frequency and
 * width don't, or it would come in at the +6 dB that openDAW starts it with.
 */
export const turnKnob = (
  effect: EffectConfig,
  knob: NumberParameter,
  value: number,
): EffectConfig => {
  const key = isBandLevel(effect, knob) ? bandSwitch(effect, knob) : undefined;
  return {
    ...effect,
    // Bits, for one, are whole.
    [knob.key]: knob.mapping.floating() ? value : Math.round(value),
    ...(key && { [key]: true }),
  };
};
