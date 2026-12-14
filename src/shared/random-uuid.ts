import { Hex } from "effect/encoding";

/** A version 4 UUID from `crypto.getRandomValues`, for code without `node:crypto` (T3 `apps/web/src/lib/utils.ts`). */
export function randomUUID(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // The version (4) and variant (10xx) bits, set arithmetically.
  bytes[6] = 0x40 + (bytes[6]! % 0x10);
  bytes[8] = 0x80 + (bytes[8]! % 0x40);
  const hex = Hex.encode(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
