import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { StartFailed } from "../src/client/StartFailed";

test("a first visit that breaks off says so, and can be tried again", () => {
  const page = renderToStaticMarkup(<StartFailed />);
  expect(page).toContain('role="alert"');
  expect(page).toContain("Couch didn&#x27;t load");
  expect(page).toContain("Check that you&#x27;re on the same Wi-Fi.");
  expect(page).toMatch(/<button[^>]*>.*Try again<\/button>/u);
});
