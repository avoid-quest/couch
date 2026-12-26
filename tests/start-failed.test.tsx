import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StartFailed } from "../src/client/StartFailed";

test("a first visit that breaks off says so, and can be tried again", () => {
  const page = renderToStaticMarkup(<StartFailed />);
  expect(page).toContain('role="alert"');
  expect(page).toContain("Couch couldn&#x27;t load. Check the connection and try again.");
  expect(page).toMatch(/<button[^>]*>Try again<\/button>/);
});
