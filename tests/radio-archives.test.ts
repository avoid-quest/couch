import { afterEach, expect, test } from "bun:test";
import { archiveLink, onStationSite } from "../src/shared/archives";
import { mixcloudLink } from "../src/shared/mixcloud";
import { providerForUrl, publicProviderMediaUrl } from "../src/shared/providers";
import { browseArchives, loadArchiveList } from "../src/server/providers/archives";
import { browseMixcloud } from "../src/server/providers/mixcloud";
import { catalogueTransport, htmlLabel as label } from "../src/server/providers/http";
import { createWebMediaResolver } from "../src/server/web-media";
import { createContinuationResolver } from "../src/server/continuation";
import { providerCollectionCursor } from "../src/client/collection-pagination";
import bailefunk from "./fixtures/archives/lyl-baile-funk.json";
import lylSearch from "./fixtures/archives/lyl-search.json";
import blackoutPodcast from "./fixtures/archives/blackout-podcast.json";
import hkcrShow from "./fixtures/archives/hkcr-show.json";
import mixcloudUser from "./fixtures/archives/mixcloud-user.json";
import mixcloudCloudcasts from "./fixtures/archives/mixcloud-cloudcasts.json";
import mixcloudPlaylists from "./fixtures/archives/mixcloud-playlists.json";

const realFetch = catalogueTransport.fetch;
afterEach(() => {
  catalogueTransport.fetch = realFetch;
});
type Route = (url: URL, body: unknown) => Response | undefined;
function serve(...routes: Route[]) {
  const asked: string[] = [];
  catalogueTransport.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const rawUrl = input instanceof Request ? input.url : String(input);
    const url = new URL(rawUrl);
    asked.push(url.href);
    const rawBody =
      init.body ?? (input instanceof Request ? await input.clone().text() : undefined);
    const text =
      typeof rawBody === "string"
        ? rawBody
        : rawBody instanceof Uint8Array
          ? new TextDecoder().decode(rawBody)
          : undefined;
    const body = text ? JSON.parse(text) : undefined;
    for (const route of routes) {
      const response = route(url, body);
      if (response) return response;
    }
    throw new TypeError(`Unexpected request ${url.href}`);
  }) as typeof fetch;
  return asked;
}
const lylGraphql: Route = (url, body) => {
  if (url.href !== "https://strapi.lyl.live/graphql") return;
  const { query, variables } = body as {
    query: string;
    variables: Record<string, unknown>;
  };
  if (query.includes("showsByStyles"))
    return Response.json({ data: { showsByStyles: bailefunk.showsByStyles } });
  const episodes =
    bailefunk.episodesByShow[variables.show as keyof typeof bailefunk.episodesByShow];
  return Response.json({
    data: { episodesByShow: variables.start ? [] : episodes },
  });
};

test("a station's link says what it is, from the link alone", () => {
  expect(archiveLink("https://lyl.live/shows/residents?styles=Baile%20Funk")).toEqual({
    provider: "archives",
    shape: "playlist",
    url: "https://lyl.live/shows/residents?styles=Baile%20Funk",
  });
  expect(archiveLink("https://lyl.live/episode/dj-ale")?.shape).toBe("atom");
  expect(archiveLink("https://radioblackout.org/shows/arsider")).toMatchObject({
    shape: "playlist",
    url: "https://radioblackout.org/shows/arsider/",
  });
  expect(
    archiveLink("https://www.nts.live/shows/minimal-effort/episodes/x-1st-may-2026?utm=1"),
  ).toMatchObject({
    shape: "atom",
    url: "https://www.nts.live/shows/minimal-effort/episodes/x-1st-may-2026",
  });
  expect(archiveLink("https://www.nts.live/shows/minimal-effort/episodes")?.url).toBe(
    "https://www.nts.live/shows/minimal-effort",
  );
  for (const url of ["https://www.nts.live/shows/episodes", "https://lyl.live/episode/episodes"])
    expect(archiveLink(url)?.url).toBe(url);
  // A WordPress slug keeps the station's own lower-case escapes, so a pasted link matches its show's list.
  expect(archiveLink("https://radioblackout.org/podcast/flinta-☽")?.url).toBe(
    "https://radioblackout.org/podcast/flinta-%e2%98%bd/",
  );
  expect(archiveLink("https://radioblackout.org/podcast/☽-flinta")?.url).toBe(
    "https://radioblackout.org/podcast/%e2%98%bd-flinta/",
  );
  expect(archiveLink(`https://lyl.live/episode/${"a".repeat(300)}`)).toBeDefined();
  expect(archiveLink(`https://lyl.live/episode/${"a".repeat(301)}`)).toBeUndefined();
  // All of a station's shows are a page to choose from, not one list to play.
  expect(archiveLink("http://www.cashmereradio.com/shows")).toEqual({
    provider: "archives",
    shape: "page",
    url: "https://cashmereradio.com/shows/",
  });
  expect(archiveLink("https://lyl.live/about")).toBeUndefined();
  // Radio Alhara's archive opens as the Mixcloud user it is.
  expect(archiveLink("https://www.mixcloud.com/RadioAlhara/")).toBeUndefined();
  expect(onStationSite("https://www.lyl.live/about", "https://icecast.lyl.live/live")).toBe(true);
  expect(onStationSite("https://lyl.live/", "https://notlyl.live/live")).toBe(false);
  expect(mixcloudLink("https://www.mixcloud.com/lylradio/dj-alé-dj-alé-22102026/")).toMatchObject({
    shape: "atom",
    url: "https://www.mixcloud.com/lylradio/dj-al%C3%A9-dj-al%C3%A9-22102026/",
  });
  expect(mixcloudLink("https://mixcloud.com/lylradio/uploads/")).toMatchObject({
    kind: "user",
    shape: "playlist",
    url: "https://www.mixcloud.com/lylradio/",
  });
  expect(
    mixcloudLink("https://www.mixcloud.com/lylradio/playlists/meakusma-festival-2022/"),
  ).toMatchObject({
    kind: "playlist",
  });
  // A user's playlists are a page to choose from, not one list to play.
  expect(mixcloudLink("https://www.mixcloud.com/lylradio/playlists/")).toMatchObject({
    kind: "playlists",
    shape: "page",
  });
  expect(mixcloudLink("https://www.mixcloud.com/lylradio/favorites/")).toMatchObject({
    kind: "favorites",
    shape: "playlist",
  });
  expect(mixcloudLink("https://www.mixcloud.com/lylradio/followers/")).toBeUndefined();
  expect(mixcloudLink("https://www.mixcloud.com/discover/jazz/")).toBeUndefined();
  expect(providerForUrl("https://hkcr.live/residents/lethal-fantasies")).toBe("archives");
  expect(providerForUrl("https://www.mixcloud.com/NTSRadio/")).toBe("mixcloud");
  expect(publicProviderMediaUrl("https://radio.syg.ma/episodes/expired-17-ijji")).toBe(
    "https://radio.syg.ma/episodes/expired-17-ijji",
  );
  expect(publicProviderMediaUrl("https://radio.syg.ma/shows/expired")).toBeUndefined();
});

test("LYL's residents for a style list every past episode of their shows once, newest first", async () => {
  serve(lylGraphql);
  const url = "https://lyl.live/shows/residents?styles=Baile%20Funk";
  const page = await browseArchives({ url });
  expect(page.title).toBe("Baile Funk");
  expect(page.items).toHaveLength(44);
  expect(page.item).toMatchObject({ kind: "collection", url });
  const dates = page.items.map((item) => Date.parse(item.subtitle!.split(" · ").at(-1)!));
  expect(dates.every(Number.isFinite)).toBe(true);
  expect(dates).toEqual(dates.toSorted((a, b) => b - a));
  expect(page.items.map((item) => item.collection?.index)).toEqual([...Array(44).keys()]);
  expect(page.items[0]).toMatchObject({
    provider: "archives",
    kind: "media",
    creator: { url: expect.stringMatching(/^https:\/\/lyl\.live\/show\//) },
    collection: { title: "Baile Funk", url },
  });
  expect((await loadArchiveList(url)).items).toHaveLength(44);
});

// Radio BlackOut's own answers for one show, whose newest episode doesn't carry its name.
// Not ARSIDER, which other tests read: Core's radio session keeps a show's pages for 30 s.
const blackoutShow: Route = (url) => {
  if (url.hostname !== "radioblackout.org") return;
  const episode = (slug: string, title: string, recording_date: string) => ({
    slug,
    title,
    recording_date,
    show: { name: "BOBINA", slug: "bobina" },
  });
  const named = episode("bobina-rol", "BOBINA – ROL", "2026-09-10");
  if (url.pathname.endsWith("/podcastfilter")) return Response.json([{ id: 8170, name: "bobina" }]);
  if (url.pathname.endsWith("/podcast"))
    return Response.json(
      url.searchParams.has("search")
        ? [named]
        : [episode("a-bocca-piena", "A BOCCA PIENA", "2026-11-19"), named],
    );
  return Response.json([
    {
      slug: "bobina",
      title: "BOBINA",
      excerpt: { rendered: "<p>Giovedì notte</p>" },
      featured_media: { file: "2018/04/bobina.png" },
    },
  ]);
};

test("a show's page says what it is: its station, its words and its picture", async () => {
  const asked = serve(blackoutShow);
  const page = await browseArchives({ url: "https://radioblackout.org/shows/bobina" });
  expect(page).toMatchObject({
    title: "BOBINA",
    subtitle: "Radio BlackOut",
    description: "Giovedì notte",
    thumbnail: "https://radioblackout.org/wp-content/uploads/2018/04/bobina.png",
    count: 2,
  });
  expect(page.items.map((item) => item.collection)).toEqual([
    { title: "BOBINA", url: "https://radioblackout.org/shows/bobina/", index: 0 },
    { title: "BOBINA", url: "https://radioblackout.org/shows/bobina/", index: 1 },
  ]);
  // What the show is and what it holds come from the same requests.
  expect(new Set(asked).size).toBe(asked.length);
});

test("a search leads with the show of that name, then its newest episodes", async () => {
  serve(blackoutShow, () => new Response("Unavailable", { status: 503 }));
  const page = await browseArchives({ query: "bobina" });
  expect(page.items.map((item) => [item.kind, item.title])).toEqual([
    ["collection", "BOBINA"],
    ["media", "A BOCCA PIENA"],
    ["media", "BOBINA – ROL"],
  ]);
});

test("a station's page of shows lists them, to open each", async () => {
  serve(blackoutShow);
  const page = await browseArchives({ url: "https://radioblackout.org/trasmissioni" });
  expect(page.title).toBe("Radio BlackOut");
  expect(page.items).toMatchObject([
    { kind: "collection", url: "https://radioblackout.org/shows/bobina/" },
  ]);
  expect(page.items[0]!.collection).toBeUndefined();
});

test("an episode that hasn't aired yet isn't offered", async () => {
  const future = {
    ...bailefunk.episodesByShow.gomar[0]!,
    slug: "gomar-next",
    startAt: "2999-01-01T00:00:00.000Z",
  };
  serve((url, body) => {
    const query = (body as { query?: string } | undefined)?.query ?? "";
    if (query.includes("showBySlug"))
      return Response.json({
        data: {
          showBySlug: { slug: "gomar", title: "Gomar", artists: "Gomar" },
        },
      });
    if (query.includes("episodesByShow"))
      return Response.json({
        data: { episodesByShow: [future, ...bailefunk.episodesByShow.gomar] },
      });
  });
  const page = await browseArchives({ url: "https://lyl.live/show/gomar" });
  expect(page.items.map((item) => item.url)).toEqual(["https://lyl.live/episode/gomar"]);
});

test("Radio archives finds an episode by its DJ with or without accents, and names a station that didn't answer", async () => {
  const asked = serve(
    (url) => (url.hostname === "strapi.lyl.live" ? Response.json(lylSearch) : undefined),
    (url) =>
      url.hostname === "www.nts.live" ? new Response("Unavailable", { status: 503 }) : undefined,
    (url) =>
      url.hostname === "api.mixcloud.com" ? Response.json({ data: [], paging: {} }) : undefined,
    (url) =>
      url.hostname === "radio.syg.ma"
        ? new Response(
            '<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"episodes":[]}}}</script>',
          )
        : undefined,
    (url) => (url.pathname.endsWith("/series_index") ? Response.json({ series: [] }) : undefined),
    (url) => (url.hostname === "cms.hkcr.live" ? Response.json({ shows: [] }) : undefined),
    () => Response.json([]),
  );
  const page = (await browseArchives({ query: "dj ale" })) as {
    warning?: string;
    items: { url: string }[];
  };
  expect(asked).toContain("https://strapi.lyl.live/api/lyl/search?q=dj+ale");
  expect(page.items[0]!.url).toBe("https://lyl.live/episode/dj-ale");
  expect(page.warning).toBe("NTS didn't answer.");
});

test("an episode plays from the station's own file, else the recording its post embeds", async () => {
  const mixcloudStream = "https://aod.mixcloud.com/secure/c/m4a/64/a/b/c.m4a";
  // Kit's Mixcloud source decodes stream URLs with this upstream obfuscation key; the fixture must stay in sync.
  const key = "IFYOUWANTTHEARTISTSTOGETPAIDDONOTDOWNLOADFROMMIXCLOUD";
  const xorEncode = (text: string) => {
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++)
      out[i] = text.charCodeAt(i) ^ key.charCodeAt(i % key.length);
    return Buffer.from(out).toString("base64");
  };
  serve(
    (url) =>
      url.hostname === "radioblackout.org" && url.pathname.endsWith("/podcast")
        ? Response.json(blackoutPodcast)
        : undefined,
    (url) => (url.hostname === "cms.hkcr.live" ? Response.json(hkcrShow) : undefined),
    (url) =>
      url.hostname === "app.mixcloud.com" && url.pathname === "/graphql"
        ? Response.json({
            data: {
              cloudcastLookup: {
                audioLength: 3600,
                name: "Gussief1",
                streamInfo: { url: xorEncode(mixcloudStream) },
              },
            },
          })
        : undefined,
  );
  const resolve = createWebMediaResolver();
  const blackout = await resolve("https://radioblackout.org/podcast/un-mese-in-vetrina/");
  expect(blackout.source).toBe(
    "https://radioblackout.org/wp-content/uploads/2026/11/12112026_arsider_speciale_svarioni.mp3",
  );
  expect(blackout.audioOnly).toBe(true);
  expect(blackout.metadata).toMatchObject({
    title: "UN MESE IN VETRINA",
    creator: {
      title: "ARSIDER",
      url: "https://radioblackout.org/shows/arsider/",
    },
  });
  // HKCR's broadcast has no file, only a Mixcloud player; Kit resolves it directly to audio.
  const hkcr = await resolve("https://hkcr.live/shows/gussief1-11-25-2026");
  expect(hkcr.source).toBe(mixcloudStream);
  expect(hkcr.audioOnly).toBe(true);
});

test("an HKCR episode with only a YouTube recording plays through YouTube with HKCR metadata", async () => {
  const youtubeVideo = "https://cdn.googlevideo.com/hkcr-yt-muxed.mp4";
  serve(
    (url) =>
      url.href === "https://cms.hkcr.live/shows/yt-only-set"
        ? Response.json({
            airdate: "2026-01-10T10:00:00.000Z",
            resident: { name: "Lethal Fantasies", slug: "lethal-fantasies" },
            slug: "yt-only-set",
            title: "HKCR YouTube Set",
            youtube: "https://www.youtube.com/watch?v=abcdefghijk",
          })
        : undefined,
    (url) =>
      url.hostname === "www.youtube.com" || url.hostname === "youtubei.googleapis.com"
        ? Response.json({
            playabilityStatus: { status: "OK" },
            streamingData: {
              adaptiveFormats: [],
              expiresInSeconds: "3600",
              formats: [
                {
                  audioQuality: "AUDIO_QUALITY_MEDIUM",
                  bitrate: 1_500_000,
                  fps: 30,
                  height: 720,
                  itag: 22,
                  mimeType: 'video/mp4; codecs="avc1.64001F, mp4a.40.2"',
                  qualityLabel: "720p",
                  url: youtubeVideo,
                  width: 1280,
                },
              ],
            },
            videoDetails: {
              lengthSeconds: "3600",
              title: "Original YouTube Upload",
              videoId: "abcdefghijk",
            },
          })
        : undefined,
    (url) => (url.href === youtubeVideo ? new Response("x", { status: 206 }) : undefined),
  );
  const resolve = createWebMediaResolver();
  const resolved = await resolve("https://hkcr.live/shows/yt-only-set");
  expect(resolved.source).toBe(youtubeVideo);
  expect(resolved.metadata).toMatchObject({
    creator: {
      title: "Lethal Fantasies",
      url: "https://hkcr.live/residents/lethal-fantasies",
    },
    duration: 3600,
    title: "HKCR YouTube Set",
  });
});

test("a Mixcloud user's page lists their playlists, then their uploads placed in the whole list", async () => {
  serve((url) => {
    if (url.pathname === "/lylradio/") return Response.json(mixcloudUser);
    if (url.pathname === "/lylradio/playlists/") return Response.json(mixcloudPlaylists);
    if (url.pathname === "/lylradio/cloudcasts/") return Response.json(mixcloudCloudcasts);
  });
  const page = await browseMixcloud({
    url: "https://www.mixcloud.com/lylradio/uploads/",
  });
  expect(page.item).toMatchObject({
    kind: "channel",
    url: "https://www.mixcloud.com/lylradio/",
  });
  expect(page.items.map((item) => item.kind)).toEqual([
    "collection",
    "collection",
    "media",
    "media",
    "media",
  ]);
  expect(page.items[2]).toMatchObject({
    provider: "mixcloud",
    description: "Dark ambient, Experimental, Psytrance, Techno",
    collection: {
      title: "LYL Radio",
      url: "https://www.mixcloud.com/lylradio/",
      index: 0,
    },
    creator: { url: "https://www.mixcloud.com/lylradio/" },
  });
  expect(page.nextCursor).toBe("24");
  expect(page.count).toBe(15585);
});

test("Mixcloud search and the playlists index respect the same Retry-After", async () => {
  const asked = serve(() =>
    Response.json(
      {
        error: {
          type: "RateLimitException",
          message: "Slow down",
          retry_after: 30,
        },
      },
      { status: 403, headers: { "Retry-After": "30" } },
    ),
  );
  await expect(browseMixcloud({ query: "lyl" })).rejects.toThrow(/Try again in 30 s/);
  await expect(browseMixcloud({ query: "nts" })).rejects.toThrow(/Try again in/);
  await expect(
    browseMixcloud({ url: "https://www.mixcloud.com/lylradio/playlists/" }),
  ).rejects.toThrow(/Try again in/);
  expect(asked).toHaveLength(1);
});

test("a pasted episode continues through its show, however the link was spelled", async () => {
  const older = {
    ...blackoutPodcast[0]!,
    slug: "older-episode",
    title: "Older",
  };
  serve((url) => {
    if (url.pathname.endsWith("/podcastfilter"))
      return Response.json([{ id: 8162, name: "arsider" }]);
    if (url.pathname.endsWith("/shows")) return Response.json([{ title: "ARSIDER" }]);
    if (url.searchParams.has("podcastfilter")) return Response.json([blackoutPodcast[0], older]);
    if (url.pathname.endsWith("/podcast")) return Response.json(blackoutPodcast);
  });
  const next = await createContinuationResolver()(
    {
      id: "entry",
      title: "UN MESE IN VETRINA",
      source: "web:https://radioblackout.org/podcast/un-mese-in-vetrina",
    },
    AbortSignal.timeout(5_000),
  );
  expect(next?.title).toBe("ARSIDER");
  expect(next?.entries.map((entry) => [entry.source, entry.collection?.index])).toEqual([
    ["web:https://radioblackout.org/podcast/older-episode/", 1],
  ]);
});

// Each show is its own: Core's radio session keeps a show's pages for 30 s.
test("a WordPress show of exactly 100 episodes ends on its full page", async () => {
  const asked = serve((url) => {
    if (url.pathname.endsWith("/podcastfilter"))
      return Response.json([{ id: 8163, name: "full-page" }]);
    if (url.pathname.endsWith("/shows")) return Response.json([{ title: "ARSIDER" }]);
    if (url.searchParams.get("page") === "1")
      return Response.json(
        Array.from({ length: 100 }, (_, n) => ({
          ...blackoutPodcast[0]!,
          slug: `episode-${n}`,
        })),
        { headers: { "X-WP-TotalPages": "1" } },
      );
    // WordPress rejects a page past its last.
    return Response.json({ code: "rest_post_invalid_page_number" }, { status: 400 });
  });
  const page = await loadArchiveList("https://radioblackout.org/shows/full-page/");
  expect(page.items).toHaveLength(100);
  expect(asked.some((url) => url.includes("page=2"))).toBe(false);
});

test("a WordPress show longer than 500 episodes counts them all, though it keeps its first 500", async () => {
  serve((url) => {
    if (url.pathname.endsWith("/podcastfilter"))
      return Response.json([{ id: 8164, name: "long-show" }]);
    if (url.pathname.endsWith("/shows")) return Response.json([{ title: "ARSIDER" }]);
    const page = Number(url.searchParams.get("page"));
    return Response.json(
      Array.from({ length: 100 }, (_, n) => ({
        ...blackoutPodcast[0]!,
        slug: `episode-${page}-${n}`,
      })),
      { headers: { "X-WP-Total": "612", "X-WP-TotalPages": "7" } },
    );
  });
  const page = await loadArchiveList("https://radioblackout.org/shows/long-show/");
  expect(page.count).toBe(612);
  expect(page.items).toHaveLength(500);
});

test("NTS counts a show's episodes, and a picture off the station's own hosts isn't shown", async () => {
  const episode = (alias: string, picture: string) => ({
    show_alias: "minimal-effort",
    episode_alias: alias,
    name: alias,
    broadcast: "2026-11-01T00:00:00Z",
    media: { picture_medium: picture },
  });
  serve((url) => {
    if (url.pathname === "/api/v2/shows/minimal-effort")
      return Response.json({ name: "Minimal Effort" });
    if (url.pathname === "/api/v2/shows/minimal-effort/episodes")
      return Response.json({
        metadata: { resultset: { count: 145 } },
        results: [
          episode("on-the-lan", "https://192.168.1.10/x.jpeg"),
          episode("on-nts", "https://media2.ntslive.co.uk/resize/400x400/x.jpeg"),
        ],
      });
  });
  const page = await browseArchives({
    url: "https://www.nts.live/shows/minimal-effort",
  });
  expect(page.count).toBe(145);
  expect(page.nextCursor).toBe("12");
  expect(page.items.map((item) => item.thumbnail)).toEqual([
    undefined,
    "https://media2.ntslive.co.uk/resize/400x400/x.jpeg",
  ]);
});

test("an item on a later page of a remote list is found on that page", () => {
  const at = (url: string, index: number) => ({ title: "List", url, index });
  expect(
    providerCollectionCursor("archives", at("https://www.nts.live/shows/minimal-effort", 12)),
  ).toBe("12");
  expect(
    providerCollectionCursor("archives", at("https://www.nts.live/shows/minimal-effort", 11)),
  ).toBeUndefined();
  // A station without upstream paging is one page.
  expect(
    providerCollectionCursor("archives", at("https://radioblackout.org/shows/arsider/", 130)),
  ).toBeUndefined();
  expect(providerCollectionCursor("mixcloud", at("https://www.mixcloud.com/lylradio/", 30))).toBe(
    "24",
  );
  expect(
    providerCollectionCursor("soundcloud", at("https://soundcloud.com/user/sets/set", 48)),
  ).toBe("48");
});

test("station labels keep readable text and ignore scripts and inherited entity names", () => {
  expect(label("R&B &notes &para")).toBe("R&B &notes &para");
  expect(label("Use <script> tags")).toBe("Use tags");
  expect(label("<style>hidden</style>Station")).toBe("Station");
  expect(label("<b>A &amp; B</b> &#x2014; &#233;<script>skip()</script> &constructor;")).toBe(
    "A & B — é &constructor;",
  );
});
