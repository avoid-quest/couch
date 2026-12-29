import { focusManager, QueryClient } from "@tanstack/react-query";
import type { Domain } from "../../shared/protocol";

export const createQueries = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        networkMode: "always",
        retry: 1,
        // What changed while the page was out of sight (outdate), or failed.
        refetchOnWindowFocus: (query) => query.state.isInvalidated,
      },
      mutations: { networkMode: "always", retry: false },
    },
  });

/**
 * Something changed in Core, in one domain or anywhere. A page in sight reads what it shows again at once. One out of
 * sight waits until it's looked at: fifty phones in pockets that all connect to ask would hold up Live's sound.
 */
export function outdate(client: QueryClient, domain?: Domain) {
  const changed = domain ? { queryKey: [domain] } : {};
  // invalidateQueries only cancels refetches that already have data. A first read begun before this is stale too.
  if (domain) void client.cancelQueries(changed);
  void client.invalidateQueries({
    ...changed,
    refetchType: focusManager.isFocused() ? "active" : "none",
  });
}
