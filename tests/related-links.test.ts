import { expect, test } from "bun:test";

import { relatedLinks } from "../src/client/components/MediaContext";
import { present } from "./values.fixture";

test("a name that is both who made it and the list it came from shows once, as the list's page", () => {
  const url = "https://soundcloud.com/hyperdub";
  const profile = {
    provider: "soundcloud" as const,
    title: "Hyperdub Records",
    url,
  };
  const { links } = relatedLinks({
    collection: profile,
    creator: { title: "Hyperdub Records", url },
  });
  expect(links.map(({ title }) => title)).toEqual(["Hyperdub Records"]);
  expect(present(links[0]).href).toStartWith("/collection");
  const other = relatedLinks({
    collection: profile,
    creator: { title: "Burial", url },
  });
  expect(other.links.map(({ title }) => title)).toEqual([
    "Burial",
    "Hyperdub Records",
  ]);
  const page = "https://www.mixcloud.com/NTSRadio/";
  const nts = { provider: "mixcloud" as const, title: "NTS Radio", url: page };
  const same = relatedLinks({
    collection: nts,
    creator: { title: "NTS Radio", url: page },
  });
  expect(same.links.map(({ title }) => title)).toEqual(["NTS Radio"]);
});
