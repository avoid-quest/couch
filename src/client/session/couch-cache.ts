import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, type RefObject } from "react";

import { useStateFor } from "@/state-for";

import type { Domain, SessionState } from "../../shared/protocol";
import { createQueries, outdate } from "./queries";
import type { Credentials, useSession } from "./session";

let cacheSequence = 0;
const createCache = () => ({ id: ++cacheSequence, client: createQueries() });
const domains: readonly Domain[] = [
  "progress",
  "radio",
  "iptv",
  "providers",
  "playlists",
  "for-later",
  "hidden",
  "home",
  "identified",
  "devices",
  "settings",
  "sound",
  "bluetooth",
  "display",
];

export function createVersions() {
  let shown: QueryClient | null = null;
  let latest: SessionState["versions"];
  let read: {
    client: QueryClient;
    versions: SessionState["versions"];
  } | null = null;
  return {
    show(client: QueryClient) {
      shown = client;
    },
    take(versions: SessionState["versions"]) {
      latest = versions;
      if (!shown || read?.client !== shown) return;
      for (const domain of domains) {
        if (versions?.[domain] !== read.versions?.[domain])
          outdate(shown, domain);
      }
      read = { client: shown, versions };
    },
    pause() {
      read = null;
    },
    start(client: QueryClient) {
      if (read?.client === client) return;
      outdate(client);
      read = { client, versions: latest };
    },
  };
}

export function useCouchCache(
  versions: RefObject<ReturnType<typeof createVersions>>,
  {
    credentials,
    details,
    identity,
    pairingRequired,
    isReady,
  }: Pick<
    ReturnType<typeof useSession>,
    "details" | "identity" | "pairingRequired"
  > & { credentials: Credentials | null; isReady: boolean }
) {
  const cacheOwner = JSON.stringify([
    credentials?.origin,
    credentials?.token,
    credentials?.installationId,
    details?.installationId,
    pairingRequired,
    identity?.authority,
    identity?.device?.id,
  ]);
  const [cache] = useStateFor(cacheOwner, createCache);
  const queryClient = cache.client;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- What was read from one Couch, or as somebody else, goes with its cache.
  useLayoutEffect(() => {
    versions.current.show(queryClient);
    return () => queryClient.clear();
  }, [queryClient, versions]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core counts up a version for all that is read from it: after a pause everything is read again.
  useEffect(() => {
    if (!isReady) {
      versions.current.pause();
      if (!pairingRequired) void queryClient.cancelQueries();
      return;
    }
    versions.current.start(queryClient);
  }, [isReady, queryClient, pairingRequired, versions]);

  return cache;
}
