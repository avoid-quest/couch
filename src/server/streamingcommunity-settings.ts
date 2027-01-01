import type { DeviceIdentity } from "../shared/devices";
import { validStreamingCommunityOrigin } from "../shared/streamingcommunity";
import {
  ControllerError,
  json,
  requireAdministrator,
  settingField,
  failure,
} from "./devices";
import { STORAGE_ERROR } from "./messages";
import type { Store } from "./store";

export function createStreamingCommunitySettings(store: Store) {
  return {
    async handle(request: Request, identity: () => DeviceIdentity | null) {
      const authorize = () => requireAdministrator(identity);
      try {
        authorize();
        if (request.method === "POST") {
          const origin = await settingField(request, "origin");
          authorize();
          if (!validStreamingCommunityOrigin(origin))
            throw new ControllerError(
              "Enter only the site's address, starting with https://."
            );
          store.saveStreamingCommunityOrigin(origin);
        } else if (request.method !== "GET")
          return new Response(null, {
            status: 405,
            headers: { Allow: "GET, POST" },
          });
        return json({ origin: store.streamingCommunityOrigin() });
      } catch (error) {
        return failure(error, STORAGE_ERROR("the site address"));
      }
    },
  };
}
