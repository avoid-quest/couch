import { Predicate } from "effect";

import type { DeviceIdentity } from "../shared/devices";
import type { RadioPlaylistSummary } from "../shared/radio";
import { ControllerError, requireAdministrator } from "./devices";
import { wrongMethod } from "./messages";
import { RadioError, type createRadio } from "./radio";

type Radio = Pick<
  ReturnType<typeof createRadio>,
  | "playlists"
  | "addPlaylist"
  | "refreshPlaylist"
  | "removePlaylist"
  | "avoid"
  | "avoidProgrammes"
  | "programmes"
>;

async function answerShows(
  request: Request,
  path: string,
  radio: Radio
): Promise<unknown> {
  if (path === "/api/radio/programmes")
    return { programmes: await radio.programmes(request.signal) };
  if (path === "/api/radio/avoid/programmes")
    return { programmes: await radio.avoidProgrammes(request.signal) };
  return radio.avoid(
    new URL(request.url).searchParams.get("refresh") === "true"
  );
}

const listed = (radio: Radio): RadioPlaylistSummary[] =>
  radio.playlists().map(({ id, name, stationCount, updatedAt, error }) => ({
    id,
    name,
    stationCount,
    updatedAt,
    error: error
      ? "This list didn't load. Check it in Settings → Sources. Saved stations still work."
      : null,
  }));

async function askedPlaylist(request: Request, authorize: () => void) {
  if (
    request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  )
    throw new RadioError("Send a JSON object.", 415);
  const value: unknown = await request.json().catch(() => {
    throw new RadioError("Invalid JSON body.");
  });
  authorize();
  if (
    !Predicate.isObject(value) ||
    Object.keys(value).some(
      (key) => key !== "name" && key !== "url" && key !== "guideUrl"
    ) ||
    typeof value.name !== "string" ||
    typeof value.url !== "string"
  )
    throw new RadioError("Enter a name and the link of an M3U list.");
  return {
    name: value.name,
    url: value.url,
    ...("guideUrl" in value ? { guideUrl: value.guideUrl } : {}),
  };
}

async function answerPlaylists(
  request: Request,
  path: string,
  radio: Radio,
  authorize: () => void
): Promise<Response | undefined> {
  if (path === "/api/radio/sources")
    return request.method === "GET"
      ? Response.json({ sources: radio.playlists() })
      : wrongMethod("GET");
  if (path === "/api/radio/playlists") {
    if (request.method !== "POST") return wrongMethod("GET, POST");
    const asked = await askedPlaylist(request, authorize);
    const playlist = await radio.addPlaylist(asked, authorize);
    authorize();
    return Response.json({ playlist }, { status: 201 });
  }
  const { id, refresh } =
    /^\/api\/radio\/playlists\/(?<id>[\w-]{1,80})(?<refresh>\/refresh)?$/u.exec(
      path
    )?.groups ?? {};
  if (!id) return;
  if (refresh) {
    if (request.method !== "POST") return wrongMethod("POST");
    const playlist = await radio.refreshPlaylist(id, authorize);
    authorize();
    return Response.json({ playlist });
  }
  if (request.method !== "DELETE") return wrongMethod("DELETE");
  radio.removePlaylist(id);
  return new Response(null, { status: 204 });
}

const showPaths = [
  "/api/radio/avoid",
  "/api/radio/avoid/programmes",
  "/api/radio/programmes",
];

export function createRadioSettings(radio: Radio) {
  return {
    async handle(
      request: Request,
      identity: () => DeviceIdentity | null
    ): Promise<Response> {
      const path = new URL(request.url).pathname;
      const isShows = showPaths.includes(path);
      const isBrowsing =
        request.method === "GET" &&
        (isShows || path === "/api/radio/playlists");
      const requirePaired = () => {
        if (!identity())
          throw new ControllerError("Pair this device first.", 401);
      };
      const authorize = () => requireAdministrator(identity);
      try {
        requirePaired();
        if (isShows) {
          if (!isBrowsing) return wrongMethod("GET");
          const shows = await answerShows(request, path, radio);
          requirePaired();
          return Response.json(shows);
        }
        if (isBrowsing) return Response.json({ playlists: listed(radio) });
        authorize();
        return (
          (await answerPlaylists(request, path, radio, authorize)) ??
          Response.json({ error: "Not found." }, { status: 404 })
        );
      } catch (caught) {
        let error = caught;
        if (!isBrowsing) {
          try {
            authorize();
          } catch (rejected) {
            error = rejected;
          }
        }
        if (error instanceof ControllerError || error instanceof RadioError)
          return Response.json(
            { error: error.message },
            { status: error.status }
          );
        return Response.json(
          { error: "Couldn't save your radio lists. Try again." },
          { status: 500 }
        );
      }
    },
  };
}
