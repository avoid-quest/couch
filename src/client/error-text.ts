import { LoadError } from "@avoid.quest/ui";

const logged = new WeakSet<Error>();

/** What stands for an answer without a sentence of its own. */
export const UNEXPLAINED = "Couch ran into a problem.";
const TOO_LONG = "Couch took too long to answer.";
const NO_ANSWER = "Couch didn't answer.";
const UNKNOWN = "Something went wrong.";
const NOT_LOADED = "This didn't load. Check that you're on the same Wi-Fi, then try again.";
/** Whether a reason says nothing of what was tried, so that needs saying first. */
export const isGeneric = (why: string) => [UNEXPLAINED, TOO_LONG, NO_ANSWER, UNKNOWN].includes(why);

/**
 * What went wrong, in words for a person. Couch's own sentences, Core's too, stand as they are. What a browser or a
 * library throws goes to the log, once, and a plain sentence stands for it.
 */
export function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (!(error instanceof Error)) return UNKNOWN;
  if (error instanceof LoadError) return NOT_LOADED;
  if (!isForeign(error)) return error.message;
  if (!logged.has(error)) {
    logged.add(error);
    console.warn(error);
  }
  if (error.name === "TimeoutError") return TOO_LONG;
  // fetch() rejects with a TypeError alone, in each browser's own words: Chromium, Safari, Firefox.
  if (/failed to fetch|load failed|networkerror/i.test(error.message)) return NO_ANSWER;
  return UNKNOWN;
}

const isForeign = (error: Error): boolean =>
  error instanceof DOMException ||
  error instanceof TypeError ||
  error instanceof RangeError ||
  error instanceof ReferenceError ||
  error instanceof SyntaxError;
