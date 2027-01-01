import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { Announcement } from "../src/client/sections/shell/NoticeLine";

const said = (line: Parameters<typeof Announcement>[0]["line"]) =>
  renderToStaticMarkup(<Announcement line={line} />);
test("the lost connection is announced once: the shell's status says it already", () => {
  expect(
    said({ text: "Reconnecting…", sign: "offline", isStatus: true })
  ).not.toContain("Reconnecting");
  expect(
    said({
      text: "Couldn't save",
      detail: "Couch didn't answer.",
      sign: "failed",
    })
  ).toMatch(
    /role="alert"[^>]*>Couldn&#x27;t save, Couch didn&#x27;t answer\./u
  );
});
