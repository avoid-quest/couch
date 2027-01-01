import "./dom.fixture";
import { expect, test } from "bun:test";

import { createRef } from "react";

import { AddToList } from "../src/client/sections/now/AddToList";
import type { QueueEntry } from "../src/shared/protocol";
import { draw, find, network, press, until, write } from "./drawn.fixture";
import { present } from "./values.fixture";

const song = (id: string): QueueEntry => ({
  id,
  title: id,
  source: `web:https://e.com/${id}`,
});

test("a list gets the song it was opened for, also once the next one plays", async () => {
  const entry = song("Pelota");
  const offered: { text: string; undo: () => Promise<unknown> }[] = [];
  let closed = 0;
  using web = network(({ path }) =>
    path === "/api/playlists"
      ? {
          playlists: [],
          playlist: { id: "list", revision: 1, entries: [entry] },
        }
      : undefined
  );
  await using _page = await draw(
    <AddToList place={createRef()} entry={entry} onClose={() => closed++} />,
    {
      gate: {
        offerUndo: (text, undo) => {
          offered.push({ text, undo });
        },
      },
      shell: { current: song("Shida") },
    }
  );
  await write(await find("textbox", "New list"), "Evening");
  await press(await find("button", "Create"));
  const { text, undo } = await until(() => offered[0], "offer to undo");
  expect(text).toBe("Added to the list");
  expect(closed).toBe(1);
  expect(web.sent()).toEqual([
    ["/api/playlists", { name: "Evening", entryId: "Pelota" }],
  ]);

  await undo();
  expect(present(web.sent().at(-1))).toMatchObject([
    "/api/saved/remove",
    { items: [{ kind: "list", id: "list", revision: 1 }] },
  ]);
});
