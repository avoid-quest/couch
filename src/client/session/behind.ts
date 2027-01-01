import type { BehindMessage } from "../../shared/protocol";

let behind = { picture: false, sound: false };
let send: ((message: BehindMessage) => void) | null = null;

export function reportBehind(next: Partial<typeof behind>) {
  const merged = { ...behind, ...next };
  if (merged.picture === behind.picture && merged.sound === behind.sound)
    return;
  behind = merged;
  send?.({ type: "behind", ...behind });
}

export function connectBehind(sender: (message: BehindMessage) => void) {
  send = sender;
  if (behind.picture || behind.sound) sender({ type: "behind", ...behind });
  return () => {
    if (send === sender) send = null;
  };
}
