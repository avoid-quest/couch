import { Radio, type BrandId } from "@avoid.quest/sources/radio";
import { SourceRequestConfig } from "@avoid.quest/sources";
import { Effect } from "effect";
import {
  archiveLink,
  archiveStationNames,
  type ArchiveLink,
  type ArchiveStation,
} from "../../../shared/archives";
import type { BrowseRequest, ProviderItem, ProviderPage } from "../../../shared/providers";
import { catalogueTransport, ProviderError, withProviderItem } from "../http";
import { runSource, sourceItem } from "../source";

const maxList = 500;
// Every station answers a search on its own: one that is slow or failing is named, and the others still show.
const searchTimeout = 3_000;
const archiveBrands: readonly { id: BrandId; name: string }[] = [
  { id: "lyl", name: archiveStationNames.lyl },
  { id: "nts", name: archiveStationNames.nts },
  { id: "cashmere", name: archiveStationNames.cashmere },
  { id: "sygma", name: archiveStationNames.sygma },
  { id: "hkcr", name: archiveStationNames.hkcr },
  { id: "ipr", name: archiveStationNames.ipr },
  { id: "blackout", name: archiveStationNames.blackout },
  { id: "resonance-extra", name: archiveStationNames.resonance },
  { id: "alhara", name: "Radio Alhara" },
];

function stationLink(url: string) {
  const link = archiveLink(url);
  if (!link) throw new ProviderError("Enter a radio station's episode, show or series link.", 400);
  return link;
}

// A list's requests, however many pages it takes, share one deadline, and so do an episode's.
const deadline = (signal?: AbortSignal) =>
  AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(30_000)]);

const archiveStationForBrand = (station: ArchiveStation): BrandId =>
  station === "resonance" ? "resonance-extra" : station;

async function searchArchives(
  query: string,
  signal?: AbortSignal,
  request: typeof fetch = catalogueTransport.fetch,
) {
  const answers = await Promise.allSettled(
    archiveBrands.map(({ id }) =>
      runSource(
        Radio.search(query, { brands: [id], limit: 12 }),
        AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(searchTimeout)]),
        request,
      ).then((page) => page.items.map((row) => sourceItem("archives", row))),
    ),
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

async function listArchivePage(
  link: ArchiveLink,
  cursor: string | undefined,
  signal: AbortSignal,
  request: typeof fetch = catalogueTransport.fetch,
): Promise<ProviderPage> {
  const page = await runSource(
    Radio.list(link.url, cursor ? { cursor } : undefined).pipe(
      Effect.updateService(SourceRequestConfig, (config) => ({
        ...config,
        cacheTtlMs: 30_000,
        timeoutMs: 25_000,
      })),
    ),
    signal,
    request,
  );
  const title =
    link.style ??
    page.items[0]?.parent?.title ??
    archiveStationNames[link.station] ??
    archiveStationForBrand(link.station);
  const offset = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
  const items = page.items.map((entry, position) => {
    const row = sourceItem("archives", entry);
    const index =
      !link.style &&
      typeof entry.parent?.index === "number" &&
      Number.isInteger(entry.parent.index) &&
      entry.parent.index >= 0
        ? entry.parent.index
        : offset + position;
    return { ...row, collection: { title, url: link.url, index } };
  });
  return {
    title,
    items,
    ...(page.total !== undefined ? { count: page.total } : {}),
    ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
  };
}

export async function browseArchives(
  request: BrowseRequest,
  cancellation?: AbortSignal,
  fetchPage: typeof fetch = catalogueTransport.fetch,
): Promise<ProviderPage> {
  const signal = deadline(cancellation);
  if (!request.url) {
    const query = request.query?.trim() ?? "";
    if (request.cursor) throw new ProviderError("Invalid archive page. Start a new search.", 400);
    return query
      ? searchArchives(query, signal, fetchPage)
      : { title: "Radio archives", items: [] };
  }
  const link = stationLink(request.url);
  if (link.shape === "playlist")
    return withProviderItem(
      "archives",
      link.url,
      "collection",
      await listArchivePage(link, request.cursor, signal, fetchPage),
    );
  if (request.cursor) throw new ProviderError("Invalid archive page. Open the episode again.", 400);
  const entry = await runSource(Radio.get(link.url), signal, fetchPage);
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
  fetchPage: typeof fetch = catalogueTransport.fetch,
): Promise<ProviderPage> {
  const signal = deadline(cancellation);
  const link = stationLink(url);
  if (link.shape !== "playlist") throw new ProviderError("Choose a show to play all of it.", 400);
  const first = await listArchivePage(link, undefined, signal, fetchPage);
  const items = [...first.items];
  for (let cursor = first.nextCursor; cursor && items.length < maxList;) {
    const page = await listArchivePage(link, cursor, signal, fetchPage);
    items.push(...page.items);
    cursor = page.items.length ? page.nextCursor : undefined;
  }
  const media = items.filter((item) => item.kind === "media").slice(0, maxList);
  if (!media.length) throw new ProviderError("This show has no past episodes.", 404);
  return { ...first, items: media, nextCursor: undefined };
}

/** An episode as its station describes it, placed in its show (the show is where Autoplay continues). */
export async function archiveEpisode(
  url: string,
  signal: AbortSignal,
  fetchPage: typeof fetch = catalogueTransport.fetch,
): Promise<ProviderItem> {
  const link = stationLink(url);
  if (link.shape !== "atom") throw new ProviderError("Choose an episode.", 400);
  const item = sourceItem("archives", await runSource(Radio.get(link.url), signal, fetchPage));
  return item.creator ? { ...item, collection: { ...item.creator } } : item;
}
