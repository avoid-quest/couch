import {
  queryOptions,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { SecureRandom } from "effect/crypto";
import { useCallback } from "react";

import { failed, undoable } from "@/toasts";

import {
  hiddenItemKey,
  matchesHidden,
  type HiddenCandidate,
  type HiddenRule,
} from "../../shared/hidden";
import { apiJson, apiSend, type ApiCredentials } from "./client";

export const hiddenQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["hidden"],
    staleTime: 60_000,
    queryFn: ({ signal }) =>
      apiJson<{ rules: HiddenRule[] }>(credentials, "/api/hidden", { signal }),
  });

export const addHidden = (
  credentials: ApiCredentials,
  rule: Pick<HiddenRule, "kind" | "value" | "label">
) => apiSend<{ rule: HiddenRule }>(credentials, "/api/hidden", { rule });
export const removeHidden = (credentials: ApiCredentials, id: string) =>
  apiSend(
    credentials,
    `/api/hidden/${encodeURIComponent(id)}`,
    undefined,
    "DELETE"
  );

const none: HiddenRule[] = [];

async function hideItem(
  client: QueryClient,
  credentials: ApiCredentials,
  item: HiddenCandidate
): Promise<void> {
  const { queryKey } = hiddenQuery(credentials);
  const without = (id: string) => {
    client.setQueryData(
      queryKey,
      (current) =>
        current && { rules: current.rules.filter((rule) => rule.id !== id) }
    );
  };
  const readAgain = () => client.invalidateQueries({ queryKey });
  const pending: HiddenRule = {
    id: `pending-${SecureRandom.uuidV4Unsafe()}`,
    kind: "item",
    value: hiddenItemKey(item),
    label: item.title,
    createdAt: Date.now(),
  };
  client.setQueryData(queryKey, (current) => ({
    rules: [pending, ...(current?.rules ?? [])],
  }));
  try {
    const { rule } = await addHidden(credentials, {
      kind: pending.kind,
      value: pending.value,
      label: pending.label,
    });
    const show = () => {
      without(rule.id);
      void removeHidden(credentials, rule.id)
        .catch((reason: unknown) =>
          failed("Couldn't show it again", reason, { retry: show })
        )
        .finally(() => void readAgain());
    };
    undoable("Hidden", show);
  } catch (reason) {
    without(pending.id);
    failed("Couldn't hide it", reason, {
      retry: () => void hideItem(client, credentials, item),
    });
  }
  await readAgain();
}

export function useHidden(
  { origin, token }: ApiCredentials,
  connected: boolean
) {
  const client = useQueryClient();
  const rules =
    useQuery({
      ...hiddenQuery({ origin, token }),
      enabled: connected,
      retry: false,
    }).data?.rules ?? none;
  const isHidden = useCallback(
    (item: HiddenCandidate) => matchesHidden(rules, item),
    [rules]
  );
  const hide = useCallback(
    (item: HiddenCandidate) => hideItem(client, { origin, token }, item),
    [client, origin, token]
  );
  return { rules, isHidden, hide };
}
