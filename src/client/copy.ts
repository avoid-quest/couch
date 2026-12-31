// Copy that repeats across screens. See docs/design.md "Copy".

/** The TV computer's name, falling back to "Couch". */
export const deviceName = (name?: string | null) => name || "Couch";

export const ADMIN_ONLY = "Only an admin can change this.";

/** Why others may play on this device, or what it means that they can't. `here` is "this phone". */
export const othersPlayHere = (isOn: boolean, here: string) =>
  isOn
    ? `So music and films can follow you to ${here}.`
    : `${here.replace(/^t/, "T")} only controls. Nothing plays here unless you start it.`;

export const TRY_AGAIN = "Try again";
