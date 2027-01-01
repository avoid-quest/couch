import {
  isContainerType,
  OPENDAW_EFFECTS,
  type EffectConfig,
  type NumberParameter,
} from "@avoid.quest/media/opendaw";

const LEFT_OUT = {
  Autotune: "Its shift makes the sound 0.15 seconds late, behind the picture",
  NeuralAmp: "Plays a model of an amp, a file that somebody has to find first",
  PitchShifter: "Makes the sound 0.15 seconds late, behind the picture",
  Werkstatt: "Runs a script, and Core takes no code from a page",
};

const NOT_FOR_NOW = {
  Gate: "Starts shut below -6 dB, which silences most films until its threshold is turned down",
  Vocoder:
    "Turns speech into noise, and the panel has no choices to change what it listens to",
};

export const FX_EFFECTS = OPENDAW_EFFECTS.filter(
  ({ type }) => !isContainerType(type) && !Object.hasOwn(LEFT_OUT, type)
);

export const OFFERED_FX_EFFECTS = FX_EFFECTS.filter(
  ({ type }) => !Object.hasOwn(NOT_FOR_NOW, type)
);

const bandSwitch = (effect: EffectConfig, { part }: NumberParameter) => {
  const key = `${part}.enabled`;
  return part && Object.hasOwn(effect, key) ? key : undefined;
};

export const isBandOff = (effect: EffectConfig, knob: NumberParameter) => {
  const key = bandSwitch(effect, knob);
  return key !== undefined && Reflect.get(effect, key) === false;
};

const isBandLevel = (effect: EffectConfig, { key, part }: NumberParameter) =>
  key ===
  `${part}.${Object.hasOwn(effect, `${part}.gain`) ? "gain" : "frequency"}`;

export const turnKnob = (
  effect: EffectConfig,
  knob: NumberParameter,
  value: number
): EffectConfig => {
  const key = isBandLevel(effect, knob) ? bandSwitch(effect, knob) : undefined;
  return {
    ...effect,
    [knob.key]: knob.mapping.floating() ? value : Math.round(value),
    ...(key && { [key]: true }),
  };
};
