import { queryOptions, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { storage } from "@/session/device-id";
import { failed } from "@/toasts";
import { changeRows, type HomeChange, type HomeRow } from "../../shared/home";
import { apiJson, apiSend, type ApiCredentials } from "./client";
import { ownHome, ownHomeMoved } from "./own-home";

type Rows = { rows: HomeRow[] };
const path = "/api/home";

// Changes on their way to Core, in order, so that an answer from before them doesn't take them back on screen.
const waiting: HomeChange[][] = [];
let last: Promise<unknown> = Promise.resolve();
const withWaiting = ({ rows }: Rows): Rows => ({ rows: waiting.flat().reduce(changeRows, rows) });

/** The house's Home. This browser first brings the one of its own it had, once. The session invalidates ["home"] whenever any device changes it. */
export const homeQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["home"],
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const own = ownHome(storage);
      if (own)
        try {
          const rows = await apiSend<Rows>(credentials, `${path}/bring`, { home: own });
          ownHomeMoved(storage);
          return withWaiting(rows);
        } catch (error) {
          // It comes along the next time; the house's Home shows meanwhile.
          console.warn(error);
        }
      return withWaiting(await apiJson<Rows>(credentials, path, { signal }));
    },
  });

/** Changes Home for the house: at once on this screen, and on the others once Core has it. */
export function useChangeHome(credentials: ApiCredentials) {
  const client = useQueryClient();
  return useCallback(
    (changes: HomeChange[]) => changeHome(client, credentials, changes),
    [client, credentials.origin, credentials.token],
  );
}
function changeHome(client: QueryClient, credentials: ApiCredentials, changes: HomeChange[]) {
  const { queryKey } = homeQuery(credentials);
  waiting.push(changes);
  client.setQueryData(queryKey, (now) => now && { rows: changes.reduce(changeRows, now.rows) });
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
