import {
  Button,
  Checkbox,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Progress,
  Spinner,
} from "@avoid.quest/ui";
import { ChevronDown } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";

import { ApiError } from "@/api/client";
import { Problem } from "@/components/Problem";
import { SettingsRow } from "@/components/SettingsRow";
import { errorText } from "@/error-text";
import { cn } from "@/lib/utils";
import { deviceId } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import {
  useUpdateCenter,
  type UpdateCenterTarget,
} from "@/session/update-center";

import { UPDATE_INTERRUPTS_PLAYBACK } from "../../../shared/updates";
import { ReleaseNotes } from "./ReleaseNotes";
import {
  automaticUpdateStatus,
  mediaToolVersion,
  updateInstallHint,
  updateBusy,
  updateInterrupts,
  updateReady,
  updateStatuses,
} from "./update-presentation";

const batchStatuses = {
  waiting: "Waiting",
  installing: "Updating…",
  updated: "Updated",
  failed: "Update failed",
};

function MediaTools() {
  const { helpers, helperError, batch } = useUpdateCenter();
  const skipped = batch?.helpers === "skipped";
  const problem =
    batch?.helperError ??
    helperError ??
    helpers?.items
      .filter((item) => item.status === "error")
      .map((item) => `${item.name}: ${item.error ?? "Update failed"}`)
      .join("; ");
  const checking =
    helpers?.status === "checking" || batch?.helpers === "checking";
  return (
    <SettingsRow
      label="Media tools"
      description={helpers?.items
        .map((item) => {
          const version = mediaToolVersion(item);
          return `${item.name === "ffmpeg" ? "FFmpeg" : item.name}${version ? ` ${version}` : ""}${item.status === "system" ? " (managed by the system)" : ""}`;
        })
        .join(", ")}
    >
      <span
        className={cn(
          "flex min-w-0 items-center gap-2 text-sm break-words",
          problem && !skipped ? "text-foreground" : "text-muted-foreground"
        )}
      >
        {checking && <Spinner />}
        {problem ||
          (checking
            ? "Checking…"
            : helpers?.status === "done"
              ? "Up to date"
              : helpers?.items.length
                ? "Compatible"
                : "Not checked yet")}
      </span>
    </SettingsRow>
  );
}

export function UpdateReview({ targets }: { targets: UpdateCenterTarget[] }) {
  const center = useUpdateCenter();
  const { localHost, state } = useSessionGate();
  const includesTools = center.canMaintain;
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string[] | null>(null);
  const [acting, setActing] = useState(false);
  const pending = useRef(false);
  const actions = useRef<HTMLDivElement>(null);
  const id = useId();
  const ready = targets.filter((target) => updateReady(target.state));
  const only = ready.length === 1 ? ready[0] : undefined;
  const selected = ready
    .filter((target) => ready.length === 1 || choices[target.id] !== false)
    .map((target) => target.id);
  const disabled = center.busy || acting;

  const update = async (ids: string[], interrupt = false) => {
    if (pending.current) return;
    setError(null);
    if (!interrupt && updateInterrupts(state, ids, deviceId(), localHost)) {
      setConfirmation(ids);
      return;
    }
    setConfirmation(null);
    pending.current = true;
    setActing(true);
    await center
      .update(ids, interrupt)
      .catch((reason: unknown) => {
        if (
          (reason instanceof ApiError &&
            reason.body.interruptionRequired === true) ||
          errorText(reason) === UPDATE_INTERRUPTS_PLAYBACK
        )
          setConfirmation(ids);
        else setError(errorText(reason));
      })
      .finally(() => {
        pending.current = false;
        setActing(false);
      });
  };
  const check = async () => {
    setError(null);
    try {
      await center.check();
    } catch (reason) {
      setError(errorText(reason));
    }
  };
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The list leaves as much room as the buttons under it take.
  useLayoutEffect(() => {
    const element = actions.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      element.parentElement?.style.setProperty(
        "--update-actions",
        `${element.offsetHeight}px`
      )
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="space-y-6" data-update-review>
      <div className="@container **:scroll-mb-[calc(var(--update-actions)+.5rem)]">
        {targets.map((target) => {
          const about = target.state;
          const item = center.batch?.items.find(
            (other) =>
              other.id === target.id &&
              (other.status !== "updated" ||
                (about?.version === other.version && !about.available))
          );
          const available = updateReady(about);
          const selectable = available && ready.length > 1;
          const problem = item?.error ?? target.error ?? about?.error;
          return (
            <SettingsRow
              key={target.id}
              data-nav-row
              label={target.name}
              htmlFor={selectable ? `${id}-${target.id}` : undefined}
              description={
                <>
                  <span className="block">
                    {about
                      ? `${about.version}${about.available ? ` to ${about.available}` : ""}`
                      : "Waiting for update information…"}
                  </span>
                  {about && (
                    <>
                      <span className="block">
                        {updateInstallHint(about, target.local)}
                      </span>
                      <span className="block">
                        {automaticUpdateStatus(about)}
                      </span>
                    </>
                  )}
                </>
              }
              problem={<Problem error={problem} />}
            >
              {selectable && (
                <Checkbox
                  id={`${id}-${target.id}`}
                  aria-label={`Update ${target.name}`}
                  checked={choices[target.id] !== false}
                  disabled={disabled}
                  onCheckedChange={(checked) => {
                    setChoices((previous) => ({
                      ...previous,
                      [target.id]: checked,
                    }));
                    setConfirmation(null);
                  }}
                />
              )}
              <span
                className={cn(
                  "flex items-center gap-2 text-sm",
                  available ? "text-foreground" : "text-muted-foreground"
                )}
              >
                {(item?.status === "waiting" ||
                  item?.status === "installing" ||
                  updateBusy(about)) && <Spinner />}
                {item
                  ? batchStatuses[item.status]
                  : about
                    ? updateStatuses[about.status]
                    : ""}
              </span>
              {about?.status === "downloading" && about.progress !== null && (
                <Progress
                  value={about.progress}
                  aria-label={`Downloading update for ${target.name}`}
                  className="basis-full"
                />
              )}
            </SettingsRow>
          );
        })}
        {center.batch?.items
          .filter((item) => !targets.some((target) => target.id === item.id))
          .map((item) => (
            <div key={item.id} className="text-sm">
              <span>{item.name}</span>
              <span className="text-muted-foreground ml-3">
                {batchStatuses[item.status]}
              </span>
              <Problem className="mt-1" error={item.error} />
            </div>
          ))}
        {includesTools && <MediaTools />}
      </div>
      {ready.length > 0 && (
        <Collapsible
          open={notes}
          onOpenChange={setNotes}
          className="**:scroll-mb-[calc(var(--update-actions)+.5rem)]"
        >
          <CollapsibleTrigger
            render={<Button variant="ghost" className="-ml-3" />}
          >
            What’s new
            <ChevronDown
              aria-hidden="true"
              className={cn(notes && "rotate-180")}
            />
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-3">
            {notes && <ReleaseNotes targets={ready} />}
          </CollapsibleContent>
        </Collapsible>
      )}
      <div
        ref={actions}
        data-nav-footer
        className="bg-background sticky bottom-[var(--bottom-bar,0px)] z-10 -mt-3 space-y-3 py-3 in-[.electron]:bottom-0"
      >
        <Problem error={error} />
        {confirmation ? (
          <p role="alert" className="text-sm">
            Updating stops what plays and what is shared on these apps.
          </p>
        ) : (
          selected.length > 0 && (
            <p className="text-muted-foreground text-sm">
              {targets.some(
                (target) => target.local && selected.includes(target.id)
              )
                ? "Selected apps restart. This app restarts last."
                : "Selected apps restart."}
            </p>
          )
        )}
        <div className="flex flex-wrap items-center gap-2">
          {confirmation ? (
            <>
              <Button
                disabled={disabled}
                onClick={() => {
                  const remaining = confirmation.filter((wanted) =>
                    ready.some((target) => target.id === wanted)
                  );
                  if (remaining.length) void update(remaining, true);
                  else setConfirmation(null);
                }}
              >
                Stop and update
              </Button>
              <Button variant="ghost" onClick={() => setConfirmation(null)}>
                Cancel
              </Button>
            </>
          ) : (
            <>
              {(ready.length > 0 ||
                (center.busy && !!center.batch?.items.length)) && (
                <Button
                  className="min-h-control h-auto max-w-full py-1.5 text-left whitespace-normal"
                  disabled={disabled || center.checking || !selected.length}
                  onClick={() => void update(selected)}
                >
                  {disabled ? (
                    <>
                      <Spinner />
                      Updating…
                    </>
                  ) : only ? (
                    `Update ${only.name}`
                  ) : selected.length ? (
                    `Update ${selected.length} ${selected.length === 1 ? "device" : "devices"}`
                  ) : (
                    "Update devices"
                  )}
                </Button>
              )}
              {(targets.length > 0 || includesTools) && (
                <Button
                  variant="secondary"
                  disabled={disabled || center.checking}
                  onClick={() => void check()}
                >
                  {center.checking ? (
                    <>
                      <Spinner />
                      Checking…
                    </>
                  ) : (
                    "Check for updates"
                  )}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
