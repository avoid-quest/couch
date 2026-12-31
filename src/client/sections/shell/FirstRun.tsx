import { useEffect, useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { CheckIcon } from "lucide-react";
import { Button, Field, FieldLabel, Input } from "@avoid.quest/ui";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { SetupQr } from "@/components/SetupQr";
import { apiSend } from "@/api/client";
import { TRY_AGAIN } from "@/copy";
import { deviceId, saveLocalDeviceName } from "@/session/device-id";
import type { Credentials } from "@/session/session";
import { errorText, useSessionGate } from "@/session/session-context";
import { defaultDeviceName, UNNAMED_COUCH } from "../../../shared/devices";
import { Onboarding } from "./Onboarding";
import { usePlaybackDevice } from "./PlaybackDevice";

/** A computer that just became a Couch shows its first page until somebody starts it. */
export function useFirstRun(credentials: Credentials | null) {
  const device = usePlaybackDevice();
  return !!credentials && device?.mode === "local" && !device.localSetupComplete;
}

/**
 * The computer or TV that runs Couch, the first time: it's on the network and shows its code at once, and says so when
 * a phone arrives. Whatever that phone plays here opens Couch too.
 */
export function FirstRun({ credentials }: { credentials: Credentials }) {
  const device = usePlaybackDevice()!;
  const { host, state, details, connected, remoteControlEnabled } = useSessionGate();
  const finish = useMutation({ mutationFn: () => device.completeLocalSetup() });
  const share = useMutation({
    mutationFn: async (enabled: boolean) => {
      await apiSend(credentials, "/api/settings/sharing", { enabled }, "POST", 10_000);
      if (!enabled) await device.completeLocalSetup();
    },
  });
  const isShared = details?.remoteControlEnabled;
  useEffect(() => {
    if (connected && isShared === false && share.isIdle) share.mutate(true);
  }, [connected, isShared]);
  // Phones and TVs show its name from the start; saving another one is the field's.
  const isUnnamed = state?.installationName === UNNAMED_COUCH;
  const name = useMutation({ mutationFn: saveLocalDeviceName });
  useEffect(() => {
    if (isUnnamed) name.mutate(defaultDeviceName(deviceId()));
  }, [isUnnamed]);
  // Nobody could join before this page, so whoever is here came through it. The newest is last.
  const joined = state?.devices?.findLast((item) => item.id !== deviceId());
  const isPlayingHere = !!state?.playbacks?.some(
    ({ running, outputs }) => running && outputs.some((output) => output.deviceId === deviceId()),
  );
  useEffect(() => {
    if (isPlayingHere && finish.isIdle) finish.mutate();
  }, [isPlayingHere]);
  const busy = finish.isPending || share.isPending;
  const error = name.error ?? finish.error ?? share.error;
  const failure = error && (
    <Alert variant="destructive">
      <AlertDescription>{errorText(error)}</AlertDescription>
      {share.error && (
        <AlertAction>
          <Button variant="ghost" size="sm" onClick={() => share.mutate(share.variables ?? true)}>
            {TRY_AGAIN}
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
  if (joined)
    return (
      <Onboarding
        key="joined"
        title={`${joined.name} is in`}
        description="Pick something on the phone. It plays on both."
        object={
          <span className="grid size-60 place-items-center rounded-lg bg-secondary">
            <CheckIcon aria-hidden="true" className="size-20" />
          </span>
        }
        data-tv-navigation-scope
      >
        {failure}
        <Button
          autoFocus
          size="lg"
          data-page-first
          className="justify-self-start"
          disabled={busy}
          onClick={() => finish.mutate()}
        >
          Start
        </Button>
      </Onboarding>
    );
  // The window's own loopback origin stays first until the LAN address arrives over IPC.
  const url =
    remoteControlEnabled &&
    host?.urls.find((value) => !["127.0.0.1", "localhost"].includes(new URL(value).hostname));
  return (
    <Onboarding
      key="scan"
      title="Scan with your phone"
      description={<p>No app, no account. Everyone on this Wi-Fi can join the same way.</p>}
      object={
        url ? (
          <SetupQr url={url} credentials={credentials} address />
        ) : (
          <p role="status" className="max-w-60 text-body text-muted-foreground">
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
        <p className="max-w-prose text-meta text-muted-foreground">
          If your phone warns that the connection isn't private, continue: Couch makes its own
          certificate.
        </p>
      )}
      <div className="-ml-3.5 flex flex-wrap gap-2">
        <Small disabled={busy} onClick={() => share.mutate(false)}>
          Only this computer
        </Small>
        <Small disabled={busy} onClick={device.chooseAgain}>
          Join another Couch
        </Small>
      </div>
    </Onboarding>
  );
}

function Small(props: { disabled: boolean; onClick: () => void; children: ReactNode }) {
  return <Button variant="ghost" className="text-muted-foreground" {...props} />;
}

function CouchName({ name, onSave }: { name: string; onSave: (name: string) => Promise<unknown> }) {
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const save = () => {
    if (!draft.trim()) setDraft(name);
    else if (draft.trim() !== name) void onSave(draft).catch(() => setDraft(name));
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
          className="flex-none! text-(length:--text-body) font-normal text-muted-foreground"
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
