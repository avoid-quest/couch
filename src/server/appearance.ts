import { SecureRandom } from "effect/crypto";

import { isInterfaceSize, type TvAppearance } from "../shared/appearance";
import type { DeviceIdentity } from "../shared/devices";
import { ControllerError, json, settingField, failure } from "./devices";
import { ADMIN_ONLY, STORAGE_ERROR, wrongMethod } from "./messages";
import type { Store } from "./store";

export function createAppearance(
  store: Store,
  publish: (appearance: TvAppearance) => void
) {
  let preview: {
    size: TvAppearance["size"];
    id: string;
    expiresAt: number;
  } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const state = (): TvAppearance => ({
    size: preview?.size ?? store.tvInterfaceSize(),
    confirmedSize: store.tvInterfaceSize(),
    preview: preview ? { id: preview.id, expiresAt: preview.expiresAt } : null,
  });
  const cancel = () => {
    clearTimeout(timer);
    preview = null;
    publish(state());
  };

  function endPreview(id: unknown, isConfirmed: boolean) {
    if (
      typeof id !== "string" ||
      preview?.id !== id ||
      preview.expiresAt <= Date.now()
    )
      throw new ControllerError(
        "This preview has ended. Choose a size to try again.",
        409
      );
    if (isConfirmed) store.saveTvInterfaceSize(preview.size);
    cancel();
  }

  function choose(size: unknown, isReset: boolean) {
    if (!isInterfaceSize(size) || (isReset && size !== 1))
      throw new ControllerError("Choose a supported interface size.");
    if (isReset) {
      store.saveTvInterfaceSize(1);
      cancel();
      return;
    }
    clearTimeout(timer);
    preview = {
      size,
      id: SecureRandom.uuidV4Unsafe(),
      expiresAt: Date.now() + 20_000,
    };
    timer = setTimeout(cancel, 20_000);
    publish(state());
  }

  return {
    async handle(request: Request, identity: () => DeviceIdentity | null) {
      const authorize = () => {
        const caller = identity();
        if (!caller) throw new ControllerError("Pair this device first.", 401);
        if (request.method !== "GET" && caller.authority === "controller")
          throw new ControllerError(ADMIN_ONLY, 403);
      };
      try {
        authorize();
        if (preview && preview.expiresAt <= Date.now()) cancel();
        const path = new URL(request.url).pathname;
        const { step } =
          /^\/api\/appearance(?:\/(?<step>confirm|cancel|reset))?$/u.exec(path)
            ?.groups ?? {};
        if (path !== "/api/appearance" && !step)
          return json({ error: "Not found." }, 404);
        if (!step && request.method === "GET") return json(state());
        if (request.method !== "POST")
          return wrongMethod(step ? "POST" : "GET, POST");
        const isEnd = step === "confirm" || step === "cancel";
        const value = await settingField(request, isEnd ? "previewId" : "size");
        authorize();
        if (isEnd) endPreview(value, step === "confirm");
        else choose(value, step === "reset");
        return json(state());
      } catch (error) {
        return failure(error, STORAGE_ERROR("TV text size"));
      }
    },
    close() {
      clearTimeout(timer);
    },
  };
}
