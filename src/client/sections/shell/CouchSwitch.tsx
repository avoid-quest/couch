import {
  Button,
  CouchMark,
  Popover,
  PopoverContent,
  PopoverTrigger,
  lazyPart,
  useIsDesktop,
} from "@avoid.quest/ui";
import { Keyboard, Plus, ScreenShare } from "lucide-react";
import { useRef, useState } from "react";

import { LoadBoundary } from "@/components/LoadBoundary";
import { deviceName } from "@/copy";
import { useSettingsScope } from "@/sections/settings/settings-scope";
import { mayShare, ShareButton } from "@/sections/share/ShareControl";
import type { Credentials } from "@/session/session";
import { useSessionGate } from "@/session/session-context";
import { failed } from "@/toasts";

const CouchChoice = lazyPart(() =>
  import("@/sections/settings/this-device/CouchChoice").then((loaded) => ({
    default: loaded.CouchChoice,
  }))
);
const PairingDialog = lazyPart(() =>
  import("@/components/PairingDialog").then((loaded) => ({
    default: loaded.PairingDialog,
  }))
);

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
  const isDesktop = useIsDesktop();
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
                size="inline"
                tone="strong"
                // oxlint-disable-next-line shadcn/no-restyle -- Beside an address it is always underlined; kit's links are only while one points at them.
                className="underline"
                aria-label="Change Couch"
              />
            ) : (
              <Button
                variant="ghost"
                tone="strong"
                // oxlint-disable-next-line shadcn/no-restyle -- Its sign starts where the page under it does.
                className="-ml-3 min-w-0 shrink px-3"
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
          alignOffset={inline ? -1 : 0}
          sideOffset={inline ? 5 : 4}
          flush
          className="w-96"
          initialFocus={panel}
        >
          <div className="flex flex-col gap-2 p-2.5">
            {open && (
              <LoadBoundary title="Couch options didn't load">
                <CouchChoice
                  credentials={credentials}
                  installationName={installationName}
                />
              </LoadBoundary>
            )}
            {!inline && !isDesktop && mayShare() && (
              <ShareButton tone="strong" className="w-full justify-start">
                <ScreenShare aria-hidden="true" />
                Share screen or sound
              </ShareButton>
            )}
            {canPair && (
              <Button
                variant="ghost"
                tone="strong"
                className="w-full justify-start"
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
                tone="strong"
                className="w-full justify-start"
                onClick={() => {
                  setOpen(false);
                  onShortcuts(trigger.current);
                }}
              >
                <Keyboard aria-hidden="true" />
                Keyboard shortcuts
                <kbd
                  aria-hidden="true"
                  className="text-muted-foreground ml-auto"
                >
                  ?
                </kbd>
              </Button>
            )}
          </div>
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
