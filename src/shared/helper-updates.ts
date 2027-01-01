export type HelperUpdate = {
  name: "ffmpeg" | "mpv";
  version: string | null;
  origin: "system" | "managed" | "bundled" | null;
  status:
    | "checking"
    | "updated"
    | "current"
    | "compatible"
    | "system"
    | "error";
  error: string | null;
};

export type HelperUpdates = {
  status: "idle" | "checking" | "done";
  checkedAt: number | null;
  items: HelperUpdate[];
};
