import { expect, test } from "bun:test";
import { ownHome, ownHomeMoved } from "../src/client/api/own-home";
import { createHome } from "../src/server/home";
import {
  changeRows,
  defaultHomeRows,
  undoOf,
  type HomeChange,
  type HomeRow,
} from "../src/shared/home";

const blob = { id: "https://www.raiplay.it/programmi/blob", name: "Blob", shown: true } as const;
const kexp = { id: "https://www.youtube.com/@kexp", name: "KEXP", shown: true } as const;
const hidden = (rows: HomeRow[], ...ids: string[]) =>
  rows.map((row) => (ids.includes(row.id) ? { ...row, shown: false } : row));
const ids = (rows: HomeRow[]) => rows.map((row) => row.id);
const shownIn = (rows: HomeRow[], id: string) => rows.find((row) => row.id === id)?.shown;

/** A house whose devices were paired before or after each device's own Home became the house's. */
function house() {
  const home = createHome({ databasePath: ":memory:", onChange: () => {} });
  const ask = async (path: string, body?: unknown, pairedAt = 0) => {
    const answer = await home.handle(
      new Request(`http://couch.test${path}`, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json" },
        body: body && JSON.stringify(body),
      }),
      undefined,
      pairedAt,
    );
    const { rows = [] } = (await answer.json()) as { rows?: HomeRow[] };
    return { status: answer.status, rows };
  };
  return {
    rows: async () => (await ask("/api/home")).rows,
    change: (...changes: HomeChange[]) => ask("/api/home", { changes }),
    bring: (rows: HomeRow[], arranged = true, pairedAt = 0) =>
      ask("/api/home/bring", { home: { rows, arranged } }, pairedAt),
    ask,
    close: home.close,
  };
}
const later = Date.now() + 86_400_000;

test("the first arranged Home gives the house its order, and every show anybody added comes along", async () => {
  const home = house();
  const phone = [...defaultHomeRows].reverse().toSpliced(2, 0, blob);
  const laptop = [defaultHomeRows[0]!, kexp, ...defaultHomeRows.slice(1)];
  // A TV that never arranged anything comes first, and its order isn't anybody's choice.
  await home.bring(defaultHomeRows, false);
  await home.bring(phone);
  await home.bring(laptop);
  expect(ids(await home.rows())).toEqual(
    ids(phone.flatMap((row) => (row.id === "continue" ? [row, kexp] : [row]))),
  );
  home.close();
});

for (const [order, first, second] of [
  ["before", 0, 1],
  ["after", 1, 0],
] as const)
  test(`nobody misses a row they had, when who hid it comes ${order} who showed it`, async () => {
    const home = house();
    const devices = [
      () => home.bring(hidden(defaultHomeRows, "radio", "twitch")),
      () => home.bring(hidden(defaultHomeRows, "twitch"), false),
    ];
    await devices[first]!();
    await devices[second]!();
    const rows = await home.rows();
    // What both had hidden stays hidden.
    expect([shownIn(rows, "radio"), shownIn(rows, "twitch")]).toEqual([true, false]);
    home.close();
  });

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
  await home.change({ put: { id: "radio", shown: false } }, { remove: "twitch" });
  await home.bring([kexp, ...defaultHomeRows]);
  const rows = await home.rows();
  expect(rows[0]).toEqual(kexp);
  expect(shownIn(rows, "radio")).toBe(false);
  expect(ids(rows)).not.toContain("twitch");
  home.close();
});

test("two people who edit at once each keep what they did", async () => {
  const home = house();
  // Both saw the same page: one moves Sources to the top while the other adds a show, hides Radio and takes Twitch off.
  await home.change({ put: { id: "sources", shown: true }, after: null });
  await home.change(
    { put: blob, after: "continue" },
    { put: { id: "radio", shown: false } },
    { remove: "twitch" },
  );
  const rows = await home.rows();
  expect(ids(rows).slice(0, 3)).toEqual(["sources", "continue", blob.id]);
  expect(shownIn(rows, "radio")).toBe(false);
  expect(ids(rows)).not.toContain("twitch");
  home.close();
});

test("Undo puts back only what it is about: what was moved, hidden or added since stays", () => {
  const start = [defaultHomeRows[0]!, blob, ...defaultHomeRows.slice(1)];
  const removal: HomeChange[] = [{ remove: blob.id }];
  const since: HomeChange[] = [{ put: { id: "radio", shown: false } }, { put: kexp, after: null }];
  const now = [...removal, ...since, ...undoOf(start, removal)].reduce(changeRows, start);
  expect(ids(now)).toEqual([kexp.id, ...ids(start)]);
  expect(shownIn(now, "radio")).toBe(false);
  const add: HomeChange[] = [{ put: kexp, after: "continue" }];
  expect([...add, ...undoOf(start, add)].reduce(changeRows, start)).toEqual(start);
  // Everything in another order, as Reset does.
  const reset = defaultHomeRows
    .toReversed()
    .map((row, index, all): HomeChange => ({ put: row, after: all[index - 1]?.id ?? null }));
  expect([...reset, ...undoOf(start, reset)].reduce(changeRows, start)).toEqual(start);
});

test("Core refuses what isn't a row", async () => {
  const home = house();
  for (const change of [
    { put: { id: "nothing", shown: true } },
    { put: { id: "https://example.com/", shown: true, name: "Elsewhere" } },
    { put: { ...blob, id: `${blob.id}#part` } },
    { put: { ...blob, name: " " } },
    { put: blob, after: 3 },
    null,
  ])
    expect((await home.ask("/api/home", { changes: [change] })).status).toBe(400);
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
    ]),
  );
  const own = ownHome(storage);
  expect(own?.arranged).toBe(true);
  expect(own?.rows.slice(0, 2)).toEqual([{ id: "radio", shown: false }, blob]);
  expect(own?.rows).toHaveLength(defaultHomeRows.length + 1);
  ownHomeMoved(storage);
  expect(ownHome(storage)).toBeUndefined();
});

test("a browser from before Discover folded into Home brings the order its sources had", () => {
  const discover = [
    { id: "sources", shown: true },
    { id: "radio", shown: false },
  ];
  const own = ownHome({
    getItem: (key) => (key === "couch.discover-rows" ? JSON.stringify(discover) : null),
  });
  expect(own?.rows.slice(0, 6).map((row) => [row.id, row.shown])).toEqual([
    ["continue", true],
    ["later", true],
    ["recent", true],
    ["upNext", false],
    ["sources", true],
    ["radio", false],
  ]);
});
