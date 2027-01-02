import { constVoid } from "effect/Function";

import type { PlaybackActor } from "../shared/protocol";
import { RequestError, type ViewingServices } from "./catalog-request";
import { ControllerError } from "./devices";
import { answerPlayed } from "./played";
import { ViewingError } from "./progress";
import { RadioError } from "./radio";
import { answerStations, type Stations } from "./stations";
import { answerProfiles } from "./watching-profiles";

export type { Viewing } from "./catalog-request";
type Services = { radio: Stations; viewing?: ViewingServices };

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
