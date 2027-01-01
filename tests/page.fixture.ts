export function present<Value>(value: Value): NonNullable<Value> {
  if (value === null || value === undefined) throw new Error("It isn't there");
  return value;
}

export function wait(milliseconds: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, milliseconds);
  return promise;
}
