import "./dom.fixture";
import { expect, test } from "bun:test";

import { createRef } from "react";

import { AddToList } from "../src/client/sections/now/AddToList";
import type { QueueEntry } from "../src/shared/protocol";
import { draw, find, network, press, until, write } from "./drawn.fixture";

const song = (id: string): QueueEntry => ({
  id,
  title: id,
  source: `web:https://e.com/${id}`,
});

test("a list gets the song it was opened for, also once the next one plays", async () => {
  const entry = song("Pelota");
  const offered: { text: string; undo: () => Promise<unknown> }[] = [];
  let closed = 0;
  using web = network({
    "POST /api/playlists": () => ({
      playlist: {
        id: "list",
        name: "Evening",
        revision: 1,
        updatedAt: 1,
        source: null,
        entries: [entry],
      },
    }),
    "POST /api/saved/remove": () => ({ removed: 1 }),
  });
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
  const { undo } = await until(() => offered[0], "offer to undo");
  expect(offered.map(({ text }) => text)).toEqual(["Added to the list"]);
  expect(closed).toBe(1);
  expect(web.sent("POST /api/playlists")).toEqual([
    { name: "Evening", entryId: "Pelota" },
  ]);

  await undo();
  expect(web.sent("POST /api/saved/remove")).toMatchObject([
    { items: [{ kind: "list", id: "list", revision: 1 }] },
  ]);
});
