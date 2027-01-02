import { useCallback, useEffect, useRef, type RefObject } from "react";

import { useLatest } from "@/latest";

import type { Action, SessionState } from "../../shared/protocol";
import type { VideoQuality } from "../../shared/providers";
import { undoMs } from "../../shared/undo";
import { thisTab } from "../api/client";
import { dismiss, failed, undoable, type UndoLimits } from "../toasts";
import { until } from "../until";
import { forItsScreen } from "../video-quality";
import { deviceId } from "./device-id";
import type { Credentials, useSession } from "./session";
import {
  applyUndo,
  emptied,
  justQueued,
  queuedStands,
  undoPlan,
  undoStands,
} from "./undo";
import {
  canRepeat,
  hadHappened,
  sameItem,
  undoPress,
  whatFailed,
} from "./what-failed";
import { choosesHere } from "./where-it-plays";

const keepsUndo = new Set<Action["type"]>([
  "volume",
  "mute",
  "tone",
  "seek",
  "pause",
  "speed",
  "holdSpeed",
  "track",
  "playsOn",
]);

const queues = (action: Action) =>
  action.type === "playLive"
    ? action.playNow === false
    : ["enqueue", "enqueueProvider", "enqueueRadio", "enqueueWeb"].includes(
        action.type
      ) && !("playNow" in action && action.playNow);

function untilFound<Found>(find: () => Found[], isCurrent: () => boolean) {
  let tries = 0;
  return until(() => {
    const found = find();
    return found.length || tries++ >= 20 || !isCurrent() ? found : undefined;
  }, 25);
}

const pinnedTo = (action: Action, state: SessionState | null): Action =>
  action.type === "stop"
    ? {
        type: "stop",
        playbackId: action.playbackId ?? state?.player.playbackId ?? undefined,
      }
    : action;

const canUndo = ({ type }: Action, before: SessionState) =>
  type === "remove" ||
  type === "clearUpNext" ||
  (type === "stop" && !!before.currentEntryId);

export function useCommands({
  credentials,
  command,
  readObservation,
  entries,
  qualities,
  askWhere,
}: Pick<ReturnType<typeof useSession>, "command" | "readObservation"> & {
  credentials: Credentials | null;
  entries: SessionState["queue"] | undefined;
  qualities: RefObject<{ quality: VideoQuality; own: VideoQuality }>;
  askWhere: (playback: string | null | undefined) => void;
}) {
  const currentCredentials = useLatest(credentials);
  const commandAttempt = useRef(0);

  const offerUndo = useCallback(
    (text: string, undo: () => Promise<unknown>, limits?: UndoLimits) => {
      const owner = currentCredentials.current;
      const isCurrent = () => !!owner && owner === currentCredentials.current;
      undoable(text, undoPress(undo, isCurrent, limits?.repeats), limits);
    },
    [currentCredentials]
  );

  const seen = useRef(new Set<string>());
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core sends Up next as it is: what has been in it tells what somebody just added.
  useEffect(() => {
    for (const { id } of entries ?? []) seen.current.add(id);
  }, [entries]);
  const queue = useCallback(
    async <T>(work: () => Promise<T>, ownAttempt?: number) => {
      const attempt = ownAttempt ?? ++commandAttempt.current;
      const owner = currentCredentials.current;
      const before = readObservation();
      const known = new Set(seen.current);
      const isCurrent = () =>
        owner === currentCredentials.current &&
        attempt === commandAttempt.current;
      const result = await work();
      if (
        result === false ||
        result === null ||
        !owner ||
        !before ||
        !isCurrent()
      )
        return result;
      const added = await untilFound(() => {
        const now = readObservation();
        return now
          ? justQueued(
              before,
              now,
              known,
              (by) =>
                by.deviceId === deviceId() && (by.tab ?? thisTab) === thisTab
            )
          : [];
      }, isCurrent);
      if (!isCurrent()) return result;
      const now = readObservation();
      if (added.length) {
        const entryIds = added.map(({ id }) => id);
        offerUndo("Queued", () => command({ type: "unqueue", entryIds }), {
          stands: queuedStands(entryIds, now?.playback),
          repeats: true,
        });
      }
      return result;
    },
    [command, offerUndo, readObservation, currentCredentials]
  );

  const run = useCallback(
    async function send(
      asked: Action,
      targetDeviceId?: string,
      isAgain = false
    ): Promise<boolean> {
      if (asked.type === "volume" && asked.moving)
        return command(asked, targetDeviceId).then(
          () => true,
          () => false
        );
      const { quality: usual, own } = qualities.current;
      const action = forItsScreen(
        asked,
        { usual, own },
        readObservation(),
        deviceId()
      );
      const owner = currentCredentials.current;
      const current = () => owner === currentCredentials.current;
      const started = Date.now();
      const before = readObservation();
      const keeps = keepsUndo.has(action.type);
      const pinned = pinnedTo(action, before);
      const attempt = keeps ? commandAttempt.current : ++commandAttempt.current;
      const isLast = () => current() && attempt === commandAttempt.current;
      dismiss("failed");
      try {
        if (queues(action)) {
          await queue(() => command(action, targetDeviceId), attempt);
          return current();
        }
        const removal = await command(pinned, targetDeviceId);
        const after = readObservation();
        if (after && isLast() && choosesHere(action, before, after))
          askWhere(after.playback);
        if (before && isLast()) {
          const [plan] = canUndo(action, before)
            ? await untilFound(() => {
                const now = readObservation();
                const found =
                  now &&
                  undoPlan(action, before, emptied(before, now, removal));
                return found ? [found] : [];
              }, isLast)
            : [];
          if (plan && isLast())
            offerUndo(
              plan.text,
              () =>
                applyUndo(
                  plan,
                  (step) =>
                    command(step, plan.resume ? targetDeviceId : undefined),
                  readObservation
                ),
              {
                stands: undoStands(plan, before.playback),
                until: started + undoMs,
                repeats: !plan.resume,
              }
            );
        }
        return current();
      } catch (reason) {
        if (isAgain && hadHappened(reason)) return current();
        const again = sameItem(pinned, before);
        if (isLast())
          failed(whatFailed(action), reason, {
            retry: canRepeat(again, reason, readObservation() ?? before)
              ? () => void send(again, targetDeviceId, true)
              : undefined,
          });
        return false;
      }
    },
    [
      command,
      offerUndo,
      queue,
      readObservation,
      currentCredentials,
      qualities,
      askWhere,
    ]
  );

  return { run, queue, offerUndo };
}
