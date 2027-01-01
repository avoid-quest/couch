import { Button, Field, FieldLabel } from "@avoid.quest/ui";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { REGEXP_ONLY_DIGITS } from "input-otp";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Problem } from "@/components/Problem";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import { deviceName } from "@/copy";
import { fieldsOf } from "@/fields-of";
import { suggestedDeviceName } from "@/session/connection";
import { deviceId, localDeviceName } from "@/session/device-id";
import type { Credentials } from "@/session/session";
import { useSessionGate } from "@/session/session-context";

import { defaultDeviceName } from "../../../shared/devices";
import { welcomePath } from "../../../shared/page-paths";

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
    throw new Error(
      "Couch didn't answer. Check that you're on the same Wi-Fi."
    );
  });
  const { token, installationId, error } = fieldsOf(await response.json());
  if (
    !response.ok ||
    typeof token !== "string" ||
    typeof installationId !== "string"
  )
    throw new Error(
      response.status === 401
        ? `That code is wrong. Enter the one ${deviceName(hostName)} shows now.`
        : typeof error === "string"
          ? error
          : "Pairing didn't work. Try again."
    );
  return { origin, token, installationId };
}

const slot = "h-14 min-w-0 w-auto flex-1 text-heading font-medium tabular-nums";

export function useJoin() {
  const { savePairing } = useSessionGate();
  const navigate = useNavigate();
  return (credentials: Required<Credentials>) => {
    const save = () => savePairing(credentials);
    if (location.pathname === "/pair/tv") return save();
    void navigate({ to: welcomePath, replace: true }).then(save, save);
  };
}

export function usePairing() {
  const { pairingOrigin, linkedPairingCode, details } = useSessionGate();
  const join = useJoin();
  const [code, setCode] = useState(linkedPairingCode);
  const [isByItself, setIsByItself] = useState(!!linkedPairingCode);
  const isStarted = useRef(false);
  const { mutate, reset, isPending, error } = useMutation({
    mutationFn: () => requestPairing(pairingOrigin, code.trim(), details?.name),
  });
  const pair = () => {
    mutate(undefined, { onSuccess: join });
  };
  const isKnown = !!details?.installationId;
  const pairByItself = useEffectEvent(() => {
    if (!isByItself || isStarted.current) return;
    isStarted.current = true;
    mutate(undefined, { onSuccess: join, onError: () => setIsByItself(false) });
  });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A scanned code pairs as soon as Couch answers.
  useEffect(() => {
    if (isKnown) pairByItself();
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
      <Problem id="pairing-error" error={error} />
      <Button
        type="submit"
        className="w-full"
        disabled={isPending || code.length !== 6}
      >
        {isPending ? "Pairing…" : "Pair"}
      </Button>
    </form>
  );
}
