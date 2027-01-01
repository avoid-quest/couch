import { expect, mock, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { Target } from "../src/client/sections/now/AddToList";
import type { QueueEntry } from "../src/shared/protocol";
import { present } from "./values.fixture";

type Add = {
  mutationFn: (target: Target) => Promise<unknown>;
  onSuccess: (answer: unknown, target: Target) => unknown;
};
let add: Add | undefined;
const query = await import("@tanstack/react-query");
void mock.module("@tanstack/react-query", () => ({
  ...query,
  useMutation: (options: Add) => {
    add = options;
    return { isPending: false, reset() {} };
  },
  useQuery: () => ({ data: { playlists: [] } }),
  useQueryClient: () => ({ invalidateQueries: () => Promise.resolve() }),
}));
void mock.module("../src/client/components/ToolPanel", () => ({
  ToolPanel: () => null,
}));
const song = (id: string): QueueEntry => ({
  id,
  title: id,
  source: `web:https://e.com/${id}`,
});
let current = song("Pelota");
void mock.module("../src/client/sections/now/usePlaying", () => ({
  usePlaying: () => ({ credentials: {}, connected: true, current }),
}));
let takeBack = (): unknown => undefined;
const sent: unknown[] = [],
  said: unknown[] = [];
const client = await import("../src/client/api/client");
void mock.module("../src/client/api/client", () => ({
  ...client,
  apiSend: (_: unknown, path: string, body: unknown) =>
    Promise.resolve(sent.push([path, body])),
}));
const session = await import("../src/client/session/session-context");
void mock.module("../src/client/session/session-context", () => ({
  ...session,
  useOptionalSessionGate: () => ({
    offerUndo: (text: string, undo: () => unknown) => {
      said.push(text);
      takeBack = undo;
    },
  }),
}));
const { AddToList } = await import("../src/client/sections/now/AddToList");

test("a list gets the song it was opened for, also once the next one plays", async () => {
  const entry = current;
  current = song("Shida");
  renderToStaticMarkup(
    createElement(AddToList, { place: { current: null }, entry, onClose() {} })
  );
  const target = {
    path: "/api/playlists",
    body: { name: "Evening" },
    isNew: true,
  };
  await present(add).mutationFn(target);
  await present(add).onSuccess(
    { playlist: { id: "list", revision: 1, entries: [entry] } },
    target
  );
  expect(sent).toEqual([
    ["/api/playlists", { name: "Evening", entryId: "Pelota" }],
  ]);
  expect(said).toEqual(["Added to the list"]);

  await takeBack();
  expect(sent.at(-1)).toMatchObject([
    "/api/saved/remove",
    { items: [{ kind: "list", id: "list", revision: 1 }] },
  ]);
});
