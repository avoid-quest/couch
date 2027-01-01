export const oneOf =
  <const T>(options: readonly T[]) =>
  (value: unknown): value is T =>
    options.some((option) => option === value);
