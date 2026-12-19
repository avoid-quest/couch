import { Session, SourceRequestConfig } from "@avoid.quest/sources";
import { NodePinnedHttpLayer } from "@avoid.quest/sources/node-http";
import { Context, Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { isAnimeUnityHost } from "../shared/animeunity";
import { catalogueTransport } from "./providers/http";
import { catalogueFetch } from "./providers/source";
import { publicFetch } from "./public-network";

const catalogue = Object.assign(catalogueFetch, { preconnect: (): void => undefined });

// Sources use Kit's pinned client: public addresses only, no redirects. Effect's fetch client keeps the calls that
// need their own rules: a player's host rules, AnimeUnity's same-path domain move (catalogueFetch) and a test's site.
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
  Session.layer.pipe(Layer.provideMerge(requests), Layer.provideMerge(network)),
);
