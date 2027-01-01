import { useRef, useState } from "react";
import { Keyboard, Plus, ScreenShare } from "lucide-react";
import {
  Button,
  CouchMark,
  Popover,
  PopoverContent,
  PopoverTrigger,
  lazyPart,
} from "@avoid.quest/ui";
import { LoadBoundary } from "@/components/LoadBoundary";
import { useSessionGate } from "@/session/session-context";
import { useSettingsScope } from "@/sections/settings/settings-scope";
import { deviceName } from "@/copy";
import type { Credentials } from "@/session/session";
import { mayShare, ShareButton } from "@/sections/share/ShareControl";
import { useDesktop } from "@/useDesktop";
import { failed } from "@/toasts";

const CouchChoice = lazyPart(() =>
  import("@/sections/settings/this-device/CouchChoice").then((loaded) => ({
    default: loaded.CouchChoice,
  })),
);
const PairingDialog = lazyPart(() =>
  import("@/components/PairingDialog").then((loaded) => ({ default: loaded.PairingDialog })),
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
  const isDesktop = useDesktop();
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
                className="-ml-3 min-w-0 shrink gap-2.5 px-3 text-foreground"
                aria-label={`${name}: ${status}`}
              />
            )
          }
        >
          {inline ? (
            "Change"
          ) : (
            <>
              <CouchMark connected={connected} className="size-5" />
              <span className="max-w-40 truncate max-sm:hidden">{name}</span>
            </>
          )}
        </PopoverTrigger>
        <PopoverContent
          ref={panel}
          align="start"
          className="w-96 gap-2 p-2.5 [&_[data-slot=field]]:grid-cols-1"
          initialFocus={panel}
        >
          {open && (
            <LoadBoundary title="Couch options didn't load">
              <CouchChoice credentials={credentials} installationName={installationName} />
            </LoadBoundary>
          )}
          {/* A phone's header has no Share of its own. */}
          {!inline && !isDesktop && mayShare() && (
            <ShareButton className="w-full justify-start gap-3 text-foreground">
              <ScreenShare aria-hidden="true" />
              Share screen or sound
            </ShareButton>
          )}
          {canPair && (
            <Button
              variant="ghost"
              className="w-full justify-start gap-3 text-foreground"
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
              className="w-full justify-start gap-3 text-foreground"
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
