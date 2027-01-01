let wake: (() => boolean) | null = null;

export function setTvRestWake(handler: (() => boolean) | null) {
  wake = handler;
}

export function wakeTvRest() {
  return wake?.() ?? false;
}
