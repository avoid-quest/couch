export const deviceName = (name?: string | null) => name || "Couch";

export const othersPlayHere = (isOn: boolean, here: string) =>
  isOn
    ? `So music and films can follow you to ${here}.`
    : `${here.replace(/^t/u, "T")} only controls. Nothing plays here unless you start it.`;

export const TRY_AGAIN = "Try again";
