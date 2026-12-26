import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MediaArtwork } from "../src/client/components/MediaArtwork";

test("a row's cover without a picture holds a letter, not a title nobody can read", () => {
  const markup = renderToStaticMarkup(<MediaArtwork title="A song with a long name" />);
  // Up next's rows show a frame of 16:9 that is 3rem high (QueuePanel.tsx).
  const row = (3 * 16) / 9;
  const letterBelow = [...markup.matchAll(/@max-\[(\d+)rem\]/g)].map(([, rem]) => Number(rem));
  expect(letterBelow).toHaveLength(2);
  for (const rem of letterBelow) expect(rem).toBeGreaterThan(row);
});
