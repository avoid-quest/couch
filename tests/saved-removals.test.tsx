import { afterEach, expect, spyOn, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { useRemovals } from "../src/client/sections/saved/removals";
import { SessionGateContext } from "../src/client/session/gate-context";
import type { SessionGateValue } from "../src/client/session/session-context";
import { undoPress } from "../src/client/session/what-failed";
import {
  close,
  currentLine,
  undoable,
  type UndoLimits,
} from "../src/client/toasts";
import { createSaved } from "../src/server/saved";
import type { ForLaterItem } from "../src/shared/for-later";
import { standIn, fetching } from "./values.fixture";

const session = standIn<SessionGateValue>({
  offerUndo: (text, undo, limits: UndoLimits = {}) =>
    undoable(
      text,
      undoPress(undo, () => true, limits.repeats),
      limits
    ),
});

const network = spyOn(globalThis, "fetch");
afterEach(() => {
  network.mockReset();
  close();
});

const none = () => undefined;
const laterItem = (id: string): ForLaterItem => ({ id, title: id });
function page(ids: string[]) {
  let kept = ids;
  let loses: "request" | "answer" | undefined;
  const saved = createSaved({
    databasePath: ":memory:",
    onMove: () => {},
    takes: {
      later(asked) {
        const before = kept;
        kept = kept.filter((id) => !asked.some((item) => item.id === id));
        const count = before.length - kept.length;
        return count
          ? { count, putBack: () => void (kept = before) }
          : undefined;
      },
      provider: none,
      radio: none,
      list: none,
      played: none,
      continue: none,
    },
  });
  network.mockImplementation(
    fetching(async (input: string, init?: RequestInit) => {
      const lost = loses;
      loses = undefined;
      if (lost === "request") throw new TypeError("Failed to fetch");
      const answer = await saved.handle(new Request(input, init));
      if (lost === "answer") throw new TypeError("Failed to fetch");
      return answer;
    })
  );
  let removals!: ReturnType<typeof useRemovals>;
  function Screen() {
    removals = useRemovals({ origin: "http://couch.test", token: "test" });
    return null;
  }
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <SessionGateContext value={session}>
        <Screen />
      </SessionGateContext>
    </QueryClientProvider>
  );
  return {
    kept: () => kept,
    lose: (what: "request" | "answer") => void (loses = what),
    remove: (...chosen: string[]) =>
      removals.fromSaved(
        chosen.map((id) => ({ key: id, kind: "later", item: laterItem(id) }))
      ),
    press: async (label: string) => {
      const line = currentLine();
      expect(line?.action?.label).toBe(label);
      close();
      line?.action?.run();
      await answered();
    },
  };
}
const answered = async () => {
  let asked = 0;
  while (asked < network.mock.results.length) {
    asked = network.mock.results.length;
    await Promise.allSettled(network.mock.results.map(({ value }) => value));
    await Bun.sleep(5);
  }
};
const line = () => {
  const { text, action } = currentLine() ?? {};
  return { text, button: action?.label };
};

test.each(["request", "answer"] as const)(
  "an Undo whose %s got lost brings everything back at Try again",
  async (lost) => {
    const couch = page(["a", "b", "c", "d"]);
    expect(await couch.remove("a", "b", "c")).toBe(true);
    expect(couch.kept()).toEqual(["d"]);
    couch.lose(lost);
    await couch.press("Undo");
    expect(line()).toEqual({ text: "Couldn't undo", button: "Try again" });
    await couch.press("Try again");
    expect(currentLine()).toBeUndefined();
    expect(couch.kept()).toEqual(["a", "b", "c", "d"]);
  }
);

test.each([
  [
    "several things",
    (couch: ReturnType<typeof page>) => couch.remove("a", "b"),
  ],
  ["one", (couch: ReturnType<typeof page>) => couch.remove("a")],
] as const)(
  "after a lost answer to the removal of %s, Try again still leads to Undo",
  async (_what, remove) => {
    const couch = page(["a", "b", "c"]);
    couch.lose("answer");
    expect(await remove(couch)).toBe(false);
    const left = couch.kept();
    expect(left).not.toContain("a");
    expect(line()).toEqual({ text: "Couldn't remove", button: "Try again" });
    await couch.press("Try again");
    expect(couch.kept()).toEqual(left);
    expect(line().button).toBe("Undo");
    await couch.press("Undo");
    expect(couch.kept()).toEqual(["a", "b", "c"]);
  }
);

test("a removal that never reached Couch happens at Try again", async () => {
  const couch = page(["a", "b"]);
  couch.lose("request");
  await couch.remove("a");
  expect(couch.kept()).toEqual(["a", "b"]);
  await couch.press("Try again");
  expect(couch.kept()).toEqual(["b"]);
  expect(line()).toEqual({ text: "Removed", button: "Undo" });
});

test("what Couch refuses for good offers no Try again", async () => {
  const couch = page(["a"]);
  await couch.remove("a");
  network.mockImplementation(() =>
    Promise.resolve(
      Response.json({ error: "It's too late to undo this." }, { status: 410 })
    )
  );
  await couch.press("Undo");
  expect(line()).toEqual({ text: "Couldn't undo", button: undefined });
});
