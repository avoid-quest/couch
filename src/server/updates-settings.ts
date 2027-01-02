import { isDeviceId, type DeviceIdentity } from "../shared/devices";
import type { HelperUpdates } from "../shared/helper-updates";
import type { ReleaseHistory } from "../shared/releases";
import {
  isUpdateChannel,
  isUpdateVersion,
  UPDATE_INTERRUPTS_PLAYBACK,
  type UpdateAction,
  type UpdateState,
  type UpdateTarget,
} from "../shared/updates";
import {
  ControllerError,
  json,
  requireAdministrator,
  settingField,
} from "./devices";

type Services = {
  helpers?: { read(): Promise<HelperUpdates>; check(): Promise<HelperUpdates> };
  releases?: (
    channel: "latest" | "preview",
    page: number
  ) => Promise<ReleaseHistory>;
  playing?: (device: string) => boolean;
};

async function releaseHistory(
  query: URLSearchParams,
  identity: () => DeviceIdentity | null,
  releases: Services["releases"]
) {
  const requirePaired = () => {
    if (!identity()) throw new ControllerError("Pair this device first.", 401);
  };
  requirePaired();
  const channel = query.get("channel") ?? "latest";
  const page = Number(query.get("page") ?? "1");
  if (
    !isUpdateChannel(channel) ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 50
  )
    throw new ControllerError("Choose a release channel and page.", 400);
  if (!releases)
    throw new ControllerError("Release notes aren't available yet.", 503);
  const history = await releases(channel, page);
  requirePaired();
  return history;
}

async function askedAction(
  request: Request,
  { pathname, searchParams }: URL
): Promise<UpdateAction | undefined> {
  switch (`${request.method} ${pathname}`) {
    case "GET /api/updates":
      return { op: "read" };
    case "POST /api/updates/check":
      return { op: "check" };
    case "POST /api/updates/channel": {
      const channel = await settingField(request, "channel");
      if (!isUpdateChannel(channel))
        throw new ControllerError("Choose Stable or Preview.", 400);
      return { op: "channel", channel };
    }
    case "POST /api/updates/install": {
      const version = await settingField(request, "version");
      if (!isUpdateVersion(version))
        throw new ControllerError("Choose the available update.", 400);
      const interrupt = searchParams.get("interrupt");
      if (interrupt !== null && interrupt !== "0" && interrupt !== "1")
        throw new ControllerError("Choose whether to stop playback.", 400);
      return {
        op: "install",
        version,
        ...(interrupt === "1" && { interrupt: true }),
      };
    }
    default:
      return undefined;
  }
}

function failed(error: unknown) {
  const message =
    error instanceof Error ? error.message : "Couldn't update Couch.";
  if (message === UPDATE_INTERRUPTS_PLAYBACK)
    return json({ error: message, interruptionRequired: true }, 409);
  return json(
    { error: message },
    error instanceof ControllerError ? error.status : 503
  );
}

export async function updateSettings(
  request: Request,
  identity: () => DeviceIdentity | null,
  invoke?: (action: UpdateAction, device: string) => Promise<UpdateState>,
  targets: () => UpdateTarget[] = () => [],
  { helpers, releases, playing }: Services = {}
) {
  const authorize = () => requireAdministrator(identity);
  try {
    const url = new URL(request.url);
    const asked = `${request.method} ${url.pathname}`;
    if (asked === "GET /api/updates/releases")
      return json(await releaseHistory(url.searchParams, identity, releases));
    authorize();
    if (
      asked === "GET /api/updates/helpers" ||
      asked === "POST /api/updates/helpers/check"
    ) {
      if (!helpers)
        throw new ControllerError(
          "Media tool updates aren't available on this Couch yet.",
          503
        );
      return json(
        await (request.method === "GET" ? helpers.read() : helpers.check())
      );
    }
    if (asked === "GET /api/updates/targets") return json(targets());
    const device = url.searchParams.get("device") ?? "host";
    if (device !== "host" && !isDeviceId(device))
      throw new ControllerError("Choose a connected Couch app.", 400);
    const action = await askedAction(request, url);
    if (!action) return json({ error: "Not found." }, 404);
    authorize();
    if (!invoke)
      return json(
        { error: "Updates are available in the installed Couch app." },
        503
      );
    if (action.op === "install" && !action.interrupt && playing?.(device))
      throw new ControllerError(UPDATE_INTERRUPTS_PLAYBACK, 409);
    return json(await invoke(action, device));
  } catch (error) {
    return failed(error);
  }
}
