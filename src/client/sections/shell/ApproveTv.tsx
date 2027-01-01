import { Button, Spinner } from "@avoid.quest/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { REGEXP_ONLY_DIGITS } from "input-otp";
import { useState } from "react";

import { ApiError, apiJson, apiSend } from "@/api/client";
import { Problem } from "@/components/Problem";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import { useSessionGate } from "@/session/session-context";
import { notice } from "@/toasts";

import type { Device } from "../../../shared/devices";
import { Onboarding } from "./Onboarding";
import { groupedCode } from "./pairing-code";
import { useShell } from "./shell-context";

const slot = "h-14 min-w-0 w-auto flex-1 text-heading font-medium tabular-nums";

export function ApproveTv() {
  const { credentials } = useShell();
  const { identity } = useSessionGate();
  const navigate = useNavigate();
  const [code, setCode] = useState(
    () =>
      /^\d{6}$/.exec(
        new URLSearchParams(location.search).get("code") ?? ""
      )?.[0] ?? ""
  );
  const ready =
    !!identity && identity.authority !== "controller" && code.length === 6;
  const request = useQuery({
    queryKey: ["tv-pairing", code],
    queryFn: ({ signal }) =>
      apiJson<{ name: string }>(credentials, `/api/pair/tv/${code}`, {
        signal,
      }),
    enabled: ready,
    retry: false,
    staleTime: Infinity,
  });
  const leave = () => void navigate({ to: "/", replace: true });
  const pair = useMutation({
    mutationFn: () =>
      apiSend<{ device: Device }>(credentials, `/api/pair/tv/${code}`),
    onSuccess: ({ device }) => {
      notice(`${device.name} paired`);
      leave();
    },
  });
  const name = request.data?.name;
  const error = pair.error ?? (request.isError ? request.error : null);
  if (
    identity?.authority === "controller" ||
    (error instanceof ApiError && error.status === 403)
  )
    return (
      <Onboarding
        embedded
        title="Pair a TV"
        description="Only an admin can pair a TV. Ask one to scan the code it shows."
      >
        <Button
          variant="secondary"
          className="justify-self-start"
          onClick={leave}
        >
          Cancel
        </Button>
      </Onboarding>
    );
  if (name && !request.isError)
    return (
      <Onboarding
        embedded
        title={`Pair ${name}?`}
        description={
          <>
            Check that the TV shows{" "}
            <span className="text-foreground tabular-nums">
              {groupedCode(code)}
            </span>
            .
          </>
        }
      >
        <Problem what="Couldn't pair the TV." error={pair.error} />
        <div className="grid grid-cols-2 gap-3 sm:flex">
          <Button
            data-page-first
            disabled={pair.isPending}
            onClick={() => pair.mutate()}
          >
            {pair.isPending ? "Pairing…" : "Pair"}
          </Button>
          <Button variant="secondary" disabled={pair.isPending} onClick={leave}>
            Cancel
          </Button>
        </div>
      </Onboarding>
    );
  return (
    <Onboarding
      embedded
      title="Pair a TV"
      description="Enter the code your TV shows."
    >
      {!request.isFetching && (
        <InputOTP
          aria-label="TV code"
          aria-invalid={!!error}
          aria-describedby={error ? "tv-code-error" : undefined}
          maxLength={6}
          pattern={REGEXP_ONLY_DIGITS}
          autoFocus
          value={code}
          onChange={setCode}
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
      )}
      {request.isFetching && (
        <p
          role="status"
          className="text-muted-foreground flex items-center gap-2 text-sm"
        >
          <Spinner
            role="presentation"
            aria-hidden="true"
            aria-label={undefined}
          />
          Finding the TV…
        </p>
      )}
      <Problem id="tv-code-error" error={error} />
      <Button
        variant="secondary"
        className="justify-self-start"
        onClick={leave}
      >
        Cancel
      </Button>
    </Onboarding>
  );
}
