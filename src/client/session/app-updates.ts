import { useEffect, useRef, useState, type RefObject } from "react";

import type { UpdateAction, UpdateState } from "../../shared/updates";
import { errorText } from "../error-text";
import { couchApp } from "./native-context";
import { updateApp } from "./native-updates";

export function useAppUpdates(
  lifetime: RefObject<AbortController>,
  clearActionError: (id: string, next: UpdateState) => void
) {
  const [local, setLocal] = useState<UpdateState>();
  const [localError, setLocalError] = useState<string>();
  const localRevision = useRef(0);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The app says how its own update goes.
  useEffect(() => {
    if (!couchApp?.updates) return;
    let disposed = false;
    const receive = (next: UpdateState) => {
      localRevision.current++;
      setLocal(next);
      setLocalError(undefined);
      clearActionError("app", next);
    };
    const unsubscribe = couchApp.onUpdates(receive);
    const revision = localRevision.current;
    void couchApp.updates().then(
      (found) => {
        if (!disposed && revision === localRevision.current) receive(found);
      },
      (reason: unknown) => {
        if (!disposed && revision === localRevision.current)
          setLocalError(errorText(reason));
      }
    );
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [clearActionError]);

  const localAction = async (action: UpdateAction) => {
    if (!couchApp) throw new Error("Only the Couch app can update itself.");
    const revision = localRevision.current;
    const next = await updateApp(couchApp, action);
    if (
      !lifetime.current.signal.aborted &&
      revision === localRevision.current
    ) {
      localRevision.current++;
      setLocal(next);
      setLocalError(undefined);
      clearActionError("app", next);
    }
    return next;
  };
  return { local, localError, localAction };
}
