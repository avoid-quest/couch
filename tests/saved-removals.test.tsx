import { expect, mock, spyOn, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { RadioStation } from "../src/shared/radio";

let undo: (() => Promise<void>) | undefined;
const context = await import("../src/client/session/session-context");
await mock.module("../src/client/session/session-context", () => ({
  ...context,
  useOptionalSessionGate: () => ({
    offerUndo: (_text: string, run: () => Promise<void>) => {
      undo = run;
    },
  }),
}));
const { useRemovals } = await import("../src/client/sections/saved/removals");
const { radioFavoritesListQuery } = await import("../src/client/api/radio");

test("Undo puts a station taken out of Saved back as it was saved, between the same two", async () => {
  const station = (id: string, name = id) => ({ id, name, url: `https://${id}/` }) as RadioStation;
  let favorites = [station("first"), station("middle", "Its saved name"), station("last")];
  const before = favorites;
  // Core's favorites, where a station saved again leads the list.
  const core = spyOn(globalThis, "fetch").mockImplementation((async (
    input: string,
    init: RequestInit,
  ) => {
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (init.method === "DELETE")
      favorites = favorites.filter(({ id }) => !input.endsWith(`/${id}`));
    else if (body.station) favorites = [body.station, ...favorites];
    else if (body.order)
      favorites = body.order.map((id: string) => favorites.find((item) => item.id === id)!);
    return Response.json({});
  }) as typeof fetch);
  const credentials = { origin: "http://couch", token: "test" };
  const client = new QueryClient();
  client.setQueryData(radioFavoritesListQuery(credentials).queryKey, { favorites });
  let removals!: ReturnType<typeof useRemovals>;
  function Screen() {
    removals = useRemovals(credentials);
    return null;
  }
  renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Screen />
    </QueryClientProvider>,
  );
  try {
    await removals.fromFavorites({ kind: "radio", item: station("middle", "The tile's name") });
    expect(favorites.map(({ id }) => id)).toEqual(["first", "last"]);
    await undo?.();
    expect(favorites).toEqual(before);
  } finally {
    core.mockRestore();
  }
});
