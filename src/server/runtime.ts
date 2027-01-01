import { Session, SourceRequestConfig } from "@avoid.quest/sources";
import { NodePinnedHttpLayer } from "@avoid.quest/sources/node-http";
import { Context, Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

import { isAnimeUnityHost } from "../shared/animeunity";
import { catalogueTransport } from "./providers/http";
import { catalogueFetch } from "./providers/source";
import { publicFetch } from "./public-network";

const catalogue = Object.assign(catalogueFetch, {
  preconnect: (): void => undefined,
});

const network = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const fetched = yield* Effect.provide(
      Effect.service(HttpClient.HttpClient),
      FetchHttpClient.layer
    );
    const scope = yield* Effect.scope;
    const pinned = yield* Effect.cached(
      Effect.map(Layer.buildWithScope(NodePinnedHttpLayer, scope), (context) =>
        Context.get(context, HttpClient.HttpClient)
      )
    );
    return HttpClient.transform(fetched, (response, request) =>
      Effect.contextWith((context) =>
        Context.getOrUndefined(context, FetchHttpClient.Fetch)
          ? response
          : catalogueTransport.fetch !== publicFetch ||
              isAnimeUnityHost(URL.parse(request.url)?.hostname ?? "")
            ? Effect.provideService(response, FetchHttpClient.Fetch, catalogue)
            : Effect.flatMap(pinned, (client) =>
                Effect.provideService(
                  client.execute(request),
                  FetchHttpClient.RequestInit,
                  {
                    redirect: "error",
                  }
                )
              )
      )
    );
  })
);

const requests = Layer.succeed(SourceRequestConfig, {
  cacheTtlMs: 0,
  timeoutMs: 12_000,
});

export const runtime = ManagedRuntime.make(
  Layer.mergeAll(Session.layer, requests, network)
);
