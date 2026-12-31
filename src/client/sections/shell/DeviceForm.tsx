import { useState } from "react";
import { Button } from "@avoid.quest/ui";
import { useNavigation } from "@/navigation";
import { AnotherCouchForm, ForgetCouchDialog } from "./CouchForms";
import {
  confirmationText,
  failureOf,
  hostOf,
  message,
  targetNames,
  usePlaybackDevice,
  useShellReady,
} from "./PlaybackDevice";

// Where the app's icon lives while its window is closed (app/main.ts makes it).
const trayName = /Mac/.test(navigator.platform) ? "menu bar" : "tray";

export default function DeviceForm() {
  useShellReady();
  const device = usePlaybackDevice();
  const [address, setAddress] = useState(device?.address ?? "");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [forgetting, setForgetting] = useState<string | null>(null);
  const [names] = useState(targetNames);
  // The shell isn't mounted before a mode is chosen, so the chooser brings the TV remote's arrow keys itself (#644 ticket 12).
  useNavigation(() => {});
  if (!device) return null;
  // A known Couch that needs confirmation puts its address in the field, beside Stop and switch.
  // Leaving first run interrupts nobody.
  const selectRemote = async (target: string, confirmed = !device.localSetupComplete) => {
    try {
      await device.choose("remote", target, confirmed);
    } catch (reason) {
      const text = message(reason);
      if (text.startsWith("confirmation-required:")) {
        setAddress(target);
        const detail = text.split(":")[1];
        if (detail) setConfirm(detail);
      }
    }
  };
  return (
    <div className="grid w-full gap-10">
      <div className="grid justify-items-start gap-3">
        <Button
          autoFocus
          size="lg"
          data-host-here
          disabled={device.pending}
          onClick={() => void device.choose("local")}
        >
          Host on this computer
        </Button>
        <p className="max-w-prose text-sm text-muted-foreground">
          Phones, TVs and browsers on your network join it. Closing the window keeps Couch running
          so they still can; quit from its icon in the {trayName}.
        </p>
      </div>
      <div className="grid w-full">
        {!!device.targets.length && (
          <ul className="grid divide-y border-b">
            {device.targets.map((target) => (
              <li key={target} className="flex items-center gap-2 py-3">
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="text-body break-words">{names[target] || hostOf(target)}</span>
                  {names[target] && (
                    <span className="text-meta text-muted-foreground break-all">
                      {hostOf(target)}
                    </span>
                  )}
                </span>
                <Button
                  variant="secondary"
                  disabled={device.pending}
                  onClick={() => void selectRemote(target)}
                >
                  Connect
                </Button>
                <Button
                  variant="ghost"
                  disabled={device.pending}
                  aria-label={`Forget ${names[target] || hostOf(target)}`}
                  onClick={() => setForgetting(target)}
                >
                  Forget
                </Button>
              </li>
            ))}
          </ul>
        )}
        <AnotherCouchForm
          className="border-b-0 pt-4 [&_[data-slot=field-content]]:basis-full [&_[data-slot=field-label]]:text-title [&_[data-slot=field-label]]:font-medium"
          description="Join a Couch that runs on another computer; this one still plays. Its address is in that Couch's Settings, under Network."
          address={address}
          onAddressChange={(value) => {
            setAddress(value);
            setConfirm(null);
          }}
          onConnect={() => void selectRemote(address)}
          pending={device.pending}
          error={forgetting ? null : failureOf(device)}
        >
          {confirm && (
            <div className="grid w-full gap-3">
              <p className="text-sm text-muted-foreground">{confirmationText(confirm)}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={device.pending}
                  onClick={() => void selectRemote(address, true)}
                >
                  Stop and switch
                </Button>
                <Button type="button" variant="ghost" onClick={() => setConfirm(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </AnotherCouchForm>
      </div>
      <ForgetCouchDialog
        name={forgetting && (names[forgetting] || hostOf(forgetting))}
        pending={device.pending}
        error={device.error}
        onClose={() => setForgetting(null)}
        onForget={() => !!forgetting && device.forget(forgetting)}
        finalFocus={() => document.querySelector<HTMLElement>("[data-host-here]")}
      />
    </div>
  );
}
