import { Predicate } from "effect";
import {
  maxCollectionIndex,
  providerPageSize,
  providerForUrl,
  type ProviderId,
} from "../shared/providers";
import type { CollectionLink, MediaCollection } from "../shared/media";
import { readFrom } from "../shared/page-paths";

export function readCollectionSearch(search: Record<string, unknown>) {
  const url = typeof search.url === "string" && search.url.length <= 4096 ? search.url : undefined;
  const provider =
    [
      "youtube",
      "twitch",
      "raiplay",
      "bandcamp",
      "soundcloud",
      "streamingcommunity",
      "movies123",
      "animesaturn",
      "animeunity",
      "mixcloud",
      "archives",
      "spotify",
    ].includes(String(search.provider)) &&
    (search.url === undefined ||
      search.url === "" ||
      (!!url && providerForUrl(url) === search.provider))
      ? (search.provider as ProviderId)
      : undefined;
  const cursors =
    Array.isArray(search.cursors) &&
    search.cursors.length <= 100 &&
    search.cursors.every(
      (cursor) => typeof cursor === "string" && cursor.length > 0 && cursor.length <= 4096,
    )
      ? (search.cursors as string[])
      : [];
  const page =
    typeof search.page === "number" &&
    Number.isSafeInteger(search.page) &&
    search.page > 0 &&
    search.page <= 10000
      ? search.page
      : 1;
  const filter = typeof search.filter === "string" ? search.filter.slice(0, 200) : "";
  const part = typeof search.part === "string" ? search.part.slice(0, 300) : "";
  const validLink = (link: unknown): link is CollectionLink =>
    Predicate.isObjectOrArray(link) &&
    "title" in link &&
    typeof link.title === "string" &&
    link.title.length > 0 &&
    link.title.length <= 300 &&
    !/[\u0000-\u001f\u007f]/.test(link.title) &&
    "url" in link &&
    typeof link.url === "string" &&
    link.url.length <= 4096 &&
    !!provider &&
    providerForUrl(link.url) === provider;
  const value = search.context;
  const context: MediaCollection | undefined = validLink(value)
    ? {
        title: value.title,
        url: value.url,
        ...("parent" in value && validLink(value.parent) ? { parent: value.parent } : {}),
        ...("index" in value &&
        typeof value.index === "number" &&
        Number.isSafeInteger(value.index) &&
        value.index >= 0 &&
        value.index <= maxCollectionIndex
          ? { index: value.index }
          : {}),
      }
    : undefined;
  const from = readFrom(search.from);
  return {
    provider,
    url,
    cursors,
    page,
    filter,
    part,
    ...(context ? { context } : {}),
    ...(from ? { from } : {}),
  };
}

/** How many items a provider's remote list pages hold, for the lists that page upstream. */
function remotePageSize(provider: ProviderId, url: string) {
  if (provider === "animesaturn") return 50;
  // NTS is the only station whose shows page upstream, 12 episodes at a time.
  if (provider === "archives") return new URL(url).hostname === "www.nts.live" ? 12 : undefined;
  return ["youtube", "raiplay", "mixcloud", "soundcloud"].includes(provider)
    ? providerPageSize
    : undefined;
}

/** The cursor of the page holding an item of a remote list: AnimeSaturn numbers its pages, the others count offsets. */
export function providerCollectionCursor(provider: ProviderId, collection: MediaCollection) {
  const size = remotePageSize(provider, collection.url);
  if (!size || collection.index == null || collection.index < size) return;
  const page = Math.floor(collection.index / size);
  return String(provider === "animesaturn" ? page : page * size);
}

export function collectionPagination(
  count: number,
  requested: number,
  cursors: string[],
  nextCursor?: string,
) {
  const remote = cursors.length > 0 || !!nextCursor;
  const pages = remote ? undefined : Math.max(1, Math.ceil(count / providerPageSize));
  const page = remote ? cursors.length + 1 : Math.min(requested, pages!);
  return {
    remote,
    page,
    pages,
    start: remote ? 0 : (page - 1) * providerPageSize,
    end: remote ? count : Math.min(page * providerPageSize, count),
    previous: remote ? cursors.length > 0 : page > 1,
    next: remote ? !!nextCursor : page < pages!,
  };
}
