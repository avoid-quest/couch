export function present<Value>(value: Value): NonNullable<Value> {
  if (value === null || value === undefined) throw new Error("It isn't there");
  return value;
}

export function wait(milliseconds: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, milliseconds);
  return promise;
}

type Method = (...input: never[]) => unknown;
export type Parts<Whole> = Whole extends Method
  ? Whole
  : Whole extends readonly unknown[]
    ? number extends Whole["length"]
      ? readonly Parts<Whole[number]>[]
      : { [Place in keyof Whole]: Parts<Whole[Place]> }
    : Whole extends object
      ? [Extract<Whole[keyof Whole], Method>] extends [never]
        ? { [Part in keyof Whole]?: Parts<Whole[Part]> }
        : Whole
      : Whole;

export function standIn<Whole extends object>(parts: {
  [Part in keyof Whole]?: Parts<Whole[Part]>;
}): Whole {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- A stand-in has only what the test is about, and that is the point of it.
  return parts as Whole;
}

export function playing<Whole extends object>(
  fake: Partial<Record<keyof Whole, unknown>>
): Whole {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- A class of the tests plays one of the browser's or of a library, whose methods take and give the real ones.
  return fake as Whole;
}
