import { apiSend, type ApiCredentials } from "@/api/client";
import { useOptionalSessionGate } from "@/session/session-context";
import { wasAnswered } from "@/session/what-failed";
import { failed } from "@/toasts";

import type { HistoryItem } from "../../../shared/viewing";

export function useQueuePlayed(credentials: ApiCredentials) {
  const session = useOptionalSessionGate();
  return function queue(item: HistoryItem, placement?: "next") {
    void session
      ?.queue(() =>
        apiSend(
          credentials,
          `/api/progress/${encodeURIComponent(item.mediaId)}/queue`,
          {
            profileId: session.state?.activeProfile.id,
            placement,
          }
        )
      )
      .catch((reason: unknown) =>
        failed("Couldn't queue", reason, {
          retry: wasAnswered(reason) ? () => queue(item, placement) : undefined,
        })
      );
  };
}
