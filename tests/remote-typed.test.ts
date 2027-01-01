import { expect, test } from "bun:test";
import { typedFor, type Typed } from "../src/client/sections/remote/typed";
import type { RemoteTextField } from "../src/shared/remote";

const field = (token: string, kind: RemoteTextField["kind"] = "find") =>
  ({ token, kind, value: "", label: "Search", maxLength: 200, submit: true }) as RemoteTextField;
const typed: Typed = { kind: "find", token: "one", text: "south pa" };

test("a text one was typing survives a lost connection, once, in the same kind of field", () => {
  const lost = { ...typed, token: null };
  // The TV has no field yet.
  expect(typedFor(lost, null)).toEqual(lost);
  expect(typedFor(lost, field("two"))).toEqual({ ...typed, token: "two" });
  expect(typedFor(lost, field("two", "device-name"))).toBeNull();
});

test("another field chosen on the TV starts with what it holds", () => {
  expect(typedFor(typed, field("one"))).toEqual(typed);
  expect(typedFor(typed, field("two"))).toBeNull();
});
