import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@avoid.quest/ui";
import { ChevronDown } from "lucide-react";
import { useEffect, useRef, type RefObject, useEffectEvent } from "react";

import { LayerHeader } from "@/components/Layer";
import { deviceName } from "@/copy";
import { useOptionalSessionGate } from "@/session/session-context";
import { notice } from "@/toasts";

import type { ConnectionInfo } from "../../shared/protocol";
import { SetupQr } from "./SetupQr";

export function PairingDialog({
  credentials,
  urls,
  connected,
  open,
  onOpenChange,
  openerRef,
}: {
  credentials: Pick<ConnectionInfo, "origin" | "token">;
  urls: string[];
  connected: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  openerRef?: RefObject<HTMLButtonElement | null>;
}) {
  const state = useOptionalSessionGate()?.state;
  const name = state?.installationName;
  const [url, ...alternatives] = urls;
  const panel = useRef<HTMLDivElement>(null);
  const before = useRef<{ ids: Set<string>; admin?: boolean } | null>(null);
  const close = useEffectEvent(() => onOpenChange(false));
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core says that a device has joined.
  useEffect(() => {
    if (!open || !state?.devices) {
      before.current = null;
      return;
    }
    const last = before.current;
    const paired =
      last && state.devices.find((device) => !last.ids.has(device.id));
    if (paired) {
      notice(
        `${paired.name} paired${last.admin === false && state.administratorClaimed ? " as admin" : ""}`
      );
      close();
    }
    before.current = {
      ids: new Set(state.devices.map((device) => device.id)),
      admin: state.administratorClaimed,
    };
  }, [open, state?.devices, state?.administratorClaimed]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={panel}
        size="2xl"
        initialFocus={() => panel.current?.querySelector("button") ?? true}
        finalFocus={openerRef}
      >
        <LayerHeader>
          <DialogTitle>Pair a device</DialogTitle>
          <DialogDescription>
            Connect to {deviceName(name)} on the same Wi-Fi.
          </DialogDescription>
        </LayerHeader>
        <div className="mt-4 min-w-0">
          {connected && url ? (
            // oxlint-disable-next-line shadcn/no-arbitrary-values -- The words take what the code beside them leaves.
            <div className="grid min-w-0 items-center gap-8 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="grid min-w-0 gap-4">
                <p className="text-body">
                  Scan with your phone, or open this address and enter the code.
                </p>
                <a
                  data-text-link
                  className="decoration-foreground/40 hover:decoration-foreground w-fit break-all underline underline-offset-4"
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {url}
                </a>
                <p className="text-muted-foreground text-sm">
                  {url.startsWith("https:")
                    ? "Couch uses its own certificate. If your browser warns that the connection isn’t private, continue only for this address."
                    : "HTTP is unencrypted. Use it only on a network you trust."}
                </p>
                {!!alternatives.length && (
                  <Collapsible>
                    <CollapsibleTrigger
                      render={
                        <Button variant="ghost" className="group -ml-3.5" />
                      }
                    >
                      Other addresses
                      <ChevronDown
                        aria-hidden="true"
                        className="group-aria-expanded:rotate-180"
                      />
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <div className="grid gap-3 pt-3">
                        <ul className="grid gap-2">
                          {alternatives.map((address) => (
                            <li key={address}>
                              <a
                                data-text-link
                                className="decoration-foreground/40 hover:decoration-foreground break-all underline underline-offset-4"
                                href={address}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {address}
                              </a>
                            </li>
                          ))}
                        </ul>
                        {alternatives.some((address) =>
                          address.startsWith("http:")
                        ) && (
                          <p className="text-muted-foreground text-sm">
                            If your TV refuses HTTPS, try HTTP on a network you
                            trust. HTTP is unencrypted.
                          </p>
                        )}
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                )}
              </div>
              <div className="max-sm:row-start-1">
                <SetupQr url={url} credentials={credentials} />
              </div>
            </div>
          ) : (
            <output className="text-muted-foreground block text-sm">
              {connected &&
                `No network. Connect ${deviceName(name)} to Wi-Fi or Ethernet.`}
            </output>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
