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
import type { UpdateBatch } from "@/session/update-batch";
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

type BatchItem = UpdateBatch["items"][number];
const isUnderWay = (item: BatchItem | undefined) =>
  item?.status === "waiting" || item?.status === "installing";

const stepOf = (batch: UpdateBatch | null, { id, state }: UpdateCenterTarget) =>
  batch?.items.find(
    (item) =>
      item.id === id &&
      (item.status !== "updated" ||
        (state?.version === item.version && !state.available))
  );

function Versions({
  target: { state, local },
}: {
  target: UpdateCenterTarget;
}) {
  return (
    <>
      <span className="block">
        {state
          ? `${state.version}${state.available ? ` to ${state.available}` : ""}`
          : "Waiting for update information…"}
      </span>
      {state && (
        <>
          <span className="block">{updateInstallHint(state, local)}</span>
          <span className="block">{automaticUpdateStatus(state)}</span>
        </>
      )}
    </>
  );
}

function TargetRow({
  target,
  item,
  isChosen,
  disabled,
  onChoose,
}: {
  target: UpdateCenterTarget;
  item: BatchItem | undefined;
  isChosen: boolean;
  disabled: boolean;
  onChoose?: (isChosen: boolean) => void;
}) {
  const id = useId();
  const { state } = target;
  return (
    <SettingsRow
      data-nav-row
      label={target.name}
      htmlFor={onChoose ? id : undefined}
      description={<Versions target={target} />}
      problem={<Problem error={item?.error ?? target.error ?? state?.error} />}
    >
      {onChoose && (
        <Checkbox
          id={id}
          aria-label={`Update ${target.name}`}
          checked={isChosen}
          disabled={disabled}
          onCheckedChange={onChoose}
        />
      )}
      <span
        className={cn(
          "flex items-center gap-2 text-sm",
          updateReady(state) ? "text-foreground" : "text-muted-foreground"
        )}
      >
        {(isUnderWay(item) || updateBusy(state)) && <Spinner />}
        {item
          ? batchStatuses[item.status]
          : state && updateStatuses[state.status]}
      </span>
      {state?.status === "downloading" && state.progress !== null && (
        <Progress
          value={state.progress}
          aria-label={`Downloading update for ${target.name}`}
          className="basis-full"
        />
      )}
    </SettingsRow>
  );
}

function useUpdating(center: ReturnType<typeof useUpdateCenter>) {
  const { localHost, state } = useSessionGate();
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string[] | null>(null);
  const [acting, setActing] = useState(false);
  const pending = useRef(false);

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
  return {
    update,
    check,
    error,
    confirmation,
    dismiss: () => setConfirmation(null),
    disabled: center.busy || acting,
  };
}

function updateText(ready: UpdateCenterTarget[], chosen: string[]) {
  const [only, ...others] = ready;
  if (only && !others.length) return `Update ${only.name}`;
  return chosen.length
    ? `Update ${chosen.length} ${chosen.length === 1 ? "device" : "devices"}`
    : "Update devices";
}

const restartText = (targets: UpdateCenterTarget[], chosen: string[]) =>
  targets.some((target) => target.local && chosen.includes(target.id))
    ? "Selected apps restart. This app restarts last."
    : "Selected apps restart.";

function Actions({
  targets,
  ready,
  chosen,
  updating,
}: {
  targets: UpdateCenterTarget[];
  ready: UpdateCenterTarget[];
  chosen: string[];
  updating: ReturnType<typeof useUpdating>;
}) {
  const { batch, busy, checking, canMaintain } = useUpdateCenter();
  const { update, check, error, confirmation, dismiss, disabled } = updating;
  const actions = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The list leaves as much room as the buttons under it take.
  useLayoutEffect(() => {
    const element = actions.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      element.parentElement?.style.setProperty(
        "--update-actions",
        `calc(${element.offsetHeight}px + 0.5rem)`
      )
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={actions}
      data-nav-footer
      className="bg-background sticky bottom-(--bottom-bar,0px) z-10 -mt-3 space-y-3 py-3 in-[.electron]:bottom-0"
    >
      <Problem error={error} />
      {confirmation ? (
        <p role="alert" className="text-sm">
          Updating stops what plays and what is shared on these apps.
        </p>
      ) : (
        chosen.length > 0 && (
          <p className="text-muted-foreground text-sm">
            {restartText(targets, chosen)}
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
                else dismiss();
              }}
            >
              Stop and update
            </Button>
            <Button variant="ghost" onClick={dismiss}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            {(ready.length > 0 || (busy && !!batch?.items.length)) && (
              <Button
                className="min-h-control h-auto max-w-full text-left whitespace-normal"
                disabled={disabled || checking || !chosen.length}
                onClick={() => void update(chosen)}
              >
                {disabled ? (
                  <>
                    <Spinner />
                    Updating…
                  </>
                ) : (
                  <span className="my-1.5">{updateText(ready, chosen)}</span>
                )}
              </Button>
            )}
            {(targets.length > 0 || canMaintain) && (
              <Button
                variant="secondary"
                disabled={disabled || checking}
                onClick={() => void check()}
              >
                {checking ? (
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
  );
}

export function UpdateReview({ targets }: { targets: UpdateCenterTarget[] }) {
  const center = useUpdateCenter();
  const { batch, canMaintain } = center;
  const updating = useUpdating(center);
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState(false);
  const ready = targets.filter((target) => updateReady(target.state));
  const isChosen = ({ id }: UpdateCenterTarget) => choices[id] !== false;
  const chosen = ready
    .filter((target) => ready.length === 1 || isChosen(target))
    .map((target) => target.id);
  const choose = (id: string, next: boolean) => {
    setChoices((previous) => ({ ...previous, [id]: next }));
    updating.dismiss();
  };
  return (
    <div className="space-y-6" data-update-review>
      <div className="@container **:scroll-mb-(--update-actions)">
        {targets.map((target) => (
          <TargetRow
            key={target.id}
            target={target}
            item={stepOf(batch, target)}
            isChosen={isChosen(target)}
            disabled={updating.disabled}
            onChoose={
              ready.length > 1 && updateReady(target.state)
                ? (next) => choose(target.id, next)
                : undefined
            }
          />
        ))}
        {batch?.items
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
        {canMaintain && <MediaTools />}
      </div>
      {ready.length > 0 && (
        <Collapsible
          open={notes}
          onOpenChange={setNotes}
          className="**:scroll-mb-(--update-actions)"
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
          <CollapsibleContent>
            <div className="pt-3">
              {notes && <ReleaseNotes targets={ready} />}
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}
      <Actions
        targets={targets}
        ready={ready}
        chosen={chosen}
        updating={updating}
      />
    </div>
  );
}
