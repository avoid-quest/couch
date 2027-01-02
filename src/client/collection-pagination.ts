import { Predicate } from "effect";

import type { CollectionLink, MediaCollection } from "../shared/media";
import { readFrom } from "../shared/page-paths";
import {
  maxCollectionIndex,
  providerPageSize,
  isProviderId,
  providerForUrl,
  type ProviderId,
} from "../shared/providers";

const isCursor = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 4096;

export function readCollectionSearch(search: Record<string, unknown>) {
  const url =
    typeof search.url === "string" && search.url.length <= 4096
      ? search.url
      : undefined;
  const { provider: named, cursors: given } = search;
  const provider =
    isProviderId(named) &&
    (search.url === undefined ||
      search.url === "" ||
      (!!url && providerForUrl(url) === named))
      ? named
      : undefined;
  const cursors =
    Array.isArray(given) && given.length <= 100 && given.every(isCursor)
      ? given
      : [];
  const page =
    typeof search.page === "number" &&
    Number.isSafeInteger(search.page) &&
    search.page > 0 &&
    search.page <= 10000
      ? search.page
      : 1;
  const filter =
    typeof search.filter === "string" ? search.filter.slice(0, 200) : "";
  const part = typeof search.part === "string" ? search.part.slice(0, 300) : "";
  const validLink = (link: unknown): link is CollectionLink =>
    Predicate.isObjectOrArray(link) &&
    "title" in link &&
    typeof link.title === "string" &&
    link.title.length > 0 &&
    link.title.length <= 300 &&
    !/[\u0000-\u001f\u007f]/u.test(link.title) &&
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
        ...("parent" in value && validLink(value.parent)
          ? { parent: value.parent }
          : {}),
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

function remotePageSize(provider: ProviderId, url: string) {
  if (provider === "animesaturn") return 50;
  if (provider === "archives")
    return new URL(url).hostname === "www.nts.live" ? 12 : undefined;
  return ["youtube", "raiplay", "mixcloud", "soundcloud"].includes(provider)
    ? providerPageSize
    : undefined;
}

export function providerCollectionCursor(
  provider: ProviderId,
  collection: MediaCollection
) {
  const size = remotePageSize(provider, collection.url);
  if (!size || Predicate.isNullish(collection.index) || collection.index < size)
    return;
  const page = Math.floor(collection.index / size);
  return String(provider === "animesaturn" ? page : page * size);
}

export function collectionPagination(
  count: number,
  requested: number,
  cursors: string[],
  nextCursor?: string
) {
  if (cursors.length > 0 || nextCursor)
    return {
      remote: true,
      page: cursors.length + 1,
      pages: undefined,
      start: 0,
      end: count,
      previous: cursors.length > 0,
      next: !!nextCursor,
    };
  const pages = Math.max(1, Math.ceil(count / providerPageSize));
  const page = Math.min(requested, pages);
  return {
    remote: false,
    page,
    pages,
    start: (page - 1) * providerPageSize,
    end: Math.min(page * providerPageSize, count),
    previous: page > 1,
    next: page < pages,
  };
}
