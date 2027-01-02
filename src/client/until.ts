function sleep(ms: number) {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

export async function until<Found>(
  find: () => Found | undefined,
  everyMs: number
): Promise<Found> {
  let found = find();
  while (found === undefined) {
    // oxlint-disable-next-line no-await-in-loop -- It looks again only once some time has passed.
    await sleep(everyMs);
    found = find();
  }
  return found;
}
