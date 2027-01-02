import { Button } from "@avoid.quest/ui";
import { useState, type ReactNode } from "react";

import { DidntLoad, Problem } from "@/components/Problem";
import { deviceName } from "@/copy";
import { knownConnections } from "@/session/connection";
import { useSessionGate } from "@/session/session-context";

import { CouchSwitch } from "./CouchSwitch";
import { Onboarding } from "./Onboarding";
import { PairForm, usePairing } from "./PairForm";
import { usePlaybackDevice } from "./PlaybackDevice";
import { useShell } from "./shell-context";
import { StatusLine } from "./StatusLine";
import { TvPairing } from "./TvPairing";

type Gate = ReturnType<typeof useSessionGate>;

function CouchHere({
  origin,
  gate: { localHost, credentials, details, connected },
}: {
  origin: string;
  gate: Gate;
}) {
  const { statusLabel } = useShell();
  return (
    <span className="mt-1 flex flex-wrap items-baseline gap-x-3">
      <span className="min-w-0 whitespace-nowrap">
        {localHost ? "This computer" : new URL(origin).host}
      </span>
      <CouchSwitch
        inline
        credentials={credentials}
        connected={connected}
        status={statusLabel}
        installationName={details?.name}
      />
    </span>
  );
}

function whyPairAgain({ credentials, details }: Gate) {
  if (!credentials) return undefined;
  const [own, here] = [credentials.installationId, details?.installationId];
  return own && here && own !== here
    ? "A different Couch is at this address. Pair again."
    : "This device was removed. Pair again.";
}

export default function PairingPage({ status }: { status: ReactNode }) {
  const gate = useSessionGate();
  const { nativeHost, localHost, tvPresentation, credentials, details } = gate;
  const pairing = usePairing();
  const [typing, setTyping] = useState(false);
  const device = usePlaybackDevice();
  const origin = credentials?.origin ?? device?.address ?? location.origin;
  const switchable =
    !tvPresentation &&
    (nativeHost ||
      !!credentials ||
      knownConnections().some((item) => item.origin !== origin));
  const couch = switchable ? (
    <CouchHere origin={origin} gate={gate} />
  ) : undefined;
  if (localHost)
    return (
      <Onboarding title="Starting Couch" description={couch}>
        {status}
        {gate.booting ? (
          <StatusLine busy>Starting…</StatusLine>
        ) : (
          <DidntLoad
            first
            title="Couch didn't start on this computer"
            error="If it keeps failing, restart the computer."
            onRetry={gate.retryHost}
          />
        )}
      </Onboarding>
    );
  const lost = <Problem error={whyPairAgain(gate)} />;
  if (tvPresentation && !typing)
    return (
      <TvPairing
        status={
          <>
            {status}
            {lost}
          </>
        }
        onEnterCode={() => setTyping(true)}
      />
    );
  return (
    <Onboarding
      title={`Pair with ${details?.name ?? new URL(origin).host}`}
      description={
        pairing.isByItself ? undefined : (
          <>
            On {deviceName(details?.name)}, choose Pair a device, then enter the
            code it shows.
            {couch}
          </>
        )
      }
    >
      {status}
      {lost}
      {pairing.isByItself ? (
        <StatusLine busy>Pairing…</StatusLine>
      ) : (
        <PairForm pairing={pairing} />
      )}
      {tvPresentation && (
        <Button
          variant="ghost"
          data-back
          className="-ml-3 justify-self-start"
          onClick={() => setTyping(false)}
        >
          Scan with a phone instead
        </Button>
      )}
    </Onboarding>
  );
}
