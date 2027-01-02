import type { SourceItem } from "@avoid.quest/sources";
import { Twitch } from "@avoid.quest/sources/twitch";

import type {
  BrowseRequest,
  ProviderItem,
  ProviderPage,
} from "../../shared/providers";
import { ProviderError } from "./http";
import { readSource, sourceItem, sourcePage } from "./source";

async function channelPage(
  { url }: SourceItem,
  page: ProviderPage,
  channel: ProviderItem,
  signal?: AbortSignal
) {
  if (page.items.filter((row) => !row.live).length >= 20) {
    const broadcasts = await readSource(
      Twitch.list(url, { limit: 50 }),
      signal
    );
    page.items = broadcasts.items.map((row) => sourceItem("twitch", row));
  }
  const creator = { title: channel.title, url: channel.url };
  for (const row of page.items) if (!row.live) row.creator = creator;
  if (!page.items[0]?.live) page.items.unshift(channel);
  return page;
}

async function searchPage(search: string, signal?: AbortSignal) {
  const read = search
    ? Twitch.search(search, { filter: "channels", limit: 50 })
    : Twitch.list();
  const result = await readSource(read, signal);
  return {
    title: search ? `Twitch: ${search}` : "Live on Twitch",
    items: result.items.map((row) => sourceItem("twitch", row)),
  };
}

export async function browseTwitch(
  request: BrowseRequest,
  signal?: AbortSignal
): Promise<ProviderPage> {
  const search = request.query?.trim() ?? "";
  if (search.length > 200 || /[\u0000-\u001f\u007f]/u.test(search))
    throw new ProviderError(
      "Use a Twitch search of up to 200 characters.",
      400
    );
  if (request.cursor)
    throw new ProviderError(
      "Search for a channel or choose a Twitch category to narrow the results.",
      400
    );
  if (search && request.url)
    throw new ProviderError(
      "Search Twitch or enter a channel URL, one at a time.",
      400
    );
  if (!request.url) return searchPage(search, signal);
  const ref = Twitch.parseUrl(request.url);
  if (ref?.shape !== "collection")
    throw new ProviderError("Enter a Twitch channel or category URL.", 400);
  const value = await readSource(Twitch.get(ref.canonicalUrl), signal);
  const page = sourcePage("twitch", value);
  return value.kind === "channel" && page.item
    ? channelPage(value, page, page.item, signal)
    : page;
}

export async function liveTwitchChannels(
  items: ProviderItem[],
  signal?: AbortSignal
): Promise<Map<string, Pick<ProviderItem, "live" | "subtitle">>> {
  const now = new Map<string, Pick<ProviderItem, "live" | "subtitle">>();
  const logins = items.flatMap((item) => {
    if (item.provider !== "twitch" || item.kind !== "channel") return [];
    const ref = Twitch.parseUrl(item.url);
    return ref?.kind === "channel" && ref.id ? [ref.id] : [];
  });
  if (!logins.length) return now;
  const read = Twitch.getLiveStatuses(logins);
  const statuses = await readSource(read, signal);
  for (const status of Object.values(statuses)) {
    if (!status?.channelUrl) continue;
    const count = status.viewerCount;
    const viewers =
      count === undefined
        ? ""
        : `${count.toLocaleString("en-US")} ${count === 1 ? "viewer" : "viewers"}`;
    now.set(status.channelUrl, {
      live: status.isLive,
      subtitle: status.isLive
        ? [status.genre, viewers].filter(Boolean).join(" · ")
        : "Offline",
    });
  }
  return now;
}
