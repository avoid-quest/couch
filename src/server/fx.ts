import {
  getEffectMetadata,
  getEffectMidiParamDefs,
  nodeEffectConfigSchema,
  type EffectConfig,
} from "@avoid.quest/media/opendaw";
import { Exit, Predicate, Schema } from "effect";
import { FX_EFFECT_TYPES, MAX_FX_EFFECTS, type FxSettings } from "../shared/fx";

const decodeEffect = Schema.decodeUnknownExit(nodeEffectConfigSchema);
const id = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{1,80}$/.test(value);
const offered = (type: unknown): type is (typeof FX_EFFECT_TYPES)[number] =>
  FX_EFFECT_TYPES.some((offer) => offer === type);

/**
 * The effect FX's controls could have written at `order`, rebuilt field by field: its knobs (finite, within kit's
 * range), its switch, and every other field exactly as kit's defaults have it. No null, no legacy field and nothing
 * kit's decoder would fill in or normalize gets through.
 */
const parseEffect = (value: unknown, order: number): EffectConfig | undefined => {
  if (!Predicate.isObject(value) || !id(value.id) || !offered(value.type)) return undefined;
  const { defaultConfig } = getEffectMetadata(value.type);
  const knobs = new Map(getEffectMidiParamDefs(value.type).map((param) => [param.key, param]));
  const fields: Record<string, unknown> = { id: value.id, order };
  if (value.order !== order || typeof value.enabled !== "boolean") return undefined;
  for (const [key, fallback] of Object.entries(defaultConfig)) {
    if (key === "enabled" || key === "type") continue;
    const field: unknown = value[key],
      knob = knobs.get(key);
    if (
      knob
        ? typeof field !== "number" ||
          !Number.isFinite(field) ||
          field < knob.min ||
          field > knob.max
        : field !== fallback
    )
      return undefined;
    fields[key] = field;
  }
  Object.assign(fields, { type: value.type, enabled: value.enabled });
  if (Object.keys(value).length !== Object.keys(fields).length) return undefined;
  const decoded = decodeEffect(fields);
  // Kit's schema has the last word; the effect stored is the one rebuilt here, never the input.
  return Exit.isSuccess(decoded) ? (fields as unknown as EffectConfig) : undefined;
};

/** Complete FX settings, rebuilt from what kit's controls could have written, or undefined. */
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
