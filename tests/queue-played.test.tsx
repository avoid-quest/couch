import { expect, mock, spyOn, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import type { HistoryItem } from "../src/shared/viewing";

const context = await import("../src/client/session/session-context");
await mock.module("../src/client/session/session-context", () => ({
  ...context,
  useOptionalSessionGate: () => ({
    state: { activeProfile: { id: "house" } },
    queue: (work: () => Promise<unknown>) => work(),
  }),
}));
const { useQueuePlayed } =
  await import("../src/client/sections/saved/queue-played");
const { currentLine } = await import("../src/client/toasts");

test("Try again after a refused Play next puts the item next, not last", async () => {
  const asked: unknown[] = [];
  const core = spyOn(globalThis, "fetch").mockImplementation((async (
    _input: string,
    init: RequestInit = {}
  ) => {
    asked.push(JSON.parse(String(init.body)).placement);
    return Response.json(
      { error: "Up next is full (500). Remove some first." },
      { status: 409 }
    );
  }) as typeof fetch);
  let queue!: ReturnType<typeof useQueuePlayed>;
  function Screen() {
    queue = useQueuePlayed({ origin: "http://couch", token: "test" });
    return null;
  }
  renderToStaticMarkup(<Screen />);
  const refused = async (press: () => void) => {
    const before = currentLine()?.id;
    press();
    while (currentLine()?.id === before)
      await new Promise((resolve) => setTimeout(resolve, 1));
  };
  await refused(() =>
    queue({ mediaId: "film", title: "Film" } as HistoryItem, "next")
  );
  await refused(() => currentLine()!.action!.run());
  expect(asked).toEqual(["next", "next"]);
  core.mockRestore();
});
