import { useQueryClient } from "@tanstack/react-query";

import { ApiError, apiSend, type ApiCredentials } from "@/api/client";
import { createId } from "@/session/session";
import { useOptionalSessionGate } from "@/session/session-context";
import { failed } from "@/toasts";

import { savedDomains, type SavedKind } from "../../../shared/saved";
import { savedUndoMs } from "../../../shared/undo";
import type { HistoryItem } from "../../../shared/viewing";
import type { KeptItem } from "./kept";

type Removed = { kind: SavedKind; id: string; revision?: number };

const removedOf = (kept: KeptItem): Removed => {
  if (kept.kind === "played") return { kind: kept.kind, id: kept.item.mediaId };
  if (kept.kind === "list")
    return { kind: kept.kind, id: kept.item.id, revision: kept.item.revision };
  return { kind: kept.kind, id: kept.item.id };
};

export function useRemovals(credentials: ApiCredentials) {
  const session = useOptionalSessionGate();
  const client = useQueryClient();
  const remove = (items: Removed[]): Promise<boolean> => {
    const token = createId();
    const refresh = () =>
      Promise.all(
        [...new Set(items.map(({ kind }) => savedDomains[kind]))].map((key) =>
          client.invalidateQueries({ queryKey: [key] })
        )
      );
    const send = async (): Promise<boolean> => {
      try {
        await apiSend(credentials, "/api/saved/remove", { items, token });
        const until = Date.now() + savedUndoMs;
        await refresh();
        const undo = async () => {
          await apiSend(credentials, "/api/saved/restore", { token });
          await refresh();
        };
        session?.offerUndo("Removed", undo, { until, repeats: true });
        return true;
      } catch (reason) {
        failed("Couldn't remove", reason, { retry: () => void send() });
        return false;
      }
    };
    return send();
  };
  return {
    fromContinue: (item: HistoryItem) =>
      remove([{ kind: "continue", id: item.mediaId }]),
    fromSaved: (all: KeptItem[]) => remove(all.map(removedOf)),
    takeBack: async (item: Removed) => {
      const isGone = (reason: unknown) =>
        item.kind !== "list" &&
        reason instanceof ApiError &&
        reason.status === 404;
      await apiSend(credentials, "/api/saved/remove", {
        items: [item],
        token: createId(),
      }).catch((reason: unknown) => {
        if (!isGone(reason)) throw reason;
      });
      await client.invalidateQueries({ queryKey: [savedDomains[item.kind]] });
    },
  };
}
