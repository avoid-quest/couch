import { Twitch } from "@avoid.quest/sources/twitch";
import type { BrowseRequest, ProviderItem, ProviderPage } from "../../shared/providers";
import { ProviderError } from "./http";
import { runtime } from "../runtime";
import { providerFailure, sourceItem, sourcePage } from "./source";

export async function browseTwitch(
  request: BrowseRequest,
  signal?: AbortSignal,
): Promise<ProviderPage> {
  const search = request.query?.trim() ?? "";
  if (search.length > 200 || /[\u0000-\u001f\u007f]/.test(search))
    throw new ProviderError("Use a Twitch search of up to 200 characters.", 400);
  if (request.cursor && (!search || !/^[a-z\d+/]{1,510}={0,2}$/i.test(request.cursor)))
    throw new ProviderError(
      "Search for a channel or choose a Twitch category to narrow the results.",
      400,
    );
  if (search && request.url)
    throw new ProviderError("Search Twitch or enter a channel URL, one at a time.", 400);
  if (search || !request.url) {
    const read = Twitch.Twitch.use((twitch) =>
      search
        ? twitch.search(search, { filter: "channels", cursor: request.cursor })
        : twitch.list(),
    );
    const result = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
    return {
      title: search ? `Twitch: ${search}` : "Live on Twitch",
      items: result.items.map((row) => sourceItem("twitch", row)),
      nextCursor: result.nextCursor,
    };
  }
  const ref = Twitch.parseUrl(request.url);
  if (ref?.shape !== "collection")
    throw new ProviderError("Enter a Twitch channel or category URL.", 400);
  const read = Twitch.Twitch.use((twitch) => twitch.get(ref.canonicalUrl));
  const value = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
  const page = sourcePage("twitch", value);
  if (value.kind === "channel" && page.item) {
    // Preserve the 50-broadcast window. The detail response includes 20.
    if (page.items.filter((row) => !row.live).length >= 20) {
      const read = Twitch.Twitch.use((twitch) => twitch.list(value.url, { limit: 50 }));
      const broadcasts = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
      page.items = broadcasts.items.map((row) => sourceItem("twitch", row));
    }
    const creator = { title: page.item.title, url: page.item.url };
    for (const row of page.items) if (!row.live) row.creator = creator;
    if (!page.items[0]?.live) page.items.unshift(page.item);
  }
  return page;
}

export async function liveTwitchChannels(
  items: ProviderItem[],
  signal?: AbortSignal,
): Promise<Map<string, Pick<ProviderItem, "live" | "subtitle">>> {
  const now = new Map<string, Pick<ProviderItem, "live" | "subtitle">>();
  const logins = items.flatMap((item) => {
    if (item.provider !== "twitch" || item.kind !== "channel") return [];
    const ref = Twitch.parseUrl(item.url);
    return ref?.kind === "channel" && ref.id ? [ref.id] : [];
  });
  if (!logins.length) return now;
  const read = Twitch.Twitch.use((twitch) => twitch.getLiveStatuses(logins));
  const statuses = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
  for (const status of Object.values(statuses)) {
    if (!status?.channelUrl) continue;
    const count = status.viewerCount;
    const viewers =
      count === undefined
        ? ""
        : `${count.toLocaleString("en-US")} ${count === 1 ? "viewer" : "viewers"}`;
    now.set(status.channelUrl, {
      live: status.isLive,
      subtitle: status.isLive ? [status.genre, viewers].filter(Boolean).join(" · ") : "Offline",
    });
  }
  return now;
}
