import { ButtonLink, Spinner } from "@avoid.quest/ui";
import { Link } from "@tanstack/react-router";
import { CircleExclamationPoint, CircleArrowUp } from "lucide-react";
import { useSyncExternalStore } from "react";

import { deviceId } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import type { UpdateBatch } from "@/session/update-batch";
import { useUpdateCenter } from "@/session/update-center";

import { updateInterrupts, updateReady } from "./update-presentation";

const isFullscreen = () => !!document.fullscreenElement;
const onFullscreen = (changed: () => void) => {
  document.addEventListener("fullscreenchange", changed);
  return () => document.removeEventListener("fullscreenchange", changed);
};

type Cue = "busy" | "ready" | "failed" | "downloading";

const hasFailed = (batch: UpdateBatch | null) =>
  batch?.helpers === "failed" ||
  !!batch?.items.some((item) => item.status === "failed");

function busyText(batch: UpdateBatch | null) {
  if (!batch?.items.length || ["waiting", "checking"].includes(batch.helpers))
    return "Updating media tools";
  const { items } = batch;
  const updated = items.filter((item) => item.status === "updated").length;
  return `Updating ${Math.min(updated + 1, items.length)} of ${items.length}`;
}

export function UpdateCue() {
  const { targets, batch, busy, canMaintain, checkFailed } = useUpdateCenter();
  const { state, tvPresentation } = useSessionGate();
  const fullscreen = useSyncExternalStore(onFullscreen, isFullscreen);
  const ready = targets.filter((target) => updateReady(target.state)).length;
  const isDownloading = targets.some(
    (target) => target.state?.status === "downloading"
  );
  const cue: Cue | undefined = busy
    ? "busy"
    : ready
      ? "ready"
      : checkFailed || hasFailed(batch)
        ? "failed"
        : isDownloading
          ? "downloading"
          : undefined;
  if (
    !cue ||
    (!canMaintain && !targets.length) ||
    fullscreen ||
    (tvPresentation && updateInterrupts(state, ["app"], deviceId()))
  )
    return null;
  const label = {
    busy: busyText(batch),
    ready: ready === 1 ? "Update ready" : `${ready} updates ready`,
    failed: "Update failed",
    downloading: "Downloading update",
  }[cue];
  const Icon = {
    busy: undefined,
    ready: CircleArrowUp,
    failed: CircleExclamationPoint,
    downloading: undefined,
  }[cue];
  return (
    <ButtonLink
      variant="ghost"
      // oxlint-disable-next-line shadcn/no-restyle -- On a TV it says its words, too, with a little less room at both ends than other buttons.
      className="touch:size-11 tv:w-auto tv:px-3.5"
      aria-label={label}
      title={label}
      data-update-cue
      render={<Link to="/settings/couch/updates" />}
    >
      {Icon ? (
        <Icon aria-hidden="true" />
      ) : (
        <Spinner
          role="presentation"
          aria-hidden="true"
          aria-label={undefined}
        />
      )}
      <span className="touch:sr-only tv:not-sr-only">{label}</span>
    </ButtonLink>
  );
}
