import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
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

export function useHidden(credentials: ApiCredentials, connected: boolean) {
  const client = useQueryClient();
  const query = hiddenQuery(credentials);
  const rules =
    useQuery({ ...query, enabled: connected, retry: false }).data?.rules ??
    none;
  const isHidden = useCallback(
    (item: HiddenCandidate) => matchesHidden(rules, item),
    [rules]
  );
  const hide = useCallback(
    async function hide(item: HiddenCandidate): Promise<void> {
      const pending: HiddenRule = {
        id: `pending-${SecureRandom.uuidV4Unsafe()}`,
        kind: "item",
        value: hiddenItemKey(item),
        label: item.title,
        createdAt: Date.now(),
      };
      client.setQueryData(query.queryKey, (current) => ({
        rules: [pending, ...(current?.rules ?? [])],
      }));
      try {
        const { rule } = await addHidden(credentials, {
          kind: pending.kind,
          value: pending.value,
          label: pending.label,
        });
        const show = () => {
          client.setQueryData(
            query.queryKey,
            (current) =>
              current && {
                rules: current.rules.filter((other) => other.id !== rule.id),
              }
          );
          void removeHidden(credentials, rule.id)
            .catch((reason) =>
              failed("Couldn't show it again", reason, { retry: show })
            )
            .finally(() =>
              client.invalidateQueries({ queryKey: query.queryKey })
            );
        };
        undoable("Hidden", show);
      } catch (reason) {
        client.setQueryData(
          query.queryKey,
          (current) =>
            current && {
              rules: current.rules.filter((rule) => rule.id !== pending.id),
            }
        );
        failed("Couldn't hide it", reason, { retry: () => void hide(item) });
      } finally {
        await client.invalidateQueries({ queryKey: query.queryKey });
      }
    },
    [client, credentials.origin, credentials.token]
  );
  return { rules, isHidden, hide };
}
