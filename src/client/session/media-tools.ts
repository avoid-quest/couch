import type { QueryClient } from "@tanstack/react-query";

import type { HelperUpdates } from "../../shared/helper-updates";
import { apiJson, apiSend, type unpaired } from "../api/client";
import { batchLifetime } from "./update-batch";
import { pause } from "./update-pace";

export async function checkMediaTools(
  {
    couch,
    client,
    canMaintain,
  }: { couch: typeof unpaired; client: QueryClient; canMaintain: boolean },
  {
    resume,
    startedAt,
    previousCheck,
    signal,
  }: {
    resume: boolean;
    startedAt: number;
    previousCheck?: number | null;
    signal: AbortSignal;
  }
) {
  if (!canMaintain)
    throw new Error("Only an admin can update this Couch's media tools.");
  let next = resume
    ? await apiJson<HelperUpdates>(couch, "/api/updates/helpers", {
        signal,
      })
    : await apiSend<HelperUpdates>(couch, "/api/updates/helpers/check");
  while (true) {
    signal.throwIfAborted();
    client.setQueryData(["updates", "helpers"], next);
    if (next.status === "done") {
      if (
        resume &&
        (previousCheck === undefined ||
          next.checkedAt === null ||
          next.checkedAt === previousCheck)
      )
        throw new Error("Couldn't check the media tools. Try again.");
      const errors = next.items
        .filter((item) => item.status === "error")
        .map((item) => `${item.name}: ${item.error ?? "Update failed"}`);
      if (errors.length) throw new Error(errors.join("; "));
      return;
    }
    if (next.status !== "checking")
      throw new Error(
        "Media tool maintenance was interrupted. Check again before restarting Couch."
      );
    if (Date.now() - startedAt > batchLifetime)
      throw new Error(
        "Media tools are still updating. Check again before restarting Couch."
      );
    // oxlint-disable-next-line no-await-in-loop -- It asks again, a moment later, until this update is done.
    await pause(signal);
    // oxlint-disable-next-line no-await-in-loop -- It asks again, a moment later, until this update is done.
    next = await apiJson<HelperUpdates>(couch, "/api/updates/helpers", {
      signal,
    });
  }
}
