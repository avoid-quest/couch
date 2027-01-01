import { expect, spyOn, test } from "bun:test";

import { catalogueTransport } from "../src/server/providers/http";
import {
  browseRaiPlay,
  createRaiPlayProgrammeLoader,
} from "../src/server/providers/raiplay";
import type { ProviderItem } from "../src/shared/providers";

const programme = "https://www.raiplay.it/programmi/the-show";
const season = `${programme}/ContentSet-abcd.json`;
const episode = (index: number): ProviderItem => ({
  id: `episode-${index}`,
  provider: "raiplay",
  kind: "media",
  title: `Episode ${index}`,
  url: `https://www.raiplay.it/video/2026/09/episode-${index}.html`,
});

test("queueing a RaiPlay season reads its full JSON once while browsing retains pages", async () => {
  const items = Array.from({ length: 500 }, (_, index) => ({
    name: `Episode ${index}`,
    weblink: episode(index).url,
  }));
  const request = spyOn(catalogueTransport, "fetch").mockImplementation(() =>
    Promise.resolve(Response.json({ name: "Season", items }))
  );
  try {
    const result = await createRaiPlayProgrammeLoader()(season);
    expect(result.items).toHaveLength(500);
    expect(result.items[499]?.collection?.index).toBe(499);
    expect(request).toHaveBeenCalledTimes(1);
    const browse = await browseRaiPlay({ url: season });
    expect(browse.items).toHaveLength(24);
    expect(browse.nextCursor).toBe("24");
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    request.mockRestore();
  }
});

test("RaiPlay search can continue when videos outnumber programmes", async () => {
  const request = Object.assign(
    () =>
      Promise.resolve(
        Response.json({
          agg: {
            titoli: { cards: [], totale: 0 },
            video: {
              cards: [{ name: "Video 25", weblink: "/video/2026/12/v25.html" }],
              totale: 25,
            },
          },
        })
      ),
    { preconnect: () => {} }
  );
  catalogueTransport.fetch = request;
  const result = await browseRaiPlay({ query: "show", cursor: "0:24" });
  expect(result.items.map((item) => item.title)).toEqual(["Video 25"]);
  await expect(browseRaiPlay({ url: season, cursor: "0:24" })).rejects.toThrow(
    "too old"
  );
});

test("RaiPlay queue expansion rejects a 501st episode even on the final page", async () => {
  const request = spyOn(catalogueTransport, "fetch").mockImplementation(() =>
    Promise.try(() =>
      Response.json({
        name: "Season",
        items: Array.from({ length: 501 }, (_, index) => ({
          name: `Episode ${index}`,
          weblink: episode(index).url,
        })),
      })
    )
  );
  try {
    await expect(
      createRaiPlayProgrammeLoader()(`${programme}/ContentSet-ef01.json`)
    ).rejects.toThrow("more than 500 episodes");
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    request.mockRestore();
  }
});

test("RaiPlay queue expansion deduplicates its first episode", async () => {
  const load = createRaiPlayProgrammeLoader(({ url }) =>
    Promise.try(() => {
      if (url === programme) {
        return {
          title: "Show",
          items: [
            episode(0),
            {
              id: "season",
              provider: "raiplay",
              kind: "collection",
              title: "Season",
              url: season,
            },
          ],
        };
      }
      return { items: [episode(0), episode(1)] };
    })
  );
  const { items } = await load(programme);
  expect(items.map((item) => item.id)).toEqual(["episode-0", "episode-1"]);
});
