import { useRef, useState } from "react";
import { Keyboard, Plus } from "lucide-react";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@avoid.quest/ui";
import { lazyNamed, LoadBoundary } from "@/components/LazyPart";
import { useSessionGate } from "@/session/session-context";
import { useSettingsScope } from "@/sections/settings/settings-scope";
import { deviceName } from "@/copy";
import type { Credentials } from "@/session/session";
import { CouchMark } from "@/components/CouchMark";
import { failed } from "@/toasts";

const CouchChoice = lazyNamed(
  () => import("@/sections/settings/this-device/CouchChoice"),
  (loaded) => loaded.CouchChoice,
);
const PairingDialog = lazyNamed(
  () => import("@/components/PairingDialog"),
  (loaded) => loaded.PairingDialog,
);

/**
 * The header switches the Couch this window shows, from where the TV names itself and muted like that name. Playback
 * outputs stay in Devices. The same Couch choice is in Settings, and before pairing (`inline`) it is the
 * pairing page's Change, after the address.
 */
export function CouchSwitch({
  credentials,
  connected,
  status,
  installationName,
  inline = false,
  onShortcuts,
}: {
  credentials: Credentials | null;
  connected: boolean;
  status: string;
  installationName?: string;
  inline?: boolean;
  onShortcuts?: (opener: HTMLButtonElement | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [pairingMounted, setPairingMounted] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { host, details, remoteControlEnabled } = useSessionGate();
  const { administrator } = useSettingsScope();
  const canPair = administrator && remoteControlEnabled && !!credentials;
  const name = deviceName(installationName);
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          ref={trigger}
          onPointerEnter={CouchChoice.preload}
          onFocus={CouchChoice.preload}
          render={
            inline ? (
              <Button
                variant="link"
                className="h-auto p-0 text-sm font-normal text-foreground underline"
                aria-label="Change Couch"
              />
            ) : (
              <Button
                variant="ghost"
                className="-ml-2.5 min-w-0 shrink gap-2 text-lg font-semibold tracking-tight touch:min-w-11"
                aria-label={`${name}: ${status}`}
              />
            )
          }
        >
          {inline ? (
            "Change"
          ) : (
            <>
              <CouchMark connected={connected} />
              <span className="max-w-40 truncate max-sm:max-w-24">{name}</span>
            </>
          )}
        </PopoverTrigger>
        <PopoverContent
          ref={panel}
          align="start"
          className="w-96 gap-4 p-3 [&_[data-slot=field]]:grid-cols-1"
          initialFocus={panel}
        >
          {open && (
            <LoadBoundary title="Couch options didn't load">
              <CouchChoice credentials={credentials} installationName={installationName} />
            </LoadBoundary>
          )}
          {canPair && (
            <Button
              variant="ghost"
              className="h-auto w-full justify-start gap-3 px-2.5 py-2 font-normal text-foreground"
              onPointerEnter={PairingDialog.preload}
              onFocus={PairingDialog.preload}
              onClick={() => {
                setOpen(false);
                setPairingMounted(true);
                setPairing(true);
              }}
            >
              <Plus aria-hidden="true" />
              Pair a device
            </Button>
          )}
          {onShortcuts && (
            <Button
              variant="ghost"
              className="h-auto w-full justify-start gap-3 px-2.5 py-2 font-normal text-foreground"
              onClick={() => {
                setOpen(false);
                onShortcuts(trigger.current);
              }}
            >
              <Keyboard aria-hidden="true" />
              Keyboard shortcuts
              <kbd aria-hidden="true" className="ml-auto text-muted-foreground">
                ?
              </kbd>
            </Button>
          )}
        </PopoverContent>
      </Popover>
      {canPair && pairingMounted && (
        <LoadBoundary
          title="Pairing didn't load"
          onError={(error) => {
            setPairingMounted(false);
            setPairing(false);
            failed("Pairing didn't load", error, {
              retry: () => {
                setPairingMounted(true);
                setPairing(true);
              },
            });
          }}
        >
          <PairingDialog
            credentials={credentials}
            urls={host?.urls ?? details?.urls ?? []}
            connected={connected}
            open={pairing}
            onOpenChange={setPairing}
            openerRef={trigger}
          />
        </LoadBoundary>
      )}
    </>
  );
}
