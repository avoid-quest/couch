import { afterEach, expect, test } from "bun:test";

import {
  focusManager,
  MutationObserver,
  onlineManager,
  QueryObserver,
} from "@tanstack/react-query";

import { createQueries, outdate } from "../src/client/session/queries";

afterEach(() => {
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});

test("a page out of sight reads what changed once it's looked at, and nothing else", async () => {
  const client = createQueries(),
    read = { radio: 0, progress: 0 };
  client.mount();
  const stop = (["radio", "progress"] as const).map((domain) =>
    new QueryObserver(client, {
      queryKey: [domain, "list"],
      queryFn: () => ++read[domain],
    }).subscribe(() => {})
  );
  const settled = () => Bun.sleep(5);
  await settled();
  expect(read).toEqual({ radio: 1, progress: 1 });
  outdate(client, "radio");
  await settled();
  expect(read).toEqual({ radio: 2, progress: 1 });
  focusManager.setFocused(false);
  outdate(client, "radio");
  outdate(client, "radio");
  await settled();
  expect(read).toEqual({ radio: 2, progress: 1 });
  focusManager.setFocused(true);
  await settled();
  expect(read).toEqual({ radio: 3, progress: 1 });
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await settled();
  expect(read).toEqual({ radio: 3, progress: 1 });
  for (const end of stop) end();
  client.unmount();
});

test("what somebody presses, such as Stop sharing, is done without Wi-Fi too", async () => {
  const client = createQueries();
  client.mount();
  onlineManager.setOnline(false);
  let isStopped = false;
  void new MutationObserver(client, {
    mutationFn: () => {
      isStopped = true;
      return Promise.resolve();
    },
  }).mutate();
  await Bun.sleep(5);
  expect(isStopped).toBe(true);
  client.unmount();
});
