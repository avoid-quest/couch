import { setImmediate } from "node:timers/promises";

export function createTurns() {
  let turn: Promise<unknown> = Promise.resolve();
  return () => (turn = turn.then(() => setImmediate()));
}
