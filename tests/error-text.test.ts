import { expect, test } from "bun:test";

import { errorText } from "../src/client/error-text";

test("a person reads Couch's own sentences, and never a browser's or a library's", () => {
  expect(errorText(new Error("Another list has that name."))).toBe(
    "Another list has that name."
  );
  for (const words of [
    "Failed to fetch",
    "Load failed",
    "NetworkError when attempting to fetch",
  ])
    expect(errorText(new TypeError(words))).toBe("Couch didn't answer.");
  expect(errorText(new DOMException("signal timed out", "TimeoutError"))).toBe(
    "Couch took too long to answer."
  );
  expect(errorText(new TypeError("Cannot read properties of undefined"))).toBe(
    "Something went wrong."
  );
});
