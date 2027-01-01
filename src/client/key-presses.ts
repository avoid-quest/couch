type Claim = (event: Pick<KeyboardEvent, "key" | "timeStamp">) => boolean;

export function keyPresses() {
  const claims = new Set<Claim>();
  const taken = new Set<string>();
  const claim = (handler: Claim) => {
    claims.add(handler);
    return () => void claims.delete(handler);
  };
  const takes = (
    event: Pick<KeyboardEvent, "type" | "key" | "repeat" | "timeStamp">
  ) => {
    if (event.type === "keyup") return taken.delete(event.key);
    if (event.repeat) return taken.has(event.key);
    taken.delete(event.key);
    let claimed = false;
    for (const handler of claims) claimed = handler(event) || claimed;
    if (claimed) taken.add(event.key);
    return claimed;
  };
  return { claim, takes };
}

const presses = keyPresses();

export const claimKeyPresses = presses.claim;

export function listenForKeyPresses() {
  const listener = (event: KeyboardEvent) => {
    if (!event.isTrusted || !presses.takes(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener("keydown", listener, true);
  window.addEventListener("keyup", listener, true);
}
