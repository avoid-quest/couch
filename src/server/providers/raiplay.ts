import { RaiPlay, parseRaiPlayUrl } from "@avoid.quest/sources/raiplay";
import { Effect } from "effect";
import type { SourceItem } from "@avoid.quest/sources";
import type { BrowseRequest, ProviderItem, ProviderPage } from "../../shared/providers";
import { raiPlaySeason } from "../../shared/providers";
import { runtime } from "../runtime";
import { ProviderError, withProviderItem } from "./http";
import { providerFailure, sourceItem, withPageCache } from "./source";

function row(value: SourceItem) {
  const item = sourceItem("raiplay", value);
  if (value.kind === "season") item.title = item.title.replace(/ - Puntate$/i, "");
  if (item.subtitle) item.subtitle = item.subtitle.replace(raiPlaySeason, "");
  return item;
}

export async function browseRaiPlay(
  request: BrowseRequest,
  signal?: AbortSignal,
): Promise<ProviderPage> {
  const query = request.query?.trim().replace(/\s+/g, " ");
  const { cursor } = request;
  const pagePattern = query ? /^\d{1,4}(?::\d{1,4})?$/ : /^\d{1,4}$/;
  if (cursor !== undefined && !pagePattern.test(cursor))
    throw new ProviderError("Invalid RaiPlay page. Start again.", 400);
  if (query && (query.length < 2 || query.length > 200))
    throw new ProviderError("Search RaiPlay with 2 to 200 characters.", 400);
  const target = !query && request.url ? parseRaiPlayUrl(request.url) : undefined;
  if (!query && request.url && !target)
    throw new ProviderError("Use a RaiPlay catalog or video URL.", 400);
  if (target && !query && !cursor && target.kind !== "guide" && target.kind !== "live-directory") {
    const value = await runtime
      .runPromise(RaiPlay.RaiPlay.use((raiplay) => raiplay.get(target.url)).pipe(withPageCache), {
        signal,
      })
      .catch(providerFailure(signal));
    const item = row(value);
    const items = value.type === "media" ? [item] : (value.items ?? []).map(row);
    const count = value.type === "collection" ? value.count : undefined;
    return {
      title: item.title,
      item,
      items,
      count,
      nextCursor: count && items.length && count > items.length ? String(items.length) : undefined,
      thumbnail: item.thumbnail,
      description: item.description,
      parent: item.collection,
    };
  }
  const read = RaiPlay.RaiPlay.use((raiplay) =>
    query ? raiplay.search(query, { cursor }) : raiplay.list(target?.url, { cursor }),
  );
  const result = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
  const items = result.items.map(row);
  const title = query
    ? `RaiPlay: ${query}`
    : target?.kind === "guide"
      ? "RaiPlay Replay"
      : target?.kind === "live-directory"
        ? "On now"
        : (items.find((item) => item.collection?.url === target?.url)?.collection?.title ??
          "RaiPlay");
  const page = { title, items, nextCursor: result.nextCursor, thumbnail: items[0]?.thumbnail };
  return target ? withProviderItem("raiplay", target.url, "collection", page) : page;
}

// Keep one session of page reads per queue expansion. A season is one JSON
// document even when its visible rows span several pages.
const readProgramme = Effect.fn("Couch.readProgramme")(function* (url: string) {
  const entries: SourceItem[] = [];
  let cursor: string | undefined;
  do {
    const page = yield* RaiPlay.RaiPlay.use((raiplay) => raiplay.list(url, { cursor, limit: 100 }));
    if ((page.total ?? 0) > 500) return undefined;
    entries.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor && entries.length <= 500);
  return entries;
});
async function programmePage({ url }: BrowseRequest, signal?: AbortSignal): Promise<ProviderPage> {
  if (!url) throw new ProviderError("Choose a programme.", 400);
  const entries = await runtime
    .runPromise(readProgramme(url).pipe(withPageCache), { signal })
    .catch(providerFailure(signal));
  if (!entries)
    throw new ProviderError(
      "This RaiPlay programme has more than 500 episodes. Save individual episodes instead.",
      400,
    );
  const items = entries.map(row);
  return { title: items[0]?.collection?.title ?? "RaiPlay", items };
}

export function createRaiPlayProgrammeLoader(browse: typeof browseRaiPlay = programmePage) {
  const allItems = async (url: string, signal?: AbortSignal) => {
    let title = "RaiPlay";
    const items: ProviderItem[] = [];
    let cursor: string | undefined;
    for (;;) {
      signal?.throwIfAborted();
      const result = await browse({ url, ...(cursor ? { cursor } : {}) }, signal);
      if (result.title) title = result.title;
      items.push(...result.items);
      if (items.length > 500)
        throw new ProviderError(
          "This RaiPlay programme has more than 500 episodes. Save individual episodes instead.",
          400,
        );
      if (!result.nextCursor) return { title, items };
      cursor = result.nextCursor;
    }
  };
  return async function loadRaiPlayProgramme(
    url: string,
    signal?: AbortSignal,
  ): Promise<ProviderPage> {
    signal?.throwIfAborted();
    const ref = parseRaiPlayUrl(url);
    if (!ref) throw new ProviderError("Invalid RaiPlay programme.", 400);
    const source = new URL(ref.url);
    source.hash = "";
    // Only programmes and their season sets are lists of episodes; other catalog
    // pages mix live channels, guides, and genres that do not belong in a playlist.
    if (
      !/^\/(?:programmi|collezioni)\/[a-z0-9_%.-]+(?:\/ContentSet-[a-f0-9-]+\.json)?$/i.test(
        source.pathname,
      )
    ) {
      throw new ProviderError(
        "Choose a RaiPlay programme or collection link to save it as a playlist.",
        400,
      );
    }
    const { title, items } = await allItems(source.href, signal);
    // The programme's first episode may also appear in its newest season.
    const episodes = new Map(
      items.filter((item) => item.kind === "media").map((item) => [item.id, item]),
    );
    for (const item of items) {
      if (
        item.kind !== "collection" ||
        !/\/ContentSet-[a-f0-9-]+\.json$/i.test(new URL(item.url).pathname)
      )
        continue;
      for (const episode of (await allItems(item.url, signal)).items) {
        if (episode.kind === "media") episodes.set(episode.id, episode);
      }
      if (episodes.size > 500)
        throw new ProviderError(
          "This RaiPlay programme has more than 500 episodes. Save individual episodes instead.",
          400,
        );
    }
    if (!episodes.size)
      throw new ProviderError(
        "This RaiPlay programme has no playable episodes. Open it in RaiPlay to check availability.",
        404,
      );
    return { title, items: [...episodes.values()] };
  };
}

export const loadRaiPlayProgramme = createRaiPlayProgrammeLoader();
