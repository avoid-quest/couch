import { constVoid } from "effect/Function";

import type { PlaybackActor } from "../shared/protocol";
import { body, queryText, RequestError, type Asked } from "./catalog-request";
import { ControllerError } from "./devices";
import { methodNotAllowed } from "./messages";
import { answerPlayed, type ViewingServices } from "./played";
import { ViewingError } from "./progress";
import { RadioError, type createRadio } from "./radio";
import { answerProfiles } from "./watching-profiles";

export type { Viewing } from "./played";
type Services = {
  radio: Pick<
    ReturnType<typeof createRadio>,
    | "search"
    | "favorites"
    | "favoritePlaces"
    | "saveFavorite"
    | "removeFavorite"
    | "playlistStations"
    | "getStation"
  >;
  viewing?: ViewingServices;
};

async function answerStations(
  { request, pathname, searchParams, authorize }: Asked,
  radio: Services["radio"]
): Promise<Response | undefined> {
  if (pathname === "/api/radio/stations") {
    if (request.method !== "GET") return methodNotAllowed("GET");
    return Response.json({
      stations: await radio.search({
        q: queryText(searchParams, "q", 100),
        countrycode: queryText(searchParams, "countrycode", 2),
      }),
    });
  }
  if (pathname === "/api/radio/favorites") {
    if (request.method === "GET")
      return Response.json({
        favorites: radio.favorites(),
        places: radio.favoritePlaces(),
      });
    if (request.method !== "POST") return methodNotAllowed("GET, POST");
    const input = await body(request);
    authorize();
    return Response.json(radio.saveFavorite(input.station));
  }
  const { playlistId, stationId, favoriteId } =
    /^\/api\/radio\/(?:playlists\/(?<playlistId>[\w-]{1,80})\/stations|stations\/(?<stationId>[\w-]{1,80})|favorites\/(?<favoriteId>[\w-]{1,80}))$/u.exec(
      pathname
    )?.groups ?? {};
  if (playlistId) {
    if (request.method !== "GET") return methodNotAllowed("GET");
    return Response.json({
      stations: radio.playlistStations({
        playlistId,
        q: queryText(searchParams, "q", 100),
      }),
    });
  }
  if (stationId) {
    if (request.method !== "GET") return methodNotAllowed("GET");
    const station = await radio.getStation(stationId);
    authorize();
    return Response.json({ station });
  }
  if (favoriteId) {
    if (request.method !== "DELETE") return methodNotAllowed("DELETE");
    radio.removeFavorite(favoriteId);
    return new Response(null, { status: 204 });
  }
}

export function createCatalog({ radio, viewing }: Services) {
  return {
    async handle(
      request: Request,
      _trusted: boolean,
      authorize = constVoid,
      playedBy?: PlaybackActor
    ): Promise<Response> {
      const { pathname, searchParams } = new URL(request.url);
      const asked = { request, pathname, searchParams, authorize, playedBy };
      try {
        const answer =
          (viewing &&
            ((await answerProfiles(asked, viewing)) ??
              (await answerPlayed(asked, viewing)))) ??
          (await answerStations(asked, radio));
        return (
          answer ?? Response.json({ error: "Not found." }, { status: 404 })
        );
      } catch (error) {
        if (
          error instanceof RequestError ||
          error instanceof RadioError ||
          error instanceof ViewingError ||
          error instanceof ControllerError
        )
          return Response.json(
            { error: error.message },
            { status: error.status }
          );
        return Response.json(
          { error: "Couch couldn't load this. Try again." },
          { status: 500 }
        );
      }
    },
  };
}
