import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { undoPress } from "../src/client/session/what-failed";
import { close, currentLine, undoable, type About, type UndoLimits } from "../src/client/toasts";
import { createSaved } from "../src/server/saved";
import type { ForLaterItem } from "../src/shared/for-later";

const context = await import("../src/client/session/session-context");
await mock.module("../src/client/session/session-context", () => ({
  ...context,
  useOptionalSessionGate: () => ({
    offerUndo: (
      text: string,
      undo: () => Promise<unknown>,
      about?: About,
      limits: UndoLimits = {},
    ) =>
      undoable(
        text,
        undoPress(undo, () => true, about, limits.repeats),
        about,
        limits,
      ),
  }),
}));
const { useRemovals } = await import("../src/client/sections/saved/removals");

const network = spyOn(globalThis, "fetch");
afterEach(() => {
  network.mockReset();
  close();
});

/** A page on a Core that holds `ids` in For later; `loses` says what gets lost on the way there or back, once each. */
function page(ids: string[]) {
  let kept = ids;
  let loses: "request" | "answer" | undefined;
  const none = () => undefined;
  const saved = createSaved({
    databasePath: ":memory:",
    onMove: () => {},
    takes: {
      later(asked) {
        const before = kept;
        kept = kept.filter((id) => !asked.some((item) => item.id === id));
        const count = before.length - kept.length;
        return count ? { count, putBack: () => void (kept = before) } : undefined;
      },
      provider: none,
      radio: none,
      list: none,
      played: none,
      continue: none,
    },
  });
  network.mockImplementation((async (input: string, init?: RequestInit) => {
    const lost = loses;
    loses = undefined;
    if (lost === "request") throw new TypeError("Failed to fetch");
    const answer = await saved.handle(new Request(input, init));
    if (lost === "answer") throw new TypeError("Failed to fetch");
    return answer;
  }) as typeof fetch);
  let removals!: ReturnType<typeof useRemovals>;
  function Screen() {
    removals = useRemovals({ origin: "http://couch.test", token: "test" });
    return null;
  }
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <Screen />
    </QueryClientProvider>,
  );
  const item = (id: string): ForLaterItem => ({ id, title: id });
  return {
    kept: () => kept,
    lose: (what: "request" | "answer") => void (loses = what),
    remove: (...chosen: string[]) =>
      removals.fromSaved(
        chosen.map((id) => ({ key: id, kind: "later", item: item(id) })),
        { title: `${chosen.length} items` },
      ),
    removeOne: (id: string) => removals.fromSaved([{ kind: "later", item: item(id) }], item(id)),
    /** Presses what the line offers, and waits for what comes of it. */
    press: async (label: string) => {
      const line = currentLine();
      expect(line?.action?.label).toBe(label);
      close();
      line?.action?.run();
      await Bun.sleep(5);
    },
  };
}
const line = () => {
  const { text, action } = currentLine() ?? {};
  return { text, button: action?.label };
};

for (const lost of ["request", "answer"] as const)
  test(`an Undo whose ${lost} got lost brings everything back at Try again`, async () => {
    const couch = page(["a", "b", "c", "d"]);
    expect(await couch.remove("a", "b", "c")).toBe(true);
    expect(couch.kept()).toEqual(["d"]);
    couch.lose(lost);
    await couch.press("Undo");
    expect(line()).toEqual({ text: "Couldn't undo", button: "Try again" });
    await couch.press("Try again");
    expect(currentLine()).toBeUndefined();
    expect(couch.kept()).toEqual(["a", "b", "c", "d"]);
  });

for (const [what, remove] of [
  ["several things", (couch: ReturnType<typeof page>) => couch.remove("a", "b")],
  ["one", (couch: ReturnType<typeof page>) => couch.removeOne("a")],
] as const)
  test(`after a lost answer to the removal of ${what}, Try again still leads to Undo`, async () => {
    const couch = page(["a", "b", "c"]);
    couch.lose("answer");
    expect(await remove(couch)).toBe(false);
    const left = couch.kept();
    expect(left).not.toContain("a");
    expect(line()).toEqual({ text: "Couldn't remove", button: "Try again" });
    await couch.press("Try again");
    // Nothing went a second time.
    expect(couch.kept()).toEqual(left);
    expect(line().button).toBe("Undo");
    await couch.press("Undo");
    expect(couch.kept()).toEqual(["a", "b", "c"]);
  });

test("a removal that never reached Couch happens at Try again", async () => {
  const couch = page(["a", "b"]);
  couch.lose("request");
  await couch.remove("a");
  expect(couch.kept()).toEqual(["a", "b"]);
  await couch.press("Try again");
  expect(couch.kept()).toEqual(["b"]);
  expect(line()).toEqual({ text: "Removed from Saved", button: "Undo" });
});

test("what Couch refuses for good offers no Try again", async () => {
  const couch = page(["a"]);
  await couch.remove("a");
  network.mockImplementation((async () =>
    Response.json({ error: "It's too late to undo this." }, { status: 410 })) as typeof fetch);
  await couch.press("Undo");
  expect(line()).toEqual({ text: "Couldn't undo", button: undefined });
});
