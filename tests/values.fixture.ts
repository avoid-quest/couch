export function present<Value>(value: Value): NonNullable<Value> {
  if (value === null || value === undefined) throw new Error("It isn't there");
  return value;
}

export function instanceOf<Kind>(
  kind: abstract new (...input: never[]) => Kind,
  value: unknown
): Kind {
  if (!(value instanceof kind)) throw new TypeError(`It isn't a ${kind.name}`);
  return value;
}

type Parts<Whole> = Whole extends (...input: never[]) => unknown
  ? Whole
  : Whole extends readonly (infer Item)[]
    ? readonly Parts<Item>[]
    : Whole extends object
      ? { [Part in keyof Whole]?: Parts<Whole[Part]> }
      : Whole;

export function standIn<Whole>(parts: Parts<Whole>): Whole {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- A stand-in has only what the test is about, and that is the point of it.
  return parts as Whole;
}
