import type { LookupAddress } from "node:dns";
import type { lookup } from "node:dns/promises";

import type {
  Progress,
  SessionUpdateMetadata,
} from "@sonn-audio/node-sendspin";

export function present<Value>(value: Value): NonNullable<Value> {
  if (value === null || value === undefined) throw new Error("It isn't there");
  return value;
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

export function standIn<Whole>(parts: {
  [Part in keyof Whole]?: Parts<Whole[Part]>;
}): Whole {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- A stand-in has only what the test is about, and that is the point of it.
  return parts as Whole;
}

export function lookupOf(
  addressesOf: (name: string) => string[]
): typeof lookup {
  return (name: string): Promise<LookupAddress[] & LookupAddress> => {
    const [first, ...rest] = addressesOf(name).map((address) => ({
      address,
      family: 4,
    }));
    return first
      ? Promise.resolve(Object.assign([first, ...rest], first))
      : Promise.reject(new Error(`getaddrinfo ENOTFOUND ${name}`));
  };
}

export function progressOf(
  metadata: SessionUpdateMetadata | undefined
): Progress | undefined {
  const progress = metadata?.progress;
  return typeof progress === "object" && progress ? progress : undefined;
}
