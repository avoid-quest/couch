import { Predicate } from "effect";

export const fieldsOf = (value: unknown): Record<PropertyKey, unknown> =>
  Predicate.isObject(value) ? value : {};

export const wordsIn = (value: unknown) =>
  typeof value === "string" && value ? value : undefined;
