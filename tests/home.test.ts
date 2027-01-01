import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ownHome, ownHomeMoved } from "../src/client/api/own-home";
import { createHome } from "../src/server/home";
import { openDatabase } from "../src/server/sqlite";
import {
  above,
  changeRows,
  defaultHomeRows,
  undoOf,
  type HomeChange,
  type HomeRow,
} from "../src/shared/home";
import { bodyOf, present, statusOf } from "./values.fixture";

const blob = {
  id: "https://www.raiplay.it/programmi/blob",
  name: "Blob",
  shown: true,
} as const;
const kexp = {
  id: "https://www.youtube.com/@kexp",
  name: "KEXP",
  shown: true,
} as const;
const hidden = (rows: HomeRow[], ...ids: string[]) =>
  rows.map((row) => (ids.includes(row.id) ? { ...row, shown: false } : row));
const ids = (rows: HomeRow[]) => rows.map((row) => row.id);
const shownIn = (rows: HomeRow[], id: string) =>
  rows.find((row) => row.id === id)?.shown;

function house() {
  const home = createHome({ databasePath: ":memory:", onChange: () => {} });
  const ask = async (path: string, body?: unknown, pairedAt = 0) => {
    const answer = await home.handle(
      new Request(`http://couch.test${path}`, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      }),
      undefined,
      pairedAt
    );
    const { rows = [] } = await bodyOf<{ rows?: HomeRow[] }>(answer);
    return { status: answer.status, rows };
  };
  return {
    rows: async () => {
      const { rows } = await ask("/api/home");
      return rows;
    },
    change: (...changes: HomeChange[]) => ask("/api/home", { changes }),
    bring: (rows: HomeRow[], arranged = true, pairedAt = 0) =>
      ask("/api/home/bring", { home: { rows, arranged } }, pairedAt),
    ask,
    close: () => home.close(),
  };
}
const later = Date.UTC(2100, 0, 1);

test("the first arranged Home gives the house its order, and every show anybody added comes along", async () => {
  const home = house();
  const phone = defaultHomeRows.toReversed().toSpliced(2, 0, blob);
  const laptop = [
    present(defaultHomeRows[0]),
    kexp,
    ...defaultHomeRows.slice(1),
  ];
  await home.bring(defaultHomeRows, false);
  await home.bring(phone);
  await home.bring(laptop);
  expect(ids(await home.rows())).toEqual(
    ids(phone.flatMap((row) => (row.id === "continue" ? [row, kexp] : [row])))
  );
  home.close();
});

test.each([
  ["before", 0, 1],
  ["after", 1, 0],
] as const)(
  "nobody misses a row they had, when who hid it comes %s who showed it",
  async (_order, first, second) => {
    const home = house();
    const devices = [
      () => home.bring(hidden(defaultHomeRows, "radio", "twitch")),
      () => home.bring(hidden(defaultHomeRows, "twitch"), false),
    ];
    await present(devices[first])();
    await present(devices[second])();
    const rows = await home.rows();
    expect([shownIn(rows, "radio"), shownIn(rows, "twitch")]).toEqual([
      true,
      false,
    ]);
    home.close();
  }
);

test("a device paired since, which had no Home of its own, brings nothing back", async () => {
  const home = house();
  await home.bring(hidden(defaultHomeRows, "radio"));
  await home.bring(defaultHomeRows, false, later);
  expect(shownIn(await home.rows(), "radio")).toBe(false);
  home.close();
});

test("once the house edited its Home, a late device adds its shows and changes nothing else", async () => {
  const home = house();
  await home.bring(defaultHomeRows, false);
  await home.change({ id: "radio", shown: false }, { remove: "twitch" });
  await home.bring([kexp, ...defaultHomeRows]);
  const rows = await home.rows();
  expect(rows[0]).toEqual(kexp);
  expect(shownIn(rows, "radio")).toBe(false);
  expect(ids(rows)).not.toContain("twitch");
  home.close();
});

test("a show the house removed doesn't come back with a device that still had it", async () => {
  const home = house();
  await home.bring([...defaultHomeRows, blob]);
  await home.change({ remove: blob.id });
  await home.bring([kexp, blob, ...defaultHomeRows]);
  expect(ids(await home.rows())).toEqual([kexp.id, ...ids(defaultHomeRows)]);
  await home.change({ add: blob, after: ["continue"] });
  expect(ids(await home.rows()).slice(1, 3)).toEqual(["continue", blob.id]);
  home.close();
});

test("a show the house hid, named or moved says how it wants its Home: the next device changes nothing of it", async () => {
  for (const [change, expected] of [
    [
      { id: blob.id, shown: false },
      { ...blob, shown: false },
    ],
    [
      { id: blob.id, name: "Il Blob" },
      { ...blob, name: "Il Blob" },
    ],
    [{ id: blob.id, after: ["sources"] }, blob],
  ] as const satisfies [HomeChange, HomeRow][]) {
    const home = house();
    await home.bring([blob, ...defaultHomeRows], false);
    await home.change(change);
    const before = await home.rows();
    await home.bring([blob, ...defaultHomeRows].toReversed(), true);
    expect(await home.rows()).toEqual(before);
    expect(before.find((row) => row.id === blob.id)).toEqual(expected);
    home.close();
  }
});

test("a show whose adding was undone comes with a device that has it, unless the house had removed it before", async () => {
  const home = house();
  await home.bring(defaultHomeRows, false);
  const added: HomeChange[] = [{ add: blob, after: ["continue"] }];
  const undo = undoOf(await home.rows(), added);
  await home.change(...added);
  await home.change(...undo);
  expect(ids(await home.rows())).not.toContain(blob.id);
  await home.bring([blob, ...defaultHomeRows]);
  expect(ids(await home.rows())).toContain(blob.id);
  await home.change({ remove: blob.id });
  await home.change(...added);
  await home.change(...undo);
  await home.bring([blob, ...defaultHomeRows]);
  expect(ids(await home.rows())).not.toContain(blob.id);
  home.close();
});

test("two people who edit at once each keep what they did, also to one row", async () => {
  const home = house();
  await home.change({ add: blob, after: ["continue"] });
  await home.change(
    { id: blob.id, name: "Il Blob" },
    { id: "sources", after: [] }
  );
  await home.change({ id: blob.id, shown: false }, { remove: "twitch" });
  await home.change({ id: "twitch", shown: true }, { id: "twitch", after: [] });
  const rows = await home.rows();
  expect(rows.slice(0, 3)).toEqual([
    { id: "sources", shown: true },
    { id: "continue", shown: true },
    { id: blob.id, name: "Il Blob", shown: false },
  ]);
  expect(ids(rows)).not.toContain("twitch");
  home.close();
});

const after = (rows: HomeRow[], changes: readonly HomeChange[]) => {
  let changed = rows;
  for (const change of changes) changed = changeRows(changed, change);
  return changed;
};
const undone = (start: HomeRow[], mine: HomeChange[], theirs: HomeChange[]) =>
  after(start, [...mine, ...theirs, ...undoOf(start, mine)]);
const start: HomeRow[] = [
  { id: "continue", shown: true },
  blob,
  ...defaultHomeRows.slice(1),
];

test.each([
  ["a row that was named", [{ id: blob.id, name: "Il Blob" }]],
  ["one that was hidden", [{ id: "radio", shown: false }]],
  ["one that was moved", [{ id: "sources", after: [] }]],
  ["one that was removed", [{ remove: blob.id }]],
  ["one that was added", [{ add: kexp, after: ["continue"] }]],
  [
    "everything Reset changed",
    [
      { id: "upNext", shown: true },
      { order: ids(defaultHomeRows).toReversed() },
    ],
  ],
] as const satisfies [string, HomeChange[]][])(
  "Undo puts back %s, and what others did meanwhile stays",
  (_what, mine) => {
    expect(undone(start, [...mine], [])).toEqual(start);
    const theirs: HomeChange[] = [
      { id: "twitch", shown: false },
      { id: "raiplay", shown: false },
      { remove: "animesaturn" },
    ];
    expect(undone(start, [...mine], theirs)).toEqual(after(start, theirs));
  }
);

test("Undo leaves alone what somebody changed again since", () => {
  const named: HomeChange[] = [{ id: blob.id, name: "Il Blob" }];
  const again: HomeChange[] = [{ id: blob.id, name: "Blob, ogni sera" }];
  expect(undone(start, named, again)).toEqual(after(start, again));
  const hid: HomeChange[] = [{ id: blob.id, shown: false }];
  expect(undone(start, named, hid)).toEqual(after(start, hid));
});

test("Undo of a move or of Reset leaves a row where somebody else put it since", () => {
  const moved: HomeChange[] = [{ id: "sources", after: [] }];
  const elsewhere: HomeChange[] = [{ id: "sources", after: ["radio"] }];
  expect(undone(start, moved, elsewhere)).toEqual(after(start, elsewhere));
  const under: HomeChange[] = [{ add: kexp, after: ["sources"] }];
  expect(
    ids(undone(start, moved, under)).filter((id) => id !== kexp.id)
  ).toEqual(ids(start));

  const reset: HomeChange[] = [{ order: ids(start).toReversed() }];
  const rows = ids(undone(start, reset, [{ id: "twitch", after: [] }]));
  expect(rows[0]).toBe("twitch");
  expect(rows.filter((id) => id !== "twitch")).toEqual(
    ids(start).filter((id) => id !== "twitch")
  );
});

test("a row goes back under the nearest one that is left of those it stood under", () => {
  const moved: HomeChange[] = [{ id: "radio", after: [] }];
  expect(above(start, "radio").slice(0, 3)).toEqual([
    "upNext",
    "recent",
    "later",
  ]);
  const rows = ids(
    undone(start, moved, [{ remove: "upNext" }, { remove: "recent" }])
  );
  expect(rows[rows.indexOf("radio") - 1]).toBe("later");
});

test("Core refuses what isn't a row", async () => {
  const home = house();
  for (const change of [
    { add: { id: "nothing", shown: true }, after: [] },
    {
      add: { id: "https://example.com/", shown: true, name: "Elsewhere" },
      after: [],
    },
    { add: { ...blob, id: `${blob.id}#part` }, after: [] },
    { add: { ...blob, name: " " }, after: [] },
    { add: blob, after: 3 },
    { id: "radio", name: "Mine" },
    { id: "radio" },
    { order: "radio" },
    null,
  ])
    expect(await statusOf(home.ask("/api/home", { changes: [change] }))).toBe(
      400
    );
  expect(await home.rows()).toEqual(defaultHomeRows);
  home.close();
});

test("a browser brings the Home it had, whatever is left of it, and only once", () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
  expect(ownHome(storage)).toEqual({ rows: defaultHomeRows, arranged: false });
  for (const broken of ["null", "{}", "bad"]) {
    store.set("couch.home-rows", broken);
    expect(ownHome(storage)?.rows).toEqual(defaultHomeRows);
  }
  store.set(
    "couch.home-rows",
    JSON.stringify([
      { id: "radio", shown: false },
      { id: "radio", shown: true },
      { id: "old", shown: true },
      blob,
    ])
  );
  const own = ownHome(storage);
  expect(own).toEqual({
    rows: [{ id: "radio", shown: false }, blob],
    arranged: true,
  });
  ownHomeMoved(storage);
  expect(ownHome(storage)).toBeUndefined();
});

test("New stands under Continue also for somebody who had arranged their Home before", async () => {
  const home = house();
  const [first, ...rest] = defaultHomeRows.filter(({ id }) => id !== "new");
  const before = [...(first ? [first] : []), ...rest.toReversed()];
  const own = ownHome({
    getItem: (key) =>
      key === "couch.home-rows" ? JSON.stringify(before) : null,
  });
  if (own) await home.bring(own.rows, own.arranged);
  const rows = ids(await home.rows());
  expect(rows[rows.indexOf("continue") + 1]).toBe("new");
  expect<string[]>(rows.filter((id) => id !== "new")).toEqual(ids(before));
  home.close();
});

test("rows a browser never had stand at their own place in the Home it brings, not at its end", async () => {
  const home = house();
  const own = defaultHomeRows
    .filter(({ id }) => !["recent", "animesaturn", "animeunity"].includes(id))
    .toSpliced(1, 0, blob);
  await home.bring(own);
  expect(ids(await home.rows())).toEqual(ids(start));
  home.close();
});

test("a browser from before Discover folded into Home brings the order its sources had", () => {
  const discover = [
    { id: "sources", shown: true },
    { id: "radio", shown: false },
  ];
  const own = ownHome({
    getItem: (key) =>
      key === "couch.discover-rows" ? JSON.stringify(discover) : null,
  });
  expect(own?.rows.slice(0, 7).map((row) => [row.id, row.shown])).toEqual([
    ["continue", true],
    ["new", true],
    ["later", true],
    ["recent", true],
    ["upNext", false],
    ["sources", true],
    ["radio", false],
  ]);
});

test("a saved Home loads without the row this Couch doesn't know, keeps it, and says so when it can't be read", async () => {
  const directory = mkdtempSync(join(tmpdir(), "couch-home-"));
  const databasePath = join(directory, "couch.sqlite");
  createHome({ databasePath, onChange: () => undefined }).close();
  const save = (home: string) => {
    const db = openDatabase(databasePath);
    db.query("UPDATE home SET home = ? WHERE id = 1").run(home);
    db.close();
  };
  const read = async () => {
    const home = createHome({ databasePath, onChange: () => undefined });
    const answer = await home.handle(new Request("http://couch/api/home"));
    home.close();
    return { status: answer.status, text: await answer.text() };
  };
  const known = defaultHomeRows.map(({ id }) => id);
  save(
    JSON.stringify({
      rows: [blob, { id: "a-row-of-later", shown: true }, { id: 7 }],
      removed: known,
      from: "house",
    })
  );
  expect(await read()).toEqual({
    status: 200,
    text: JSON.stringify({ rows: [blob] }),
  });
  const home = createHome({ databasePath, onChange: () => undefined });
  const changed = await home.handle(
    new Request("http://couch/api/home", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: [{ id: blob.id, shown: false }] }),
    })
  );
  home.close();
  expect(await changed.json()).toEqual({ rows: [{ ...blob, shown: false }] });
  const db = openDatabase(databasePath);
  expect(
    db.query<{ home: string }>("SELECT home FROM home").get()?.home
  ).toContain('{"id":"a-row-of-later","shown":true}');
  db.close();
  save('{"rows":[');
  const unreadable = await read();
  expect(unreadable.status).toBe(500);
  rmSync(directory, { recursive: true });
});
