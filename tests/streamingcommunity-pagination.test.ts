import { test, expect } from "bun:test";
import { streamingCommunityBrowse } from "../src/server/streamingcommunity";

function catalog(total?: number) {
  return (async (input: RequestInfo | URL) => {
    const page = Number(new URL(String(input)).searchParams.get("page") ?? 1);
    const count = total === undefined ? 60 : Math.max(0, Math.min(60, total - (page - 1) * 60));
    const data = {
      component: "Titles/Browse",
      props: {
        ...(total === undefined ? {} : { totalCount: total }),
        titles: Array.from({ length: count }, (_, index) => {
          const id = (page - 1) * 60 + index + 1;
          return { id, slug: `title-${id}`, name: `Title ${id}`, type: "movie" };
        }),
      },
    };
    return new Response(
      `<div data-page="${JSON.stringify(data).replaceAll('"', "&quot;")}"></div>`,
    );
  }) as typeof fetch;
}

test("root catalog advances to its cursor and returns to page one", async () => {
  const fetchPage = catalog(120);
  const first = await streamingCommunityBrowse({}, undefined, undefined, fetchPage);
  const second = await streamingCommunityBrowse(
    { cursor: first.nextCursor },
    undefined,
    undefined,
    fetchPage,
  );
  expect(first.items[0]?.title).toBe("Title 1");
  expect(second.items[0]?.title).toBe("Title 61");
  expect(
    (await streamingCommunityBrowse({ cursor: "1" }, undefined, undefined, fetchPage)).items,
  ).toEqual(first.items);
});

for (const [total, page, next] of [
  [120, 1, "2"],
  [120, 2, undefined],
  [undefined, 2, "3"],
] as const) {
  test(`catalog total ${total}, page ${page} has next cursor ${next}`, async () => {
    const result = await streamingCommunityBrowse(
      { url: "https://streamingcommunityz.pictures/it/archive", cursor: String(page) },
      undefined,
      undefined,
      catalog(total),
    );
    expect(result.nextCursor).toBe(next);
  });
}

test("text search still sends query and cursor", async () => {
  let target: URL | undefined;
  const fetchPage = (async (input: RequestInfo | URL) => {
    target = new URL(String(input));
    return catalog(121)(input);
  }) as typeof fetch;
  const page = await streamingCommunityBrowse(
    { query: "Breaking Bad", cursor: "2" },
    undefined,
    undefined,
    fetchPage,
  );
  expect(target?.pathname).toBe("/it/search");
  expect(target?.searchParams.get("q")).toBe("Breaking Bad");
  expect(page.items[0]?.title).toBe("Title 61");
});

test("a saved archive preserves filters on the current origin and pages independently", async () => {
  const url =
    "https://streamingcommunityz.pictures/it/archive?type=tv&year=2020&score=7&country%5B%5D=11&country%5B%5D=14";
  const origin = "https://streamingcommunityz.place";
  let requested: URL | undefined;
  const page = await streamingCommunityBrowse(
    { url: url + "&page=9&token=private", cursor: "2" },
    origin,
    undefined,
    (async (input: RequestInfo | URL) => {
      requested = new URL(String(input));
      return catalog(121)(input);
    }) as typeof fetch,
  );
  expect(requested?.origin).toBe(origin);
  expect([...requested!.searchParams]).toEqual([
    ["type", "tv"],
    ["year", "2020"],
    ["score", "7"],
    ["country[]", "11"],
    ["country[]", "14"],
    ["page", "2"],
  ]);
  expect(page.item?.url).toBe(url);
});

test("a pasted search stays saveable and loads the requested page once", async () => {
  const calls: string[] = [];
  const page = await streamingCommunityBrowse(
    { url: "https://streamingcommunityz.pictures/it/search?q=Test&g=drama", cursor: "2" },
    undefined,
    undefined,
    (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return catalog(121)(input);
    }) as typeof fetch,
  );
  expect(calls).toHaveLength(1);
  expect(Object.fromEntries(new URL(calls[0]!).searchParams)).toEqual({
    q: "Test",
    g: "drama",
    page: "2",
  });
  expect(page.item?.url).toBe("https://streamingcommunityz.pictures/it/search?q=Test&g=drama");
  expect(page.items[0]?.title).toBe("Title 61");
});
