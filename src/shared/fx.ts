// Types only: kit's openDAW module stays out of the page until FX is shown or on.
import type { EffectConfig, OpenDawEffectType, SliderParamDef } from "@avoid.quest/media/opendaw";

export type FxSettings = { enabled: boolean; effects: readonly EffectConfig[] };

export const DEFAULT_FX_SETTINGS: FxSettings = { enabled: false, effects: [] };

// The effects FX offers, in the picker's order. Containers, sidechains and models stay out:
// one flat chain is what a listener tunes from the sound panel.
export const FX_EFFECT_TYPES = [
  "revamp",
  "compressor",
  "maximizer",
  "delay",
  "plateReverb",
  "tidal",
] as const satisfies readonly OpenDawEffectType[];

// A chain the sound panel stays readable with; openDAW itself runs more.
export const MAX_FX_EFFECTS = 6;

/** FX needs Web Audio: it is on and at least one of its effects is. */
export const fxActive = (fx: FxSettings | undefined) =>
  !!fx?.enabled && fx.effects.some((effect) => effect.enabled);

/**
 * A knob's value on its parameter's steps and inside its range. Rounding to a step can pass the top of a range
 * that isn't on the grid (Plate Reverb's decay diffusion ends at 0.999999), which Core would refuse.
 */
export const snapFxParam = (
  value: number,
  { min, max, step }: Pick<SliderParamDef, "min" | "max" | "step">,
) =>
  Math.min(
    max,
    Math.max(min, Number((min + Math.round((value - min) / step) * step).toPrecision(12))),
  );
