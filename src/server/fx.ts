import {
  effectConfigSchema,
  WRAPPER_PARAMETERS,
  type EffectConfig,
  type EffectParameter,
  type OpenDawEffectType,
} from "@avoid.quest/media/opendaw";
import { Option, Predicate, Schema } from "effect";

import { MAX_FX_EFFECTS, type FxSettings } from "../shared/fx";
import { FX_EFFECTS } from "../shared/fx-effects";
import { withinReach, withNewNames } from "./old-fx";

const decodeEffect = Schema.decodeUnknownOption(effectConfigSchema);
const id = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{1,80}$/u.test(value);

const fits = (
  type: OpenDawEffectType,
  parameter: EffectParameter,
  value: unknown
) => {
  if (parameter.kind === "switch") return typeof value === "boolean";
  if (parameter.kind === "choice")
    return parameter.options.some((option) => option.value === value);
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    withinReach(type, parameter, value)
  );
};

const parseEffect = (
  value: unknown,
  order: number
): EffectConfig | undefined => {
  if (!Predicate.isObject(value) || !id(value.id)) return undefined;
  if (value.order !== order || typeof value.enabled !== "boolean")
    return undefined;
  const offered = FX_EFFECTS.find(({ type }) => type === value.type);
  if (!offered) return undefined;
  const { type } = offered;
  const parameters = [...offered.parameters, ...WRAPPER_PARAMETERS];
  const fields: Record<string, unknown> = {
    id: value.id,
    order,
    enabled: value.enabled,
    type,
  };
  for (const parameter of parameters) {
    const field: unknown = value[parameter.key];
    if (!fits(type, parameter, field)) return undefined;
    fields[parameter.key] = field;
  }
  if (Object.keys(value).length !== Object.keys(fields).length)
    return undefined;
  return Option.getOrUndefined(decodeEffect(fields));
};

export function parseFxSettings(value: unknown): FxSettings | undefined {
  if (!Predicate.isObject(value)) return undefined;
  const { enabled, effects, ...rest } = value;
  if (
    Object.keys(rest).length ||
    typeof enabled !== "boolean" ||
    !Array.isArray(effects) ||
    effects.length > MAX_FX_EFFECTS
  )
    return undefined;
  const parsed: EffectConfig[] = [];
  for (const [order, effect] of effects.entries()) {
    const next = parseEffect(effect, order);
    if (!next || parsed.some((other) => other.id === next.id)) return undefined;
    parsed.push(next);
  }
  return { enabled, effects: parsed };
}

const refresh = (saved: unknown) => {
  const named = withNewNames(saved);
  if (!Predicate.isObject(named)) return undefined;
  const offered = FX_EFFECTS.find(({ type }) => type === named.type);
  if (!offered) return undefined;
  const { id: effectId, enabled } = named;
  const parameters = [...offered.parameters, ...WRAPPER_PARAMETERS].map(
    (parameter): [string, unknown] => {
      const value = named[parameter.key];
      return [
        parameter.key,
        fits(offered.type, parameter, value) ? value : parameter.rest,
      ];
    }
  );
  return {
    ...Object.fromEntries(parameters),
    id: effectId,
    enabled,
    type: offered.type,
  };
};

export const readFxSettings = (saved: unknown) =>
  parseFxSettings(
    Predicate.isObject(saved) && Array.isArray(saved.effects)
      ? {
          ...saved,
          effects: saved.effects
            .flatMap((effect) => refresh(effect) ?? [])
            .map((effect, order) => ({ ...effect, order })),
        }
      : saved
  );
