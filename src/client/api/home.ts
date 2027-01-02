import {
  queryOptions,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";

import { logWarning } from "@/log";
import { storage } from "@/session/device-id";
import { failed } from "@/toasts";

import { changeRows, type HomeChange, type HomeRow } from "../../shared/home";
import { apiJson, apiSend, type ApiCredentials } from "./client";
import { ownHome, ownHomeMoved } from "./own-home";

type Rows = { rows: HomeRow[] };
const path = "/api/home";

const waiting: HomeChange[][] = [];
let last: Promise<unknown> = Promise.resolve();
function changed(rows: HomeRow[], changes: readonly HomeChange[]) {
  let now = rows;
  for (const change of changes) now = changeRows(now, change);
  return now;
}
const withWaiting = ({ rows }: Rows): Rows => ({
  rows: changed(rows, waiting.flat()),
});

export const homeQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["home"],
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const own = ownHome(storage);
      if (own)
        try {
          const rows = await apiSend<Rows>(credentials, `${path}/bring`, {
            home: own,
          });
          ownHomeMoved(storage);
          return withWaiting(rows);
        } catch (error) {
          logWarning(error);
        }
      return withWaiting(await apiJson<Rows>(credentials, path, { signal }));
    },
  });
function changeHome(
  client: QueryClient,
  credentials: ApiCredentials,
  changes: HomeChange[]
) {
  const { queryKey } = homeQuery(credentials);
  waiting.push(changes);
  client.setQueryData(
    queryKey,
    (now) => now && { rows: changed(now.rows, changes) }
  );
  const send = async () => {
    try {
      const answer = await apiSend<Rows>(credentials, path, { changes });
      waiting.shift();
      client.setQueryData(queryKey, withWaiting(answer));
    } catch (reason) {
      waiting.shift();
      await client.invalidateQueries({ queryKey });
      failed("Couldn't change Home", reason, {
        retry: () => changeHome(client, credentials, changes),
      });
    }
  };
  last = last.then(send);
}

export function useChangeHome(credentials: ApiCredentials) {
  const client = useQueryClient();
  const { origin, token } = credentials;
  return useCallback(
    (changes: HomeChange[]) => changeHome(client, { origin, token }, changes),
    [client, origin, token]
  );
}
