import { apiSend, type ApiCredentials } from "@/api/client";
import { useOptionalSessionGate } from "@/session/session-context";
import { wasAnswered } from "@/session/what-failed";
import { failed } from "@/toasts";
import type { HistoryItem } from "../../../shared/viewing";

/** Queues what was played, last or next. Try again puts it where the first press would have. */
export function useQueuePlayed(credentials: ApiCredentials) {
  const session = useOptionalSessionGate();
  return function queue(item: HistoryItem, placement?: "next") {
    void session
      ?.queue(item.title, () =>
        apiSend(credentials, `/api/progress/${encodeURIComponent(item.mediaId)}/queue`, {
          profileId: session.state?.activeProfile.id,
          placement,
        }),
      )
      .catch((reason) =>
        failed("Couldn't queue", reason, {
          about: item,
          retry: wasAnswered(reason) ? () => queue(item, placement) : undefined,
        }),
      );
  };
}
