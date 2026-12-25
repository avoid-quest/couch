import { expect, test } from "bun:test";
import { pickImage, type SourceItem } from "@avoid.quest/sources";
import { coverAt, coverWidth } from "../src/client/cover";
import { sourceMetadata } from "../src/server/kit-video-media";
import { providerMetadata } from "../src/server/provider-metadata";
import { withProviderItem } from "../src/server/providers/http";
import { sourceItem } from "../src/server/providers/source";

const at = (width: number, height?: number) => ({
  url: `https://pictures.example/${width}.jpg`,
  width,
  ...(height ? { height } : {}),
});
/** NTS names no shape; SoundCloud's are squares; RaiPlay's posters stand. */
const nts = [at(1600), at(800), at(400), at(200)],
  square = [at(1080, 1080), at(500, 500), at(200, 200)],
  poster = [at(1536, 2048), at(1280, 1707), at(800, 1067), at(400, 533)];

const chosen = (images: typeof nts, width: number, height: number, density: number) =>
  pickImage(images, { width: coverWidth(images, { width, height }, density) })?.width;

test("a cover loads the size its frame shows on that screen", () => {
  // A 16:9 tile of 256 points, on a desktop at 1x and 2x and on a phone at 3x.
  expect([1, 2, 3].map((density) => chosen(nts, 256, 144, density))).toEqual([400, 800, 800]);
  // A square one of 168 points, which a wide picture fills by its height.
  expect([1, 2, 3].map((density) => chosen(nts, 168, 168, density))).toEqual([400, 800, 800]);
  expect([1, 2, 3].map((density) => chosen(square, 168, 168, density))).toEqual([200, 500, 500]);
  // A tenth too small shows on a plain screen and not on a sharp one.
  expect(chosen(square, 216, 216, 1)).toBe(500);
  expect(chosen(square, 108, 108, 2)).toBe(200);
  // A phone's list, a poster, and the player on a 4K TV.
  expect(chosen(nts, 64, 64, 3)).toBe(400);
  expect(chosen(square, 64, 64, 3)).toBe(200);
  expect(chosen(poster, 160, 240, 2)).toBe(400);
  expect(chosen(nts, 960, 540, 2)).toBe(1600);
  expect(chosen(poster, 720, 1080, 2)).toBe(1536);
});

test("a cover without sizes, or with another picture's, keeps its one address", () => {
  const old = "https://pictures.example/saved-long-ago.jpg";
  expect(coverAt(old, undefined, 200)).toBe(old);
  expect(coverAt(old, nts, 200)).toBe(old);
  expect(coverAt(undefined, nts, 200)).toBeUndefined();
  expect(coverAt(nts[0]!.url, nts, 200)).toBe(nts[3]!.url);
});

test("an item and its place in history carry their cover's sizes, when there are several", () => {
  const item = (images: SourceItem["images"]): SourceItem => ({
    type: "media",
    kind: "episode",
    id: "bonobo",
    source: "radio",
    title: "Bonobo",
    url: "https://www.nts.live/shows/bonobo/episodes/bonobo-24th-december-2026",
    images,
  });
  // A pasted link has them from the page it opens.
  expect(sourceMetadata(item(nts))).toMatchObject({ thumbnail: nts[0]!.url, images: nts });
  expect(sourceMetadata(item(nts.slice(0, 1)))).not.toHaveProperty("images");
  const several = sourceItem("archives", item(nts));
  expect(several).toMatchObject({ thumbnail: nts[0]!.url, images: nts });
  expect(providerMetadata(several)).toMatchObject({ thumbnail: nts[0]!.url, images: nts });
  const one = sourceItem("archives", item([{ url: "https://pictures.example/one.jpg" }]));
  expect(one.thumbnail).toBe("https://pictures.example/one.jpg");
  expect(one).not.toHaveProperty("images");
  expect(providerMetadata(one)).not.toHaveProperty("images");
});

test("the item of an open page, which can be saved, has its cover in every size too", () => {
  const page = { title: "NTS", thumbnail: nts[0]!.url, images: nts, items: [] };
  const { item } = withProviderItem(
    "mixcloud",
    "https://www.mixcloud.com/NTSRadio/",
    "channel",
    page,
  );
  expect(item).toMatchObject({ thumbnail: nts[0]!.url, images: nts });
});
