import type { ComponentProps, ReactNode } from "react";
import { Button, Input } from "@avoid.quest/ui";
import { Problem } from "@/components/Problem";
import { SettingsRow } from "@/components/SettingsRow";
import { Confirm } from "@/components/Confirm";

/** Another Couch's address, in first run, Settings and the Couch switch. children replace Connect, as first run's confirmation does. */
export function AnotherCouchForm({
  description,
  address,
  onAddressChange,
  onConnect,
  pending = false,
  error,
  className,
  children,
}: {
  description: string;
  address: string;
  onAddressChange: (address: string) => void;
  onConnect: () => void;
  pending?: boolean;
  error?: string | null;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <SettingsRow
      label="Another Couch"
      htmlFor="another-couch-address"
      description={description}
      className={className}
      problem={<Problem id="another-couch-problem" error={error} />}
    >
      <form
        className="flex w-full flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          onConnect();
        }}
      >
        <Input
          id="another-couch-address"
          className="min-w-0 flex-1"
          value={address}
          onChange={(event) => onAddressChange(event.target.value)}
          placeholder="e.g. 192.168.1.10:4100"
          autoComplete="url"
          spellCheck={false}
          required
          disabled={pending}
          aria-invalid={!!error}
          aria-describedby={error ? "another-couch-problem" : undefined}
        />
        {children ?? (
          <Button type="submit" variant="secondary" disabled={pending || !address.trim()}>
            {pending ? "Connecting…" : "Connect"}
          </Button>
        )}
      </form>
    </SettingsRow>
  );
}

/** Forgetting a saved Couch drops this device's pairing with it; that Couch keeps playing. Open while name is set. */
export function ForgetCouchDialog({
  name,
  onForget,
  onClose,
  pending = false,
  error,
  finalFocus,
}: {
  name: string | null;
  onForget: () => boolean | Promise<boolean>;
  onClose: () => void;
  pending?: boolean;
  error?: string | null;
  finalFocus?: ComponentProps<typeof Confirm>["finalFocus"];
}) {
  return (
    <Confirm
      data-tv-local-only
      open={name !== null}
      busy={pending}
      title={`Forget ${name}?`}
      description="That Couch keeps playing. You'll need to pair again to reconnect."
      verb={pending ? "Forgetting…" : "Forget"}
      destructive
      finalFocus={finalFocus}
      onCancel={onClose}
      onConfirm={async () => {
        if (await onForget()) onClose();
      }}
    >
      <Problem what="Couldn't forget it." error={error} />
    </Confirm>
  );
}
