import type { ProviderId, ProviderPage } from "./providers";

const season = /\b(?:season|stagione)[\s-]+(?<number>\d+)/iu;
const seasonOf = (item: { title: string; url: string }) =>
  Number(season.exec(`${item.title} ${item.url}`)?.groups?.number ?? 0);

export const isPartOf = (url: string, page?: { url: string }) =>
  !!page && url.startsWith(`${page.url}/`);

export function newestPart(page: Pick<ProviderPage, "item" | "items">) {
  const parts = page.items.filter(
    (item) =>
      item.kind === "collection" &&
      isPartOf(item.url, page.item) &&
      (seasonOf(item) || /\/videos$|\/ContentSet-/u.test(item.url))
  );
  const latest = Math.max(0, ...parts.map(seasonOf));
  return parts.find((item) => seasonOf(item) === latest);
}

const catalogues: ProviderId[] = [
  "streamingcommunity",
  "movies123",
  "animesaturn",
  "animeunity",
];

export const newestLast = (
  provider: ProviderId,
  page: Pick<ProviderPage, "items" | "nextCursor">
) =>
  catalogues.includes(provider) &&
  !page.nextCursor &&
  page.items.every((item) => item.kind === "media");
