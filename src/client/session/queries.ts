import { focusManager, QueryClient } from "@tanstack/react-query";

import type { Domain } from "../../shared/protocol";

export const createQueries = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        networkMode: "always",
        retry: 1,
        refetchOnWindowFocus: (query) => query.state.isInvalidated,
      },
      mutations: { networkMode: "always", retry: false },
    },
  });

export function outdate(client: QueryClient, domain?: Domain) {
  const changed = domain ? { queryKey: [domain] } : {};
  if (domain) void client.cancelQueries(changed);
  void client.invalidateQueries({
    ...changed,
    refetchType: focusManager.isFocused() ? "active" : "none",
  });
}
