import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { REGEXP_ONLY_DIGITS } from "input-otp";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, Field, FieldLabel } from "@avoid.quest/ui";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import { useSessionGate } from "@/session/session-context";
import { errorText } from "@/error-text";
import { deviceId, localDeviceName } from "@/session/device-id";
import { suggestedDeviceName } from "@/session/connection";
import type { Credentials } from "@/session/session";
import { deviceName } from "@/copy";
import { defaultDeviceName } from "../../../shared/devices";
import { welcomePath } from "../../../shared/page-paths";

// The name another Couch sent along, else one of its own; the next page shows it, to change.
async function requestPairing(origin: string, code: string, hostName?: string) {
  const id = deviceId();
  const response = await fetch(`${origin}/api/pair`, {
    method: "POST",
    signal: AbortSignal.timeout(8_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code,
      id,
      name: localDeviceName() ?? suggestedDeviceName ?? defaultDeviceName(id),
    }),
  }).catch(() => {
    throw new Error("Couch didn't answer. Check that you're on the same Wi-Fi.");
  });
  const result = (await response.json()) as {
    token?: string;
    installationId?: string;
    error?: string;
  };
  if (!response.ok || !result.token || !result.installationId)
    throw new Error(
      response.status === 401
        ? `That code is wrong. Enter the one ${deviceName(hostName)} shows now.`
        : result.error || "Pairing didn't work. Try again.",
    );
  return { origin, token: result.token, installationId: result.installationId };
}

const slot = "h-14 min-w-0 w-auto flex-1 text-2xl font-medium tabular-nums";

/** Saves a pairing and opens the page that follows it. A TV's code, scanned before the phone was paired, comes first. */
export function useJoin() {
  const { savePairing } = useSessionGate();
  const navigate = useNavigate();
  return (credentials: Required<Credentials>) => {
    const save = () => savePairing(credentials);
    if (location.pathname === "/pair/tv") return save();
    // The page first, or Home would show for a moment.
    void navigate({ to: welcomePath, replace: true }).then(save, save);
  };
}

/** Pairing with a code: by itself with the one a scanned link carries, else as the form asks. */
export function usePairing() {
  const { pairingOrigin, linkedPairingCode, setError, details } = useSessionGate();
  const join = useJoin();
  const [code, setCode] = useState(linkedPairingCode);
  // Until the link's code failed: then the form stays, however it is edited.
  const [isByItself, setIsByItself] = useState(!!linkedPairingCode);
  const isStarted = useRef(false);
  const { mutate, reset, isPending, error } = useMutation({
    mutationFn: () => requestPairing(pairingOrigin, code.trim(), details?.name),
  });
  // The shell remounts per connection, so a pairing that outlives its form never applies.
  const pair = () => {
    setError(null);
    mutate(undefined, { onSuccess: join });
  };
  // Once it knows which Couch this is, for which the shell remounts too and would lose the answer.
  const isKnown = !!details?.installationId;
  useEffect(() => {
    if (!isByItself || !isKnown || isStarted.current) return;
    isStarted.current = true;
    setError(null);
    mutate(undefined, { onSuccess: join, onError: () => setIsByItself(false) });
  }, [isKnown]);
  return { code, setCode, pair, reset, isPending, error, isByItself };
}

export function PairForm({
  pairing: { code, setCode, pair, reset, isPending, error },
}: {
  pairing: ReturnType<typeof usePairing>;
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        pair();
      }}
      className="pair-form grid max-w-md gap-6"
    >
      <Field>
        <FieldLabel htmlFor="pairing-code">Pairing code</FieldLabel>
        <InputOTP
          id="pairing-code"
          aria-label="Pairing code"
          aria-invalid={!!error}
          aria-describedby={error ? "pairing-error" : undefined}
          disabled={isPending}
          maxLength={6}
          pattern={REGEXP_ONLY_DIGITS}
          autoFocus
          value={code}
          onChange={(next) => {
            setCode(next);
            if (error) reset();
          }}
          pushPasswordManagerStrategy="none"
          containerClassName="w-full justify-start gap-2"
        >
          <InputOTPGroup className="min-w-0 flex-1">
            {[0, 1, 2].map((index) => (
              <InputOTPSlot key={index} index={index} className={slot} />
            ))}
          </InputOTPGroup>
          <InputOTPSeparator />
          <InputOTPGroup className="min-w-0 flex-1">
            {[3, 4, 5].map((index) => (
              <InputOTPSlot key={index} index={index} className={slot} />
            ))}
          </InputOTPGroup>
        </InputOTP>
      </Field>
      {error && (
        <Alert id="pairing-error" variant="destructive">
          <AlertDescription>{errorText(error)}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" size="lg" className="w-full" disabled={isPending || code.length !== 6}>
        {isPending ? "Pairing…" : "Pair"}
      </Button>
    </form>
  );
}
