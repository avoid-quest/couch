import { expect, spyOn, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { useQueuePlayed } from "../src/client/sections/saved/queue-played";
import { SessionGateContext } from "../src/client/session/gate-context";
import type { ClientSessionState } from "../src/client/session/session";
import type { SessionGateValue } from "../src/client/session/session-context";
import { currentLine } from "../src/client/toasts";
import type { HistoryItem } from "../src/shared/viewing";
import { present, standIn } from "./values.fixture";

const session = standIn<SessionGateValue>({
  state: standIn<ClientSessionState>({
    activeProfile: { id: "house", name: "House" },
  }),
  queue: (work) => work(),
});

test("Try again after a refused Play next puts the item next, not last", async () => {
  const asked: unknown[] = [];
  const core = spyOn(globalThis, "fetch").mockImplementation(((
    _input: string,
    init: RequestInit = {}
  ) =>
    Promise.try(() => {
      asked.push(JSON.parse(String(init.body)).placement);
      return Response.json(
        { error: "Up next is full (500). Remove some first." },
        { status: 409 }
      );
    })) as typeof fetch);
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
  const refused = async (press: () => void) => {
    const before = currentLine()?.id;
    press();
    while (currentLine()?.id === before) await Bun.sleep(1);
  };
  await refused(() =>
    queue({ mediaId: "film", title: "Film" } as HistoryItem, "next")
  );
  await refused(() => present(present(currentLine()).action).run());
  expect(asked).toEqual(["next", "next"]);
  core.mockRestore();
});
