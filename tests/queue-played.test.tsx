import { expect, spyOn, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { useQueuePlayed } from "../src/client/sections/saved/queue-played";
import { SessionGateContext } from "../src/client/session/gate-context";
import type { ClientSessionState } from "../src/client/session/session";
import type { SessionGateValue } from "../src/client/session/session-context";
import { currentLine } from "../src/client/toasts";
import type { HistoryItem } from "../src/shared/viewing";
import { present, standIn, fetching, jsonIn, sentIn } from "./values.fixture";

const session = standIn<SessionGateValue>({
  state: standIn<ClientSessionState>({
    activeProfile: { id: "house", name: "House" },
  }),
  queue: (work) => work(),
});

const refused = async (press: () => void) => {
  const before = currentLine()?.id;
  press();
  while (currentLine()?.id === before) await Bun.sleep(1);
};
test("Try again after a refused Play next puts the item next, not last", async () => {
  const asked: (string | undefined)[] = [];
  const core = spyOn(globalThis, "fetch").mockImplementation(
    fetching((_input: string, init: RequestInit = {}) =>
      Promise.try(() => {
        asked.push(jsonIn<{ placement?: string }>(sentIn(init)).placement);
        return Response.json(
          { error: "Up next is full (500). Remove some first." },
          { status: 409 }
        );
      })
    )
  );
  let queue!: ReturnType<typeof useQueuePlayed>;
  function Screen() {
    queue = useQueuePlayed({ origin: "http://couch", token: "test" });
    return null;
  }
  renderToStaticMarkup(
    <SessionGateContext value={session}>
      <Screen />
    </SessionGateContext>
  );
  await refused(() =>
    queue(standIn<HistoryItem>({ mediaId: "film", title: "Film" }), "next")
  );
  await refused(() => present(present(currentLine()).action).run());
  expect(asked).toEqual(["next", "next"]);
  core.mockRestore();
});
