import { expect, mock, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { QueueEntry } from "../src/shared/protocol";

// The panel stays open while what plays goes on to the next song. Only its requests and its line are looked at here.
type Add = {
  mutationFn: (target: { path: string; name: string; body: object }) => Promise<unknown>;
  onSuccess: (answer: unknown, target: { path: string; name: string; body: object }) => unknown;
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
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
}));
void mock.module("../src/client/components/ToolPanel", () => ({ ToolPanel: () => null }));
const song = (id: string): QueueEntry => ({ id, title: id, source: `web:https://e.com/${id}` });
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
  apiSend: async (_: unknown, path: string, body: unknown) => sent.push([path, body]),
}));
const session = await import("../src/client/session/session-context");
void mock.module("../src/client/session/session-context", () => ({
  ...session,
  useOptionalSessionGate: () => ({
    offerUndo: (text: string, undo: () => unknown, about: { title: string }) => {
      said.push([text, about.title]);
      takeBack = undo;
    },
  }),
}));
const { AddToList } = await import("../src/client/sections/now/AddToList");

test("a list gets the song it was opened for, also once the next one plays", async () => {
  const entry = current;
  current = song("Shida");
  renderToStaticMarkup(createElement(AddToList, { place: { current: null }, entry, onClose() {} }));
  const target = {
    path: "/api/playlists",
    name: "Evening",
    body: { name: "Evening" },
    isNew: true,
  };
  await add!.mutationFn(target);
  await add!.onSuccess({ playlist: { id: "list", revision: 1, entries: [entry] } }, target);
  expect(sent).toEqual([["/api/playlists", { name: "Evening", entryId: "Pelota" }]]);
  expect(said).toEqual([["Added to Evening", "Pelota"]]);

  // Undo of a new list takes it out of Saved.
  await takeBack();
  expect(sent.at(-1)).toMatchObject([
    "/api/saved/remove",
    { items: [{ kind: "list", id: "list", revision: 1 }] },
  ]);
});
