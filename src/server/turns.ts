import { setImmediate } from "node:timers/promises";

/**
 * For work that many ask for at the same moment: each call waits for a turn of the event loop of its own. Between two
 * of them Core passes on the sound that waits, or Live stands still for its listeners until all of it is done.
 */
export function createTurns() {
  let turn: Promise<unknown> = Promise.resolve();
  return () => (turn = turn.then(() => setImmediate()));
}
