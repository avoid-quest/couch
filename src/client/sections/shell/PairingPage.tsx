import { useState, type ReactNode } from "react";
import { Button } from "@avoid.quest/ui";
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

// Unpaired, the page stands alone: no header, its own mark and title the only brand, and the window drags by it. The
// header's Couch switch becomes one line under the description, where there is somewhere else to go: the app (this
// computer or another), or a browser that knew a Couch before. The TV picks its Couch in Settings, as when paired.
export default function PairingPage({ status }: { status: ReactNode }) {
  const {
    nativeHost,
    localHost,
    tvPresentation,
    credentials,
    details,
    booting,
    retryHost,
    connected,
  } = useSessionGate();
  const { statusLabel } = useShell();
  const pairing = usePairing();
  const [typing, setTyping] = useState(false);
  const device = usePlaybackDevice();
  const origin = credentials?.origin ?? device?.address ?? location.origin;
  const switchable =
    !tvPresentation &&
    (nativeHost || !!credentials || knownConnections().some((item) => item.origin !== origin));
  const couch = switchable && (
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
  if (localHost)
    return (
      <Onboarding title="Starting Couch" description={couch || undefined}>
        {status}
        {booting ? (
          <StatusLine busy>Starting…</StatusLine>
        ) : (
          <DidntLoad
            first
            title="Couch didn't start on this computer"
            error="If it keeps failing, restart the computer."
            onRetry={retryHost}
          />
        )}
      </Onboarding>
    );
  const replaced =
    !!credentials?.installationId &&
    !!details?.installationId &&
    credentials.installationId !== details.installationId;
  const name = deviceName(details?.name);
  const lost = credentials && (
    <Problem
      error={
        replaced
          ? "A different Couch is at this address. Pair again."
          : "This device was removed. Pair again."
      }
    />
  );
  // A TV shows a code a phone approves; typing the host's code with a remote stays one press away.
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
            On {name}, choose Pair a device, then enter the code it shows.{couch}
          </>
        )
      }
    >
      {status}
      {lost}
      {pairing.isByItself ? <StatusLine busy>Pairing…</StatusLine> : <PairForm pairing={pairing} />}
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
