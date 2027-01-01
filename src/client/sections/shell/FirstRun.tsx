import { Button, Field, FieldLabel, Input } from "@avoid.quest/ui";
import { useMutation } from "@tanstack/react-query";
import { CheckIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { apiSend } from "@/api/client";
import { Problem } from "@/components/Problem";
import { SetupQr } from "@/components/SetupQr";
import { deviceId, saveLocalDeviceName } from "@/session/device-id";
import type { Credentials } from "@/session/session";
import { useSessionGate } from "@/session/session-context";

import { defaultDeviceName, UNNAMED_COUCH } from "../../../shared/devices";
import { Onboarding } from "./Onboarding";
import { usePlaybackDevice } from "./PlaybackDevice";

const againMs = 5_000;
const scope = { id: "first-run" };

export function FirstRun({ credentials }: { credentials: Credentials }) {
  const device = usePlaybackDevice()!;
  const { host, state, details, connected, remoteControlEnabled } =
    useSessionGate();
  const saveShared = (enabled: boolean) =>
    apiSend(credentials, "/api/settings/sharing", { enabled }, "POST", 10_000);
  const finish = useMutation({ mutationFn: () => device.completeLocalSetup() });
  const [shareError, setShareError] = useState<Error | null>(null);
  const share = useMutation({
    scope,
    mutationFn: () => saveShared(true),
    onSuccess: () => setShareError(null),
    onError: setShareError,
  });
  const leave = useMutation({
    scope,
    mutationFn: async (then: () => void | Promise<void>) => {
      await saveShared(false);
      await then();
    },
  });
  const busy = finish.isPending || leave.isPending;
  const isShared = details?.remoteControlEnabled;
  useEffect(() => {
    if (
      device.isNew &&
      connected &&
      isShared === false &&
      share.isIdle &&
      leave.isIdle
    )
      share.mutate();
  }, [connected, isShared]);
  useEffect(() => {
    if (!share.isError || busy) return;
    const again = setTimeout(() => share.mutate(), againMs);
    return () => clearTimeout(again);
  }, [share.isError, share.submittedAt, busy]);
  const isUnnamed = state?.installationName === UNNAMED_COUCH;
  const name = useMutation({ mutationFn: saveLocalDeviceName });
  useEffect(() => {
    if (isUnnamed) name.mutate(defaultDeviceName(deviceId()));
  }, [isUnnamed]);
  const joined = state?.devices?.findLast((item) => item.id !== deviceId());
  const isPlayingHere = !!state?.playbacks?.some(
    ({ running, outputs }) =>
      running && outputs.some((output) => output.deviceId === deviceId())
  );
  useEffect(() => {
    if (isPlayingHere && finish.isIdle) finish.mutate();
  }, [isPlayingHere]);
  const error = name.error ?? finish.error ?? leave.error ?? shareError;
  const failure = <Problem error={error} />;
  if (joined)
    return (
      <Onboarding
        key="joined"
        title={`${joined.name} is in`}
        description="Pick something on the phone. It plays on both."
        object={
          <span className="bg-secondary grid size-60 place-items-center rounded-lg">
            <CheckIcon aria-hidden="true" className="size-20" />
          </span>
        }
        data-tv-navigation-scope
      >
        {failure}
        <Button
          autoFocus
          data-page-first
          className="justify-self-start"
          disabled={busy}
          onClick={() => finish.mutate()}
        >
          Start
        </Button>
      </Onboarding>
    );
  const others = (
    <div className="-ml-3.5 flex flex-wrap gap-2">
      <Small
        disabled={busy}
        onClick={() => leave.mutate(device.completeLocalSetup)}
      >
        Only this computer
      </Small>
      <Small disabled={busy} onClick={() => leave.mutate(device.chooseAgain)}>
        Join another Couch
      </Small>
    </div>
  );
  const url =
    remoteControlEnabled &&
    host?.urls.find(
      (value) => !["127.0.0.1", "localhost"].includes(new URL(value).hostname)
    );
  if (!device.isNew && isShared === false && share.isIdle)
    return (
      <Onboarding
        key="share"
        title="Share on your network?"
        description="Everyone on this Wi-Fi can then join with their phone. No app, no account."
        data-tv-navigation-scope
      >
        {failure}
        <Button
          autoFocus
          data-page-first
          className="justify-self-start"
          disabled={busy}
          onClick={() => share.mutate()}
        >
          Share on network
        </Button>
        {others}
      </Onboarding>
    );
  return (
    <Onboarding
      key="scan"
      title="Scan with your phone"
      description={
        <p>No app, no account. Everyone on this Wi-Fi can join the same way.</p>
      }
      object={
        url ? (
          <SetupQr url={url} credentials={credentials} address />
        ) : error ? undefined : (
          <p role="status" className="text-body text-muted-foreground max-w-60">
            Looking for this computer's network address…
          </p>
        )
      }
      data-tv-navigation-scope
    >
      {!isUnnamed && state?.installationName && (
        <CouchName name={state.installationName} onSave={name.mutateAsync} />
      )}
      {failure}
      {url && url.startsWith("https:") && (
        <p className="text-meta text-muted-foreground max-w-prose">
          If your phone warns that the connection isn't private, continue: Couch
          makes its own certificate.
        </p>
      )}
      {others}
    </Onboarding>
  );
}

function Small(props: {
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button variant="ghost" className="text-muted-foreground" {...props} />
  );
}

function CouchName({
  name,
  onSave,
}: {
  name: string;
  onSave: (name: string) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const save = () => {
    if (!draft.trim()) setDraft(name);
    else if (draft.trim() !== name)
      void onSave(draft).catch(() => setDraft(name));
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <Field orientation="horizontal" className="flex-wrap gap-3">
        <FieldLabel
          htmlFor="couch-name"
          className="text-muted-foreground flex-none! text-sm font-normal"
        >
          This Couch is called
        </FieldLabel>
        <Input
          id="couch-name"
          autoFocus
          data-page-first
          className="w-60"
          autoComplete="off"
          maxLength={60}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
        />
      </Field>
    </form>
  );
}
