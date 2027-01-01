import { Predicate } from "effect";
const channels = ["latest", "preview"] as const;
const statuses = [
  "idle",
  "checking",
  "up-to-date",
  "downloading",
  "ready",
  "installing",
  "error",
] as const;
const outcomes = [
  "installed",
  "installed-unverified",
  "rolled-back",
  "failed",
  "skipped",
  "up-to-date",
  "waiting",
] as const;

export type UpdateChannel = (typeof channels)[number];
export type UpdateAction =
  | { op: "read" }
  | { op: "check" }
  | { op: "channel"; channel: UpdateChannel }
  | { op: "install"; version: string; interrupt?: boolean };
export const UPDATE_INTERRUPTS_PLAYBACK =
  "Updating will stop playback. Choose Stop playback and update to continue.";
export type UpdateTarget = { id: string; name: string; tv: boolean };
export type AppManifest = {
  version: string;
  asar: { sha256: string; size: number };
  files: Record<string, string>;
};
const isSize = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
export const isAppManifest = (value: unknown): value is AppManifest =>
  Predicate.isObject(value) &&
  typeof value.version === "string" &&
  Predicate.isObject(value.asar) &&
  typeof value.asar.sha256 === "string" &&
  isSize(value.asar.size) &&
  Predicate.isObject(value.files) &&
  Object.values(value.files).every((hash) => typeof hash === "string");
export const appUpdateName = (version: string) => `Couch-${version}-x64.app`;
export type UpdateOutcome = {
  version: string | null;
  outcome: (typeof outcomes)[number];
  at: number;
  error: string | null;
  failed?: string | null;
};
export type UpdateState = {
  version: string;
  channel: UpdateChannel;
  status: (typeof statuses)[number];
  available: string | null;
  progress: number | null;
  checkedAt: number | null;
  error: string | null;
  automatic?: {
    installed: boolean;
    active?: boolean;
    last: UpdateOutcome | null;
  };
};

export const isUpdateChannel = (value: unknown): value is UpdateChannel =>
  channels.some((channel) => channel === value);
export const isUpdateVersion = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= 80 &&
  /^\d+\.\d+\.\d+(?:-preview\.\d+)?$/u.test(value);
const isOutcome = (value: unknown): value is UpdateOutcome["outcome"] =>
  outcomes.some((outcome) => outcome === value);
const isError = (value: unknown) =>
  value === null || (typeof value === "string" && value.length <= 4096);
const isTime = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value);
const isRelease = (value: unknown) => value === null || isUpdateVersion(value);

export function validateUpdateAction(
  action: unknown
): asserts action is UpdateAction {
  if (!Predicate.isObject(action) || !("op" in action))
    throw new Error("Invalid update action.");
  if (action.op === "read" || action.op === "check") return;
  if (action.op === "channel") {
    if (!("channel" in action) || !isUpdateChannel(action.channel))
      throw new Error("Choose Stable or Preview.");
  } else if (action.op === "install") {
    if (!("version" in action) || !isUpdateVersion(action.version))
      throw new Error("Choose the available update.");
    if ("interrupt" in action && typeof action.interrupt !== "boolean")
      throw new Error("Choose whether to stop playback.");
  } else throw new Error("Invalid update action.");
}

function isUpdateOutcome(value: unknown): value is UpdateOutcome {
  if (!Predicate.isObject(value)) return false;
  return (
    isRelease(value.version) &&
    isOutcome(value.outcome) &&
    isTime(value.at) &&
    isError(value.error) &&
    (value.failed === undefined || isRelease(value.failed))
  );
}

export function isUpdateState(value: unknown): value is UpdateState {
  if (!Predicate.isObject(value)) return false;
  return (
    isUpdateVersion(value.version) &&
    isUpdateChannel(value.channel) &&
    statuses.some((status) => status === value.status) &&
    isRelease(value.available) &&
    isError(value.error) &&
    (value.progress === null ||
      (typeof value.progress === "number" &&
        Number.isFinite(value.progress) &&
        value.progress >= 0 &&
        value.progress <= 100)) &&
    (value.checkedAt === null || isTime(value.checkedAt)) &&
    (value.automatic === undefined ||
      (Predicate.isObject(value.automatic) &&
        typeof value.automatic.installed === "boolean" &&
        (value.automatic.active === undefined ||
          typeof value.automatic.active === "boolean") &&
        (value.automatic.last === null ||
          isUpdateOutcome(value.automatic.last))))
  );
}

export function parseUpdateOutcome(text: string): UpdateOutcome | null {
  const fields = new Map(
    [...text.matchAll(/^(?<key>\w+)=(?<value>.*)$/gmu)].map(({ groups }) => [
      groups?.key,
      groups?.value,
    ])
  );
  const at = Date.parse(fields.get("at") ?? "");
  const outcome = fields.get("outcome");
  const version = fields.get("version");
  const failed = fields.get("failed");
  if (!isOutcome(outcome) || !isTime(at)) return null;
  return {
    version: isUpdateVersion(version) ? version : null,
    outcome,
    at,
    error: fields.get("error")?.trim().slice(0, 4096) || null,
    failed: isUpdateVersion(failed) ? failed : null,
  };
}
