export function present<Value>(value: Value, what: string): NonNullable<Value> {
  if (value === null || value === undefined)
    throw new Error(`${what} is missing.`);
  return value;
}
