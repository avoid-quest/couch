import { Button, CouchMark, Spinner } from "@avoid.quest/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useId, type ReactNode } from "react";

import { ApiError } from "@/api/client";
import { DidntLoad } from "@/components/Problem";
import { Qr } from "@/components/Qr";
import { fieldsOf, wordsIn } from "@/fields-of";
import { deviceId, localDeviceName } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";

import { defaultDeviceName } from "../../../shared/devices";
import { useJoin } from "./PairForm";
import { groupedCode } from "./pairing-code";

const notPaired = "Pairing didn't work. Try again.";

async function pairingPost(origin: string, path: string, body: unknown) {
  const response = await fetch(`${origin}${path}`, {
    method: "POST",
    signal: AbortSignal.timeout(8_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error(
      "Couch didn't answer. Check that the TV is on the same Wi-Fi."
    );
  });
  const answer = fieldsOf(await response.json().catch(() => null));
  if (!response.ok)
    throw new ApiError(wordsIn(answer.error) ?? notPaired, response.status);
  return answer;
}

export function TvPairing({
  status,
  onEnterCode,
}: {
  status: ReactNode;
  onEnterCode: () => void;
}) {
  const { pairingOrigin, details } = useSessionGate();
  const join = useJoin();
  const titleId = useId();
  const request = useQuery({
    queryKey: ["tv-pairing", pairingOrigin],
    queryFn: async () => {
      const answer = await pairingPost(pairingOrigin, "/api/pair/tv", {
        id: deviceId(),
        name: localDeviceName() ?? defaultDeviceName(deviceId()),
      });
      const code = wordsIn(answer.code);
      const secret = wordsIn(answer.secret);
      if (!code || !secret) throw new Error(notPaired);
      return { code, secret };
    },
    staleTime: Infinity,
    retry: false,
  });
  const { code, secret } = request.data ?? {};
  const poll = useQuery({
    queryKey: ["tv-pairing", pairingOrigin, code],
    queryFn: async () => {
      const answer = await pairingPost(pairingOrigin, "/api/pair/tv/poll", {
        code,
        secret,
      });
      const token = wordsIn(answer.token);
      const installationId = wordsIn(answer.installationId);
      return token && installationId ? { token, installationId } : null;
    },
    enabled: !!code,
    refetchInterval: 2_000,
    retry: false,
    gcTime: 0,
  });
  const letIn = poll.data;
  const enter = useEffectEvent(join);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core says between two polls that somebody let this TV in.
  useEffect(() => {
    if (letIn) enter({ origin: pairingOrigin, ...letIn });
  }, [pairingOrigin, letIn]);
  const { refetch: askForCode } = request;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core says between two polls that it no longer knows the code.
  useEffect(() => {
    if (poll.error instanceof ApiError && poll.error.status === 404)
      void askForCode();
  }, [poll.error, askForCode]);
  const name = details?.name ?? "Couch";
  const base = new URL(details?.urls?.[0] ?? pairingOrigin);
  const link = code && `${base.origin}/pair/tv?code=${code}`;
  return (
    <section
      aria-labelledby={titleId}
      // oxlint-disable-next-line shadcn/no-arbitrary-values -- The words take 36rem at most, and the code stands beside them.
      className="mx-auto grid max-w-full flex-1 grid-cols-[minmax(0,36rem)_auto] content-center items-center gap-x-32 px-(--gutter) py-12"
    >
      <div className="grid justify-items-start gap-8">
        <CouchMark className="size-10" />
        <h1 id={titleId} className="text-page font-semibold">
          Pair with {name}
        </h1>
        {code ? (
          <p
            aria-label={`Code ${code.split("").join(" ")}`}
            className="text-display -my-4 font-semibold whitespace-pre tabular-nums"
          >
            {groupedCode(code)}
          </p>
        ) : (
          !request.isError && (
            <output className="text-muted-foreground flex items-center gap-2">
              <Spinner
                role="presentation"
                aria-hidden="true"
                aria-label={undefined}
              />
              Getting a code…
            </output>
          )
        )}
        {code && (
          <p className="text-muted-foreground max-w-136">
            Scan with a phone paired with {name}, or open{" "}
            <span className="text-foreground">{base.origin}/pair/tv</span> and
            enter the code.
          </p>
        )}
        {status}
        {request.isError && !request.isFetching && (
          <DidntLoad
            title="The code didn't load"
            error={request.error}
            onRetry={request.refetch}
          />
        )}
        <Button variant="ghost" className="-ml-3" onClick={onEnterCode}>
          Enter a code instead
        </Button>
      </div>
      {link && (
        <div className="bg-foreground p-3">
          <Qr
            value={link}
            size={336}
            marginSize={2}
            level="M"
            title={`Pair with code ${code}`}
            className="size-56"
          />
        </div>
      )}
    </section>
  );
}
