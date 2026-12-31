const logged = new WeakSet<Error>();

/**
 * What went wrong, in words for a person. Couch's own sentences, Core's too, stand as they are. What a browser or a
 * library throws goes to the log, once, and a plain sentence stands for it.
 */
export function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (!(error instanceof Error)) return "Something went wrong.";
  if (!isForeign(error)) return error.message;
  if (!logged.has(error)) {
    logged.add(error);
    console.warn(error);
  }
  if (error.name === "TimeoutError") return "Couch took too long to answer.";
  // fetch() rejects with a TypeError alone, in each browser's own words: Chromium, Safari, Firefox.
  if (/failed to fetch|load failed|networkerror/i.test(error.message))
    return "Couch didn't answer.";
  return "Something went wrong.";
}

const isForeign = (error: Error): boolean =>
  error instanceof DOMException ||
  error instanceof TypeError ||
  error instanceof RangeError ||
  error instanceof ReferenceError ||
  error instanceof SyntaxError;
