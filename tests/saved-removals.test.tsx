import { afterEach, expect, mock, spyOn, test } from "bun:test";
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

const station = (id: string, name = id) => ({ id, name, url: `https://${id}/` }) as RadioStation;
const credentials = { origin: "http://couch", token: "test" };

// Core's favorites: a station saved again leads the list, and an order that names one no longer saved is refused.
let favorites: RadioStation[] = [];
/** What someone else does right after the list is read. */
let afterRead: (() => void) | undefined;
const core = spyOn(globalThis, "fetch");
afterEach(() => {
  core.mockReset();
});
function serve(ids: string[]) {
  favorites = ids.map((id) => station(id, `${id}, as saved`));
  core.mockImplementation((async (input: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (init.method === "DELETE")
      favorites = favorites.filter(({ id }) => !input.endsWith(`/${id}`));
    else if (body.station) favorites = [body.station, ...favorites];
    else if (body.order) {
      const order: (RadioStation | undefined)[] = body.order.map((id: string) =>
        favorites.find((item) => item.id === id),
      );
      if (order.includes(undefined))
        return Response.json(
          { error: "Saved stations changed. Try the move again." },
          { status: 400 },
        );
      favorites = order as RadioStation[];
    } else {
      const answer = Response.json({ favorites });
      afterRead?.();
      afterRead = undefined;
      return answer;
    }
    return Response.json({});
  }) as typeof fetch);
}

/** Takes one out as a screen that knows the list does, lets someone else change the list, then presses Undo. */
async function removeAndUndo(id: string, meanwhile = () => {}) {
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
  await removals.fromFavorites({ kind: "radio", item: station(id, "The tile's name") });
  expect(favorites.map((item) => item.id)).not.toContain(id);
  meanwhile();
  await undo!();
  return favorites.map((item) => item.id);
}

test("Undo puts a station taken out of Saved back as it was saved, in its old place", async () => {
  for (const id of ["a", "b", "c"]) {
    serve(["a", "b", "c"]);
    const before = favorites;
    await removeAndUndo(id);
    expect(favorites).toEqual(before);
  }
});

test("Undo keeps what someone else did to the list meanwhile", async () => {
  const change = (ids: string[]) => () => {
    favorites = ids.map((id) => station(id));
  };
  serve(["a", "b", "c", "d"]);
  // Its neighbour went too: it follows the nearest one before it that's still there.
  expect(await removeAndUndo("c", change(["a", "d"]))).toEqual(["a", "c", "d"]);
  serve(["a", "b", "c", "d"]);
  // Another order, and a new station.
  expect(await removeAndUndo("c", change(["new", "d", "b", "a"]))).toEqual([
    "new",
    "d",
    "b",
    "c",
    "a",
  ]);
  serve(["a", "b", "c"]);
  // It led the list, and still comes before the one it came before.
  expect(await removeAndUndo("a", change(["new", "b", "c"]))).toEqual(["new", "a", "b", "c"]);
  serve(["a", "b"]);
  expect(await removeAndUndo("b", change(["new"]))).toEqual(["b", "new"]);
});

test("Undo finds the place again when the list changes while it is put back", async () => {
  serve(["a", "b", "c", "d"]);
  afterRead = () => {
    favorites = favorites.filter(({ id }) => id !== "d");
  };
  expect(await removeAndUndo("c")).toEqual(["a", "b", "c"]);
});
