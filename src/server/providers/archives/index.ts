import { Radio, type BrandId } from "@avoid.quest/sources/radio";
import { SourceRequestConfig } from "@avoid.quest/sources";
import { Effect } from "effect";
import { archiveLink, type ArchiveLink } from "../../../shared/archives";
import type { BrowseRequest, ProviderItem, ProviderPage } from "../../../shared/providers";
import { runtime } from "../../runtime";
import { ProviderError, withDeadline, withProviderItem } from "../http";
import { providerFailure, sourceItem } from "../source";

const maxList = 500;
// Every station answers a search on its own: one that is slow or failing is named, and the others still show.
const searchTimeout = 3_000;
const archiveBrands: readonly { id: BrandId; name: string }[] = [
  { id: "lyl", name: "Lyl Radio" },
  { id: "nts", name: "NTS" },
  { id: "cashmere", name: "Cashmere Radio" },
  { id: "sygma", name: "Sygma Radio" },
  { id: "hkcr", name: "HKCR" },
  { id: "ipr", name: "Internet Public Radio" },
  { id: "blackout", name: "Radio BlackOut" },
  { id: "resonance-extra", name: "Resonance Extra" },
  { id: "alhara", name: "Radio Alhara" },
];

function stationLink(url: string) {
  const link = archiveLink(url);
  if (!link) throw new ProviderError("Enter a radio station's episode, show or series link.", 400);
  return link;
}

// A list's requests, however many pages it takes, share one deadline, and so do an episode's.
const deadline = (signal?: AbortSignal) => withDeadline(signal, 30_000);

async function searchArchives(query: string, signal?: AbortSignal) {
  const answers = await Promise.allSettled(
    archiveBrands.map(({ id }) => {
      const station = withDeadline(signal, searchTimeout);
      return runtime
        .runPromise(Radio.search(query, { brands: [id], limit: 12 }), { signal: station })
        .catch(providerFailure(station))
        .then((page) => page.items.map((row) => sourceItem("archives", row)));
    }),
  );
  signal?.throwIfAborted();
  const failed = archiveBrands
    .filter((_, index) => answers[index]!.status === "rejected")
    .map(({ name }) => name);
  if (failed.length === archiveBrands.length)
    throw new ProviderError("No radio archive answered. Try again shortly.");
  const lists = answers.map((answer) => (answer.status === "fulfilled" ? answer.value : []));
  // Each station ranks its own results; their best ones come first, in turn.
  const items: ProviderItem[] = [];
  for (let rank = 0; lists.some((list) => rank < list.length); rank++)
    for (const list of lists) if (list[rank]) items.push(list[rank]!);
  return {
    title: "Radio archives",
    items: [...new Map(items.map((item) => [item.id, item])).values()],
    ...(failed.length
      ? {
          warning: `${new Intl.ListFormat("en", { type: "conjunction" }).format(failed)} didn't answer.`,
        }
      : {}),
  };
}

/** A show's episodes, each placed in the list by its position, or a station's shows. */
async function listArchivePage(
  link: ArchiveLink,
  cursor: string | undefined,
  signal: AbortSignal,
): Promise<ProviderPage> {
  const read = Effect.gen(function* () {
    // Both read the same page of the station, which the second finds in kit's cache.
    const about = cursor ? undefined : yield* Radio.get(link.url);
    return { about, page: yield* Radio.list(link.url, { cursor }) };
  }).pipe(
    Effect.updateService(SourceRequestConfig, (config) => ({
      ...config,
      cacheTtlMs: 30_000,
      timeoutMs: 25_000,
    })),
  );
  const { about, page } = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
  const show = about && sourceItem("archives", about);
  const title = show?.title ?? page.items[0]?.parent?.title ?? "Radio archives";
  const offset = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
  return {
    title,
    subtitle: show?.subtitle,
    description: show?.description,
    thumbnail: show?.thumbnail,
    count: page.total,
    nextCursor: page.nextCursor,
    items: page.items.map((entry, position): ProviderItem => {
      const row = sourceItem("archives", entry);
      return entry.type === "media"
        ? { ...row, collection: { title, url: link.url, index: offset + position } }
        : row;
    }),
  };
}

export async function browseArchives(
  request: BrowseRequest,
  cancellation?: AbortSignal,
): Promise<ProviderPage> {
  const signal = deadline(cancellation);
  if (!request.url) {
    const query = request.query?.trim() ?? "";
    if (request.cursor) throw new ProviderError("Invalid archive page. Start a new search.", 400);
    return query ? searchArchives(query, signal) : { title: "Radio archives", items: [] };
  }
  const link = stationLink(request.url);
  if (link.shape !== "atom")
    return withProviderItem(
      "archives",
      link.url,
      "collection",
      await listArchivePage(link, request.cursor, signal),
    );
  if (request.cursor) throw new ProviderError("Invalid archive page. Open the episode again.", 400);
  const read = Radio.get(link.url);
  const entry = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
  const item = sourceItem("archives", entry);
  return withProviderItem("archives", link.url, "media", {
    title: item.title,
    subtitle: item.subtitle,
    thumbnail: item.thumbnail,
    description: item.description,
    items: [item],
    ...(item.creator ? { parent: item.creator } : {}),
  });
}

/** A show, resident, series or style, whole, for Play all and Autoplay: its newest 500 episodes. */
export async function loadArchiveList(
  url: string,
  cancellation?: AbortSignal,
): Promise<ProviderPage> {
  const signal = deadline(cancellation);
  const link = stationLink(url);
  if (link.shape !== "playlist") throw new ProviderError("Choose a show to play all of it.", 400);
  const first = await listArchivePage(link, undefined, signal);
  const items = [...first.items];
  for (let cursor = first.nextCursor; cursor && items.length < maxList;) {
    const page = await listArchivePage(link, cursor, signal);
    items.push(...page.items);
    cursor = page.items.length ? page.nextCursor : undefined;
  }
  const media = items.filter((item) => item.kind === "media").slice(0, maxList);
  if (!media.length) throw new ProviderError("This show has no past episodes.", 404);
  return { ...first, items: media, nextCursor: undefined };
}

/** An episode as its station describes it, placed in its show (the show is where Autoplay continues). */
export async function archiveEpisode(url: string, signal: AbortSignal): Promise<ProviderItem> {
  const link = stationLink(url);
  if (link.shape !== "atom") throw new ProviderError("Choose an episode.", 400);
  const read = Radio.get(link.url);
  const entry = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
  const item = sourceItem("archives", entry);
  return item.creator ? { ...item, collection: { ...item.creator } } : item;
}
