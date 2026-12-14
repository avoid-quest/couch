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
import { Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { catalogueTransport } from "./providers/http";

// Every source leaves through Core's public network boundary (catalogueTransport, which tests replace).
const publicNetwork = Layer.succeed(
  FetchHttpClient.Fetch,
  Object.assign(
    (input: RequestInfo | URL, init?: RequestInit) =>
      catalogueTransport.fetch(input instanceof URL ? input.href : input, init),
    {
      preconnect: (): void => undefined,
    },
  ),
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
  ).pipe(
    Layer.provideMerge(requests),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(publicNetwork),
  ),
);
