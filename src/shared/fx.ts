import type { EffectConfig } from "@avoid.quest/media/opendaw";

export type FxSettings = { enabled: boolean; effects: readonly EffectConfig[] };

export const DEFAULT_FX_SETTINGS: FxSettings = { enabled: false, effects: [] };

export const MAX_FX_EFFECTS = 6;

export const fxActive = (fx: FxSettings | undefined) =>
  !!fx?.enabled && fx.effects.some((effect) => effect.enabled);
