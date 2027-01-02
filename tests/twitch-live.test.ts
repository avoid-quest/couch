import { afterEach, expect, test } from "bun:test";

import { createProviders } from "../src/server/providers";
import {
  catalogueTransport,
  providerItemId,
} from "../src/server/providers/http";
import { sourceItem } from "../src/server/providers/source";
import { liveTwitchChannels } from "../src/server/providers/twitch";
import type { ProviderItem } from "../src/shared/providers";
import { bodyOf, fetching } from "./values.fixture";

const realFetch = catalogueTransport.fetch;
afterEach(() => {
  catalogueTransport.fetch = realFetch;
});
const channel = (login: string): ProviderItem => ({
  id: login,
  provider: "twitch",
  kind: "channel",
  title: login,
  url: `https://www.twitch.tv/${login}`,
  subtitle: "Offline",
  live: false,
});

test("saved Twitch channels are asked about in one query and say whether they are live now", async () => {
  const asked: unknown[] = [];
  catalogueTransport.fetch = fetching(async (url, init) => {
    const { variables } = await bodyOf<{ variables: unknown }>(
      new Request(url, init)
    );
    asked.push(variables);
    return Response.json({
      data: {
        users: [
          {
            login: "live",
            stream: {
              id: "1",
              viewersCount: 1204,
              game: { name: "Just Chatting" },
            },
          },
          { login: "asleep", stream: null },
        ],
      },
    });
  });
  const now = await liveTwitchChannels([
    channel("live"),
    channel("asleep"),
    channel("turbo"),
    { ...channel("video"), url: "https://www.twitch.tv/videos/123456" },
    { ...channel("playing"), kind: "media" },
    {
      ...channel("other"),
      provider: "youtube",
      url: "https://www.youtube.com/@other",
    },
  ]);
  expect(asked).toEqual([{ logins: ["live", "asleep"] }]);
  expect(now.get("https://www.twitch.tv/live")).toEqual({
    live: true,
    subtitle: "Just Chatting · 1,204 viewers",
  });
  expect(now.get("https://www.twitch.tv/asleep")).toEqual({
    live: false,
    subtitle: "Offline",
  });
});

test("more than 100 saved Twitch channels are asked about 100 at a time", async () => {
  const asked: string[][] = [];
  catalogueTransport.fetch = fetching(async (url, init) => {
    const { variables } = await bodyOf<{ variables: { logins: string[] } }>(
      new Request(url, init)
    );
    const { logins } = variables;
    asked.push(logins);
    return Response.json({
      data: { users: logins.map((login) => ({ login, stream: null })) },
    });
  });
  const now = await liveTwitchChannels(
    Array.from({ length: 250 }, (_, index) => channel(`c${index}`))
  );
  expect(asked.map((logins) => logins.length)).toEqual([100, 100, 50]);
  expect(now.get("https://www.twitch.tv/c249")).toEqual({
    live: false,
    subtitle: "Offline",
  });
});

test("saved items keep what they were saved with when Twitch doesn't answer, and Twitch is asked once meanwhile", async () => {
  let asked = 0;
  const providers = createProviders({
    databasePath: ":memory:",
    liveChannels: () =>
      Promise.try(() => {
        asked++;
        throw new Error("Unavailable");
      }),
  });
  const post = (item: ProviderItem) =>
    providers.handle(
      new Request("http://couch/api/providers/favorites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item }),
      })
    );
  const read = async () => {
    const { favorites } = await bodyOf<{ favorites: ProviderItem[] }>(
      providers.handle(new Request("http://couch/api/providers/favorites"))
    );
    return favorites;
  };
  await post(channel("asleep"));
  const [favorites] = await Promise.all([read(), read()]);
  await read();
  expect(
    favorites.map((item) => [item.title, item.live, item.subtitle])
  ).toEqual([["asleep", false, "Offline"]]);
  expect(asked).toBe(1);
  providers.close();
});

test("saved channels don't wait for Twitch, and say who is live once it answers", async () => {
  const twitch =
    Promise.withResolvers<Awaited<ReturnType<typeof liveTwitchChannels>>>();
  let changed = Promise.withResolvers<void>();
  const providers = createProviders({
    databasePath: ":memory:",
    liveChannels: () => twitch.promise,
    onChange: () => changed.resolve(),
  });
  const read = async () => {
    const answer = await providers.handle(
      new Request("http://couch/api/providers/favorites")
    );
    const { favorites } = await bodyOf<{ favorites: ProviderItem[] }>(answer);
    return favorites[0]?.live;
  };
  const item = { ...channel("someone"), live: false };
  await providers.handle(
    new Request("http://couch/api/providers/favorites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ item }),
    })
  );
  changed = Promise.withResolvers<void>();
  expect(await read()).toBe(false);
  twitch.resolve(new Map([[item.url, { live: true, subtitle: "Music" }]]));
  await changed.promise;
  expect(await read()).toBe(true);
  providers.close();
});

test("Twitch clips and broadcasts with the same provider ID keep distinct saved page identities", () => {
  const media = {
    type: "media",
    source: "twitch",
    kind: "video",
    title: "Replay",
    id: "12345",
  } as const;
  const clip = sourceItem("twitch", {
    ...media,
    url: "https://clips.twitch.tv/12345",
  });
  const broadcast = sourceItem("twitch", {
    ...media,
    url: "https://www.twitch.tv/videos/12345",
  });
  expect(broadcast.id).toBe(providerItemId("twitch", broadcast.url));
  expect(clip.id).not.toBe(broadcast.id);
});
