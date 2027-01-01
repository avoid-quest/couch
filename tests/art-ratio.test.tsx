import { afterAll, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

const cover = "https://media.example/cover.jpg";
const { localStorage } = globalThis;
Object.assign(globalThis, {
  localStorage: {
    getItem: () => JSON.stringify([[cover, 1.5]]),
    setItem: () => {},
  },
});
afterAll(() => void Object.assign(globalThis, { localStorage }));
const { useArtRatio } = await import("../src/client/components/MediaArtwork");

test("a cover whose source tells no height has the shape that this device last read, before it loads", () => {
  const Ratio = ({ src }: { src: string }) =>
    useArtRatio(src, 1, [{ url: src, width: 1600 }])[1];
  expect(renderToStaticMarkup(<Ratio src={cover} />)).toBe("1.5");
  expect(
    renderToStaticMarkup(<Ratio src="https://media.example/other.jpg" />)
  ).toBe("1");
});
