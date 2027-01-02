import { expect, test } from "bun:test";

import type { SourceItem } from "@avoid.quest/sources";

import { coverAt } from "../src/client/cover";
import { sourceMetadata } from "../src/server/kit-video-media";
import { providerMetadata } from "../src/server/provider-metadata";
import { withProviderItem } from "../src/server/providers/http";
import { sourceItem } from "../src/server/providers/source";
import { present } from "./values.fixture";

const at = (width: number) => ({
  url: `https://pictures.example/${width}.jpg`,
  width,
});
const nts = [at(1600), at(800), at(400), at(200)];

test("a cover without sizes, or with another picture's, keeps its one address", () => {
  const old = "https://pictures.example/saved-long-ago.jpg";
  expect(coverAt(old, undefined, 200)).toBe(old);
  expect(coverAt(old, nts, 200)).toBe(old);
  expect(coverAt(undefined, nts, 200)).toBeUndefined();
  expect(coverAt(present(nts[0]).url, nts, 200)).toBe(present(nts[3]).url);
});

const itemWith = (images: SourceItem["images"]): SourceItem => ({
  type: "media",
  kind: "episode",
  id: "bonobo",
  source: "radio",
  title: "Bonobo",
  url: "https://www.nts.live/shows/bonobo/episodes/bonobo-24th-december-2026",
  images,
});
test("an item and its place in history carry their cover's sizes, when there are several", () => {
  expect(sourceMetadata(itemWith(nts))).toMatchObject({
    thumbnail: present(nts[0]).url,
    images: nts,
  });
  expect(sourceMetadata(itemWith(nts.slice(0, 1)))).not.toHaveProperty(
    "images"
  );
  const several = sourceItem("archives", itemWith(nts));
  expect(several).toMatchObject({
    thumbnail: present(nts[0]).url,
    images: nts,
  });
  expect(providerMetadata(several)).toMatchObject({
    thumbnail: present(nts[0]).url,
    images: nts,
  });
  const one = sourceItem(
    "archives",
    itemWith([{ url: "https://pictures.example/one.jpg" }])
  );
  expect(one.thumbnail).toBe("https://pictures.example/one.jpg");
  expect(one).not.toHaveProperty("images");
  expect(providerMetadata(one)).not.toHaveProperty("images");
});

test("the item of an open page, which can be saved, has its cover in every size too", () => {
  const page = {
    title: "NTS",
    thumbnail: present(nts[0]).url,
    images: nts,
    items: [],
  };
  const { item } = withProviderItem(
    "mixcloud",
    "https://www.mixcloud.com/NTSRadio/",
    "channel",
    page
  );
  expect(item).toMatchObject({ thumbnail: present(nts[0]).url, images: nts });
});
