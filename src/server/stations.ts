import { body, queryText, type Asked } from "./catalog-request";
import { methodNotAllowed } from "./messages";
import type { createRadio } from "./radio";

export type Stations = Pick<
  ReturnType<typeof createRadio>,
  | "search"
  | "favorites"
  | "favoritePlaces"
  | "saveFavorite"
  | "removeFavorite"
  | "playlistStations"
  | "getStation"
>;

export async function answerStations(
  { request, pathname, searchParams, authorize }: Asked,
  radio: Stations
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
