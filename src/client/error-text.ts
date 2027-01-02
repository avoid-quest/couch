import { LoadError } from "@avoid.quest/ui";

import { logWarning } from "./log";

const logged = new WeakSet<Error>();

export const UNEXPLAINED = "Couch ran into a problem.";
const TOO_LONG = "Couch took too long to answer.";
const NO_ANSWER = "Couch didn't answer.";
const UNKNOWN = "Something went wrong.";
const NOT_LOADED =
  "This didn't load. Check that you're on the same Wi-Fi, then try again.";
export const isGeneric = (why: string) =>
  [UNEXPLAINED, TOO_LONG, NO_ANSWER, UNKNOWN].includes(why);

export function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (!(error instanceof Error)) return UNKNOWN;
  if (error instanceof LoadError) return NOT_LOADED;
  if (!isForeign(error)) return error.message;
  if (!logged.has(error)) {
    logged.add(error);
    logWarning(error);
  }
  if (error.name === "TimeoutError") return TOO_LONG;
  if (/failed to fetch|load failed|networkerror/iu.test(error.message))
    return NO_ANSWER;
  return UNKNOWN;
}

const isForeign = (error: Error): boolean =>
  error instanceof DOMException ||
  error instanceof TypeError ||
  error instanceof RangeError ||
  error instanceof ReferenceError ||
  error instanceof SyntaxError;
