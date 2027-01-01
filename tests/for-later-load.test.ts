import { expect, test } from "bun:test";

import { Predicate } from "effect";

import { createForLater } from "../src/server/for-later";

function savedId(answer: unknown) {
  const item = Predicate.isObject(answer) ? answer.item : undefined;
  if (Predicate.isObject(item) && typeof item.id === "string") return item.id;
  throw new Error("Nothing was saved.");
}

test("something in Saved plays, or waits in Up next, and stays saved", async () => {
  const queued: unknown[] = [];
  const saved = createForLater({
    databasePath: ":memory:",
    onChange: () => undefined,
    lookup: () => Promise.reject(new Error("Nothing is queued.")),
    prepare: () => Promise.resolve(),
    reservePlay: () => 7,
    enqueue: ({ title, source }, intent, _authorize, _playedBy, placement) =>
      void queued.push([title, source, intent, placement]),
  });
  const ask = async (path: string, body?: object) => {
    const response = await saved.handle(
      new Request(`http://couch/api/for-later${path}`, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
    );
    const answer: unknown = await response.json();
    return { status: response.status, answer };
  };
  const url = "https://soundcloud.com/artist/pelota";
  const kept = await ask("", {
    reference: { kind: "web", url, title: "Pelota" },
  });
  const id = savedId(kept.answer);
  const load = async (mode: string, item = id) => {
    const { status } = await ask(`/${item}/load`, { mode });
    return status;
  };
  expect([
    await load("play"),
    await load("append"),
    await load("next"),
  ]).toEqual([200, 200, 200]);
  expect(queued).toEqual([
    ["Pelota", `web:${url}`, 7, undefined],
    ["Pelota", `web:${url}`, undefined, undefined],
    ["Pelota", `web:${url}`, undefined, "next"],
  ]);
  expect(await load("loud")).toBe(400);
  expect(await load("play", "gone")).toBe(404);
  const { answer } = await ask("");
  expect(answer).toMatchObject({ items: [{ id }] });
  saved.close();
});
