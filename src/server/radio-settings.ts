import { Predicate } from "effect";

import type { DeviceIdentity } from "../shared/devices";
import type { RadioPlaylistSummary } from "../shared/radio";
import { ControllerError, requireAdministrator } from "./devices";
import { RadioError, type createRadio } from "./radio";

export function createRadioSettings(
  radio: Pick<
    ReturnType<typeof createRadio>,
    | "playlists"
    | "addPlaylist"
    | "refreshPlaylist"
    | "removePlaylist"
    | "avoid"
    | "avoidProgrammes"
    | "programmes"
  >
) {
  return {
    async handle(
      request: Request,
      identity: () => DeviceIdentity | null
    ): Promise<Response> {
      const path = new URL(request.url).pathname;
      const browsing =
        [
          "/api/radio/playlists",
          "/api/radio/avoid",
          "/api/radio/avoid/programmes",
          "/api/radio/programmes",
        ].includes(path) && request.method === "GET";
      const authorize = () => requireAdministrator(identity);
      const methods = (allow: string) =>
        new Response(null, { status: 405, headers: { Allow: allow } });
      try {
        if (!identity())
          throw new ControllerError("Pair this device first.", 401);
        if (
          path === "/api/radio/avoid" ||
          path === "/api/radio/avoid/programmes" ||
          path === "/api/radio/programmes"
        ) {
          if (request.method !== "GET") return methods("GET");
          const result = path.endsWith("/programmes")
            ? {
                programmes: await (path === "/api/radio/programmes"
                  ? radio.programmes(request.signal)
                  : radio.avoidProgrammes(request.signal)),
              }
            : await radio.avoid(
                new URL(request.url).searchParams.get("refresh") === "true"
              );
          if (!identity())
            throw new ControllerError("Pair this device first.", 401);
          return Response.json(result);
        }
        if (browsing) {
          const playlists: RadioPlaylistSummary[] = radio
            .playlists()
            .map(({ id, name, stationCount, updatedAt, error }) => ({
              id,
              name,
              stationCount,
              updatedAt,
              error: error
                ? "This list didn't load. Check it in Settings → Sources. Saved stations still work."
                : null,
            }));
          return Response.json({ playlists });
        }
        authorize();
        if (path === "/api/radio/sources") {
          if (request.method !== "GET") return methods("GET");
          return Response.json({ sources: radio.playlists() });
        }
        if (path === "/api/radio/playlists") {
          if (request.method !== "POST") return methods("GET, POST");
          if (
            request.headers
              .get("Content-Type")
              ?.split(";")[0]
              ?.trim()
              .toLowerCase() !== "application/json"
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
            !("name" in value) ||
            typeof value.name !== "string" ||
            !("url" in value) ||
            typeof value.url !== "string"
          )
            throw new RadioError("Enter a name and the link of an M3U list.");
          const playlist = await radio.addPlaylist(
            {
              name: value.name,
              url: value.url,
              ...("guideUrl" in value
                ? { guideUrl: value.guideUrl as string | null }
                : {}),
            },
            authorize
          );
          authorize();
          return Response.json({ playlist }, { status: 201 });
        }
        const match =
          /^\/api\/radio\/playlists\/([\w-]{1,80})(\/refresh)?$/.exec(path);
        if (!match)
          return Response.json({ error: "Not found." }, { status: 404 });
        if (match[2]) {
          if (request.method !== "POST") return methods("POST");
          const playlist = await radio.refreshPlaylist(match[1]!, authorize);
          authorize();
          return Response.json({ playlist });
        }
        if (request.method !== "DELETE") return methods("DELETE");
        radio.removePlaylist(match[1]!);
        return new Response(null, { status: 204 });
      } catch (caught) {
        let error = caught;
        if (!browsing) {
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
