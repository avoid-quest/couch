import type { Media } from "@avoid.quest/sources";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { Effect } from "effect";
import { runtime } from "../runtime";
import { providerFailure, sourceItem, sourcePage } from "./source";
import type { BrowseRequest, ProviderItem, ProviderPage } from "../../shared/providers";
import type { MediaCollection } from "../../shared/media";
import { mixcloudLink } from "../../shared/mixcloud";
import { label, ProviderError, withProviderItem } from "./http";

const pageSize = 24;
// The API's largest page, used to expand a whole list for queueing.
const listPage = 100;
const maxOffset = 2_400;
const maxList = 500;
// Expanding a whole list reads up to five pages one after another; together they get the deadline one request has.
const listTime = 30_000;

function mix(row: Media): ProviderItem {
  const item = sourceItem("mixcloud", row);
  // Archive searches match genres in the description as well as the title.
  item.description = label(row.tags?.slice(0, 8).join(", ") || row.description, 2000);
  return item;
}

/**
 * One page of mixes from a list path (`/<user>/cloudcasts/`, `/<user>/playlists/<slug>/cloudcasts/`), each placed
 * in `collection` by its position in the whole list.
 */
const mixcloudMixes = Effect.fnUntraced(function* (
  path: string,
  offset: number,
  limit: number,
  collection: Omit<MediaCollection, "index">,
) {
  const target = new URL(path.replace(/cloudcasts\/$/, ""), "https://www.mixcloud.com");
  const mixcloud = yield* Mixcloud.Mixcloud;
  const page = yield* mixcloud.list(target.href, { cursor: String(offset), limit });
  const items = page.items.map((row, index) => ({
    ...mix(row),
    collection: { ...collection, index: offset + index },
  }));
  return { items, more: !!page.nextCursor };
});

function offsetOf(cursor?: string) {
  const offset = Number(cursor ?? "0");
  if (
    (cursor !== undefined && !/^(?:0|[1-9]\d{0,4})$/.test(cursor)) ||
    offset > maxOffset ||
    offset % pageSize !== 0
  )
    throw new ProviderError("Invalid Mixcloud page. Start again.", 400);
  return offset;
}

export async function browseMixcloud(
  request: BrowseRequest,
  signal?: AbortSignal,
): Promise<ProviderPage> {
  const offset = offsetOf(request.cursor);
  const next = (more: boolean) =>
    more && offset + pageSize <= maxOffset ? { nextCursor: String(offset + pageSize) } : {};
  if (!request.url) {
    const query = request.query?.trim() ?? "";
    if (!query) return { title: "Mixcloud", items: [] };
    const read = Mixcloud.Mixcloud.use((mixcloud) =>
      mixcloud.search(query, { cursor: request.cursor, limit: pageSize }),
    );
    const result = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
    return {
      title: "Mixcloud",
      items: result.items.map(mix),
      ...next(!!result.nextCursor),
    };
  }
  const page = mixcloudLink(request.url);
  if (!page) throw new ProviderError("Enter a Mixcloud mix, user or playlist link.", 400);
  if (page.kind === "mix") {
    if (offset) throw new ProviderError("Invalid Mixcloud page. Start again.", 400);
    const read = Mixcloud.Mixcloud.use((mixcloud) => mixcloud.get(page.url));
    const value = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
    if (value.type !== "media" || value.url !== page.url)
      throw new ProviderError("Mixcloud returned invalid mix information.");
    const result = sourcePage("mixcloud", value);
    return { ...result, parent: result.item?.creator };
  }
  if (page.kind === "playlists") {
    const read = Mixcloud.Mixcloud.use((mixcloud) =>
      mixcloud.listPlaylists(new URL("../", page.url).href, {
        limit: pageSize,
        cursor: request.cursor,
      }),
    );
    const value = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
    return withProviderItem("mixcloud", page.url, "collection", {
      title: "Playlists",
      items: value.items.map((row) => sourceItem("mixcloud", row)),
      ...next(!!value.nextCursor),
    });
  }
  // A user's page lists their uploads, and their playlists before the first upload.
  const read = Effect.gen(function* () {
    const mixcloud = yield* Mixcloud.Mixcloud;
    const [about, lists] = yield* Effect.all(
      [
        mixcloud.get(page.url),
        page.kind === "user" && !offset
          ? mixcloud.listPlaylists(page.url, { limit: pageSize })
          : Effect.undefined,
      ],
      { concurrency: 2 },
    );
    const mixes = yield* mixcloudMixes(`${page.path}cloudcasts/`, offset, pageSize, {
      title: about.title,
      url: page.url,
    });
    return { about, lists, mixes };
  });
  const { about, lists, mixes } = await runtime
    .runPromise(read, { signal })
    .catch(providerFailure(signal));
  const title = about.title;
  const info = sourceItem("mixcloud", about);
  return withProviderItem("mixcloud", page.url, page.kind === "user" ? "channel" : "collection", {
    title,
    thumbnail: info.thumbnail,
    description: info.description,
    subtitle: info.subtitle,
    parent: info.creator,
    count: about.type === "collection" ? about.count : undefined,
    items: [
      ...(lists ? lists.items.map((row) => sourceItem("mixcloud", row)) : []),
      ...mixes.items,
    ],
    ...next(mixes.more),
  });
}

/** A user's uploads or a playlist, whole, for Play all and Autoplay: its first 500 mixes. */
export async function loadMixcloudList(url: string, signal?: AbortSignal): Promise<ProviderPage> {
  const page = mixcloudLink(url);
  if (page?.kind !== "user" && page?.kind !== "playlist")
    throw new ProviderError("Enter a Mixcloud user or playlist link.", 400);
  const deadline = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(listTime)]);
  const read = Effect.gen(function* () {
    const { title } = yield* Mixcloud.Mixcloud.use((mixcloud) => mixcloud.get(page.url));
    const items: ProviderItem[] = [];
    for (let offset = 0; offset < maxList; offset += listPage) {
      const part = yield* mixcloudMixes(`${page.path}cloudcasts/`, offset, listPage, {
        title,
        url: page.url,
      });
      items.push(...part.items);
      if (!part.more || !part.items.length) break;
    }
    return { title, items };
  });
  const { title, items } = await runtime
    .runPromise(read, { signal: deadline })
    .catch(providerFailure(deadline));
  if (!items.length) throw new ProviderError("This Mixcloud list has no mixes.", 404);
  return { title, items: items.slice(0, maxList) };
}
