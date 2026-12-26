import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MediaArtwork, useArtRatio } from "../src/client/components/MediaArtwork";

test("a row's cover without a picture holds a letter, not a title nobody can read", () => {
  const markup = renderToStaticMarkup(<MediaArtwork title="A song with a long name" />);
  // Up next's rows show a frame of 16:9 that is 3rem high (QueuePanel.tsx).
  const row = (3 * 16) / 9;
  const letterBelow = [...markup.matchAll(/@max-\[(\d+)rem\]/g)].map(([, rem]) => Number(rem));
  expect(letterBelow).toHaveLength(2);
  for (const rem of letterBelow) expect(rem).toBeGreaterThan(row);
});

test("a cover has its own shape before it loads, when its source says its size", () => {
  const thumbnail = "https://img.example/wide.jpg";
  const Ratio = ({ images }: { images?: Parameters<typeof useArtRatio>[2] }) =>
    useArtRatio(thumbnail, 1, images)[1];
  const ratio = (images?: Parameters<typeof useArtRatio>[2]) =>
    Number(renderToStaticMarkup(<Ratio images={images} />));
  // A source may give the height of only some sizes.
  expect(
    ratio([
      { url: thumbnail, width: 1600 },
      { url: "https://img.example/wide-800.jpg", width: 800, height: 450 },
    ]),
  ).toBeCloseTo(16 / 9);
  expect(ratio()).toBe(1);
  // Another picture's sizes, as of the list an item is in, say nothing of this one.
  expect(ratio([{ url: "https://img.example/list.jpg", width: 800, height: 450 }])).toBe(1);
});
