import { SourceRequestConfig } from "@avoid.quest/sources";
import { AnimeSaturn } from "@avoid.quest/sources/animesaturn";
import { AnimeUnity } from "@avoid.quest/sources/animeunity";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { Movies123 } from "@avoid.quest/sources/movies123";
import { Radio } from "@avoid.quest/sources/radio";
import { RadioBrowser } from "@avoid.quest/sources/radio-browser";
import { RaiPlay } from "@avoid.quest/sources/raiplay";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { Spotify } from "@avoid.quest/sources/spotify";
import { StreamingCommunity } from "@avoid.quest/sources/streamingcommunity";
import { Twitch } from "@avoid.quest/sources/twitch";
import { NodePinnedHttpLayer } from "@avoid.quest/sources/node-http";
import { Context, Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { isAnimeUnityHost } from "../shared/animeunity";
import { catalogueTransport } from "./providers/http";
import { catalogueFetch } from "./providers/source";
import { publicFetch } from "./public-network";

const catalogue = Object.assign(catalogueFetch, { preconnect: (): void => undefined });

// Sources reach the internet through Kit's pinned client: undici connecting only to public addresses, and
// following no redirect (catalogueFetch's rule). Effect's fetch client serves a call that brings its own
// fetch (a player's host rules; Context.d.ts:1079 "does not resolve default values") and, through
// catalogueFetch, AnimeUnity's pages, whose domain move keeps the path, and every call while a test has put
// its own site in catalogueTransport.
const network = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const fetched = yield* Effect.provide(
      Effect.service(HttpClient.HttpClient),
      FetchHttpClient.layer,
    );
    // Built on first use, for the life of the runtime: Bun, which runs the unit tests, ships its own undici
    // without the interceptors Kit composes.
    const scope = yield* Effect.scope;
    const pinned = yield* Effect.cached(
      Effect.map(Layer.buildWithScope(NodePinnedHttpLayer, scope), (context) =>
        Context.get(context, HttpClient.HttpClient),
      ),
    );
    return HttpClient.transform(fetched, (response, request) =>
      Effect.contextWith((context) =>
        Context.getOrUndefined(context, FetchHttpClient.Fetch)
          ? response
          : catalogueTransport.fetch !== publicFetch ||
              isAnimeUnityHost(URL.parse(request.url)?.hostname ?? "")
            ? Effect.provideService(response, FetchHttpClient.Fetch, catalogue)
            : Effect.flatMap(pinned, (client) =>
                Effect.provideService(client.execute(request), FetchHttpClient.RequestInit, {
                  redirect: "error",
                }),
              ),
      ),
    );
  }),
);

// Couch owns page and live-state expiry, so a source reuses only protocol state (client IDs, tokens, mirrors) unless a
// call asks for a cache. 12 s fits a read of two requests (a token, then a search) in the client's 30 s browse.
const requests = Layer.succeed(SourceRequestConfig, { cacheTtlMs: 0, timeoutMs: 12_000 });

/** Core's one Effect runtime: the kit sources it plays and browses, for the life of the process. */
export const runtime = ManagedRuntime.make(
  Layer.mergeAll(
    AnimeSaturn.layer,
    AnimeUnity.layer,
    Bandcamp.layer,
    Mixcloud.layer,
    Movies123.layer,
    Radio.layer,
    RadioBrowser.layer,
    RaiPlay.layer,
    SoundCloud.layer,
    Spotify.layer,
    StreamingCommunity.layer,
    Twitch.layer,
  ).pipe(Layer.provideMerge(requests), Layer.provideMerge(network)),
);
