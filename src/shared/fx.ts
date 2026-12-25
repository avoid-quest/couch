// Types only: kit's openDAW module stays out of the page until FX is shown or on.
import type { EffectConfig } from "@avoid.quest/media/opendaw";

export type FxSettings = { enabled: boolean; effects: readonly EffectConfig[] };

export const DEFAULT_FX_SETTINGS: FxSettings = { enabled: false, effects: [] };

// A chain the sound panel stays readable with; openDAW itself runs more.
export const MAX_FX_EFFECTS = 6;

/** FX needs Web Audio: it is on and at least one of its effects is. */
export const fxActive = (fx: FxSettings | undefined) =>
  !!fx?.enabled && fx.effects.some((effect) => effect.enabled);
