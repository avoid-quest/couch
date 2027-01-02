// @effect-diagnostics-next-line extendsNativeError:off -- thrown and caught outside the Effect failure channel
export class StatusError extends Error {
  override name = "StatusError";
  constructor(
    message: string,
    readonly status = 400,
    options?: ErrorOptions
  ) {
    super(message, options);
  }
}
export const ADMIN_ONLY = "Only an admin can do this.";
export const NO_LONGER_ADMIN = "You're no longer an admin.";
export const CHANGED_ELSEWHERE = "Somebody changed this meanwhile. Try again.";
export const QUEUE_FULL = "Up next is full (500). Remove some first.";
export const VERSION_MISMATCH =
  "This Couch runs a different version. Update one of them.";
export const REMOTES_OFF = (name: string) =>
  `Sharing is off. Turn on Share on network on ${name}.`;
export const STORAGE_ERROR = (thing: string) =>
  `Couldn't save ${thing}. Couch may be out of space.`;
export const PLAY_CANCELED = "This was stopped, or something else started.";
export const LIVE_AUDIENCE_ONLY =
  "Only the device that shares this controls it. You can join, leave and set your own volume.";
export const methodNotAllowed = (allow: string) =>
  Response.json(
    { error: "Method not allowed." },
    { status: 405, headers: { Allow: allow } }
  );
export const wrongMethod = (allow: string) =>
  new Response(null, { status: 405, headers: { Allow: allow } });
