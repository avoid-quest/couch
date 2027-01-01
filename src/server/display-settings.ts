import type { DeviceIdentity } from "../shared/devices";
import type { DisplayAction, DisplayState } from "../shared/display";
import {
  ControllerError,
  json,
  requireAdministrator,
  settingField,
  errorAnswer,
} from "./devices";

export async function displaySettings(
  request: Request,
  identity: () => DeviceIdentity | null,
  invoke?: (action: DisplayAction) => Promise<DisplayState>
) {
  const authorize = () => requireAdministrator(identity);
  try {
    authorize();
    const path = new URL(request.url).pathname;
    let action: DisplayAction;
    if (path === "/api/display" && request.method === "GET")
      action = { op: "read" };
    else if (
      [
        "/api/display/preview",
        "/api/display/confirm",
        "/api/display/cancel",
      ].includes(path) &&
      request.method === "POST"
    ) {
      const preview = path.endsWith("/preview");
      const value = await settingField(request, preview ? "output" : "token");
      if (typeof value !== "string" || !value.length || value.length > 4200)
        throw new ControllerError("That screen is gone. Choose another.", 400);
      action = preview
        ? { op: "preview", output: value }
        : {
            op: path.endsWith("/confirm") ? "confirm" : "cancel",
            token: value,
          };
    } else return json({ error: "Not found." }, 404);
    authorize();
    if (!invoke) return json({ error: "Only on Couch for Linux TVs." }, 503);
    return json(await invoke(action));
  } catch (error) {
    return errorAnswer(error, "Couldn't change the screen. Try again.", 503);
  }
}
