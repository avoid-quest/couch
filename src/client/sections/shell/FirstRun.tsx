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
import { useStateFor } from "@/state-for";

import { defaultDeviceName, UNNAMED_COUCH } from "../../../shared/devices";
import { Onboarding } from "./Onboarding";
import type { usePlaybackDevice } from "./PlaybackDevice";

const againMs = 5_000;
const scope = { id: "first-run" };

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
  const [draft, setDraft] = useStateFor(name, () => name);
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

function useSharing(
  credentials: Credentials,
  {
    isNew,
    isFinishing,
    isShared,
    connected,
  }: {
    isNew: boolean;
    isFinishing: boolean;
    isShared: boolean | undefined;
    connected: boolean;
  }
) {
  const saveShared = (enabled: boolean) =>
    apiSend(credentials, "/api/settings/sharing", { enabled }, "POST", 10_000);
  const [error, setError] = useState<Error | null>(null);
  const share = useMutation({
    scope,
    mutationFn: () => saveShared(true),
    onSuccess: () => setError(null),
    onError: setError,
  });
  const leave = useMutation({
    scope,
    mutationFn: async (then: () => void | Promise<void>) => {
      await saveShared(false);
      await then();
    },
  });
  const { mutate: startSharing } = share;
  const sharesByItself =
    isNew && connected && isShared === false && share.isIdle && leave.isIdle;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A new Couch goes on the network once Core answers.
  useEffect(() => {
    if (sharesByItself) startSharing();
  }, [sharesByItself, startSharing]);
  const isWaiting = share.isError && !isFinishing && !leave.isPending;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A timer asks Core again.
  useEffect(() => {
    if (!isWaiting) return;
    const again = setInterval(() => startSharing(), againMs);
    return () => clearInterval(again);
  }, [isWaiting, startSharing]);
  return {
    share,
    leave,
    error: leave.error ?? error,
    isToAsk: !isNew && isShared === false && share.isIdle,
  };
}

function ScanStep({
  credentials,
  name,
  onName,
  failure,
  children,
}: {
  credentials: Credentials;
  name: string | undefined;
  onName: (name: string) => Promise<unknown>;
  failure: ReactNode;
  children: ReactNode;
}) {
  const { host, remoteControlEnabled } = useSessionGate();
  const url = remoteControlEnabled
    ? host?.urls.find(
        (value) => !["127.0.0.1", "localhost"].includes(new URL(value).hostname)
      )
    : undefined;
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
        ) : failure ? undefined : (
          <output className="text-body text-muted-foreground block max-w-60">
            Looking for this computer&apos;s network address…
          </output>
        )
      }
      data-tv-navigation-scope
    >
      {name && <CouchName name={name} onSave={onName} />}
      {failure}
      {url?.startsWith("https:") && (
        <p className="text-meta text-muted-foreground max-w-prose">
          If your phone warns that the connection isn&apos;t private, continue:
          Couch makes its own certificate.
        </p>
      )}
      {children}
    </Onboarding>
  );
}

export function FirstRun({
  credentials,
  device,
}: {
  credentials: Credentials;
  device: NonNullable<ReturnType<typeof usePlaybackDevice>>;
}) {
  const { state, details, connected } = useSessionGate();
  const finish = useMutation({ mutationFn: () => device.completeLocalSetup() });
  const sharing = useSharing(credentials, {
    isNew: device.isNew,
    isFinishing: finish.isPending,
    isShared: details?.remoteControlEnabled,
    connected,
  });
  const { share, leave } = sharing;
  const busy = finish.isPending || leave.isPending;
  const couchName = state?.installationName;
  const isUnnamed = couchName === UNNAMED_COUCH;
  const name = useMutation({ mutationFn: saveLocalDeviceName });
  const { mutate: saveName } = name;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core says that this Couch has no name yet.
  useEffect(() => {
    if (isUnnamed) saveName(defaultDeviceName(deviceId()));
  }, [isUnnamed, saveName]);
  const joined = state?.devices?.findLast((item) => item.id !== deviceId());
  const isPlayingHere = !!state?.playbacks?.some(
    ({ running, outputs }) =>
      running && outputs.some((output) => output.deviceId === deviceId())
  );
  const isSetUp = isPlayingHere && finish.isIdle;
  const { mutate: finishSetup } = finish;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Somebody started something here from a phone, so the setup is over.
  useEffect(() => {
    if (isSetUp) finishSetup();
  }, [isSetUp, finishSetup]);
  const error = name.error ?? finish.error ?? sharing.error;
  const failure = error && <Problem error={error} />;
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
  if (sharing.isToAsk)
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
    <ScanStep
      credentials={credentials}
      name={isUnnamed ? undefined : couchName}
      onName={name.mutateAsync}
      failure={failure}
    >
      {others}
    </ScanStep>
  );
}
