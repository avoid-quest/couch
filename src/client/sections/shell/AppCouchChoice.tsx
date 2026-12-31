import { useState } from "react";
import { Button } from "@avoid.quest/ui";
import { Confirm } from "@/components/Confirm";
import { RowOptions } from "@/components/RowMenu";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
import { AnotherCouchForm, ForgetCouchDialog } from "./CouchForms";
import {
  confirmationText,
  failureOf,
  hostOf,
  message,
  targetNames,
  usePlaybackDevice,
} from "./PlaybackDevice";

/** Settings → This device in the app: This computer, the Couches it knows, or another Couch's address. */
export function AppCouchChoice({ installationName }: { installationName?: string }) {
  const device = usePlaybackDevice();
  const [dialog, setDialog] = useState<"confirmation" | "forget" | null>(null);
  const [address, setAddress] = useState("");
  const [warning, setWarning] = useState("");
  const [names, setNames] = useState(targetNames);
  if (!device) return null;
  const close = () => setDialog(null);
  // A known Couch that can't be reached puts its address in the field, beside the error.
  const select = async (mode: "local" | "remote", target?: string, confirmed = false) => {
    try {
      if (await device.choose(mode, target, confirmed)) close();
      else if (target) {
        setAddress(target);
        close();
      }
    } catch (reason) {
      const text = message(reason);
      if (target && text.startsWith("confirmation-required:")) {
        const detail = text.split(":")[1];
        if (detail) {
          setAddress(target);
          setWarning(detail);
          setDialog("confirmation");
        }
      }
    }
  };
  const failure = failureOf(device);
  const nameOf = (target: string) =>
    (device.mode === "remote" && device.address === target && installationName) || names[target];
  const targets = [...new Set([...device.targets, ...(device.address ? [device.address] : [])])];
  const inUse = <span className="text-sm text-muted-foreground">In use</span>;
  return (
    <>
      <SettingsSection title="Couch" data-tv-local-only>
        <SettingsRow label="This computer" description="Runs a Couch of its own.">
          {device.mode === "local" ? (
            inUse
          ) : (
            <Button
              variant="secondary"
              disabled={device.pending}
              onClick={() => void select("local")}
            >
              Switch
            </Button>
          )}
        </SettingsRow>
        {targets.map((target) => {
          const named = nameOf(target);
          return (
            <SettingsRow
              key={target}
              label={named || hostOf(target)}
              description={named ? hostOf(target) : undefined}
            >
              {device.mode === "remote" && device.address === target ? (
                <>
                  {inUse}
                  <Button
                    variant="ghost"
                    aria-label={`Forget ${named || hostOf(target)}`}
                    disabled={device.pending}
                    onClick={() => {
                      setAddress(target);
                      setDialog("forget");
                    }}
                  >
                    Forget
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    variant="secondary"
                    disabled={device.pending}
                    onClick={() => void select("remote", target)}
                  >
                    Switch
                  </Button>
                  <RowOptions
                    title={named || hostOf(target)}
                    disabled={device.pending}
                    actions={[
                      {
                        label: "Forget",
                        run: () => {
                          setAddress(target);
                          setDialog("forget");
                        },
                      },
                    ]}
                  />
                </>
              )}
            </SettingsRow>
          );
        })}
        <AnotherCouchForm
          description="Its address is in its Settings, under Network."
          address={address}
          onAddressChange={setAddress}
          onConnect={() => void select("remote", address)}
          pending={device.pending}
          error={dialog === "forget" ? null : failure}
        />
      </SettingsSection>
      <Confirm
        data-tv-local-only
        open={dialog === "confirmation"}
        busy={device.pending}
        title={`Switch to ${hostOf(address)}?`}
        description={confirmationText(warning)}
        verb="Stop and switch"
        onCancel={close}
        onConfirm={() => void select("remote", address, true)}
      />
      <ForgetCouchDialog
        name={dialog === "forget" ? nameOf(address) || hostOf(address) : null}
        pending={device.pending}
        error={failure}
        onClose={close}
        onForget={async () => {
          const done = await device.forget(address);
          if (done) {
            setNames(targetNames());
            setAddress("");
          }
          return done;
        }}
      />
    </>
  );
}
