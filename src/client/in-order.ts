export async function inOrder<Step>(
  steps: readonly Step[],
  take: (step: Step) => Promise<unknown>
) {
  for (const step of steps)
    // oxlint-disable-next-line no-await-in-loop -- Each step waits for the one before it, and none follows one that was refused.
    if ((await take(step)) === false) return false;
  return true;
}
