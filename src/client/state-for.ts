import { useCallback, useState, type SetStateAction } from "react";

const isUpdate = <T>(next: SetStateAction<T>): next is (previous: T) => T =>
  typeof next === "function";

export function useStateFor<T>(
  key: string | number | boolean | null | undefined,
  first: (before?: T) => T
) {
  const [held, setHeld] = useState(() => ({ key, value: first() }));
  let { value } = held;
  if (!Object.is(held.key, key)) {
    value = first(value);
    setHeld({ key, value });
  }
  const setValue = useCallback(
    (next: SetStateAction<T>) =>
      setHeld((now) => ({
        key: now.key,
        value: isUpdate(next) ? next(now.value) : next,
      })),
    []
  );
  return [value, setValue] as const;
}
