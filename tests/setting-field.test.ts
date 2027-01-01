import { expect, test } from "bun:test";

import { settingField } from "../src/server/devices";

test("settingField reads a buffered body after the client aborts", async () => {
  const request = new Request("http://couch.local/api/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Living room" }),
    signal: AbortSignal.abort(),
  });
  expect(await settingField(request, "name")).toBe("Living room");
});
