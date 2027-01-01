import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { openDatabase } from "../src/server/sqlite";
import { openStore } from "../src/server/store";
import type { Action, DeviceGroup } from "../src/shared/protocol";
import { authorityFixture, resultOk, until } from "./hub-authority.fixture";

const [admin = "", phone = "", tv = "", otherTv = ""] = [
  "a",
  "p",
  "t",
  "b",
].map((letter) => letter.repeat(43));
const on = (...ids: string[]) => ids.map((deviceId) => ({ deviceId }));
const save = (
  group: Extract<Action, { type: "saveGroup" }>["group"]
): Action => ({
  type: "saveGroup",
  group,
});
const downstairs: DeviceGroup = {
  id: "down",
  name: "Downstairs",
  outputs: on(phone, tv),
};

void test("any paired device saves a group, every page has it, and it is there after a restart", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const saver = await couch.connect(couch.devices[1]);
  const other = await couch.connect(couch.devices[2]);
  resultOk(await saver.command(save({ ...downstairs, name: "  Downstairs " })));
  await until(() => other.state.groups?.length === 1);
  assert.deepEqual(other.state.groups, [downstairs]);
  const film = {
    id: "film",
    name: "Film",
    outputs: [{ deviceId: tv, picture: true, sound: false }, ...on(phone)],
  };
  resultOk(await other.command(save(film)));
  resultOk(await other.command({ type: "removeGroup", id: "down" }));
  await couch.restart();
  const { state } = await couch.connect();
  assert.deepEqual(state.groups, [film]);
});

void test("two people who change one group at once each keep their change", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const one = await couch.connect(couch.devices[0]);
  const two = await couch.connect(couch.devices[1]);
  resultOk(await one.command(save(downstairs)));
  const both = await Promise.all([
    one.command(save({ id: "down", name: "Ground floor" })),
    two.command(save({ id: "down", outputs: on(phone, tv, otherTv) })),
    one.command(
      save({ id: "up", name: "Upstairs", outputs: on(admin, phone) })
    ),
    two.command(
      save({ id: "all", name: "Everywhere", outputs: on(admin, tv) })
    ),
  ]);
  for (const result of both) resultOk(result);
  await until(() => two.state.groups?.length === 3);
  assert.deepEqual(
    two.state.groups?.find(({ id }) => id === "down"),
    {
      id: "down",
      name: "Ground floor",
      outputs: on(phone, tv, otherTv),
    }
  );
  resultOk(await one.command({ type: "removeGroup", id: "down" }));
  const late = await two.command(save({ id: "down", name: "Below" }));
  assert.equal(late.error, "Somebody removed this group meanwhile.");
});

void test("a group has a name and devices Couch knows, and there are at most twenty", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const page = await couch.connect();
  for (const name of ["", "   ", "a".repeat(61), "Down\nstairs"]) {
    const { error } = await page.command(save({ ...downstairs, name }));
    assert.equal(error, "Use a name with 1 to 60 characters.");
  }
  const unknown = await page.command(
    save({ ...downstairs, outputs: on(phone, "z".repeat(43)) })
  );
  assert.equal(
    unknown.error,
    "One of these devices was removed. Choose again."
  );
  for (let index = 0; index < 20; index++)
    resultOk(await page.command(save({ ...downstairs, id: `group-${index}` })));
  const { error } = await page.command(save(downstairs));
  assert.match(error ?? "", /^Couch holds 20 groups/u);
  resultOk(await page.command(save({ id: "group-3", name: "Kitchen" })));
});

for (const [what, group] of Object.entries({
  "one device": { ...downstairs, outputs: on(phone) },
  "a device twice": { ...downstairs, outputs: on(phone, phone) },
  "a device that plays nothing": {
    ...downstairs,
    outputs: [...on(phone), { deviceId: tv, picture: false, sound: false }],
  },
}))
  void test(`a page that saves a group with ${what} is refused`, async (t) => {
    const couch = await authorityFixture(t);
    t.after(couch.close);
    const page = await couch.connect();
    void page.command(save(group));
    await until(() => page.socket.readyState === page.socket.CLOSED);
    const { state } = await couch.connect();
    assert.deepEqual(state.groups, []);
  });

void test("a device that is forgotten leaves its groups, and one left with a single device goes", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const page = await couch.connect();
  resultOk(await page.command(save(downstairs)));
  resultOk(
    await page.command(
      save({ id: "all", name: "All", outputs: on(phone, tv, otherTv) })
    )
  );
  const { ok } = await fetch(`${couch.hub.origin}/api/devices/${tv}`, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${couch.host.token}`,
      Origin: couch.hub.origin,
    },
  });
  assert.equal(ok, true);
  const left = [{ id: "all", name: "All", outputs: on(phone, otherTv) }];
  await until(() => page.state.groups?.length === 1);
  assert.deepEqual(page.state.groups, left);
  await couch.restart();
  const { state } = await couch.connect();
  assert.deepEqual(state.groups, left);
});

void test("a device an older Couch forgot is in no group, which can still change", () => {
  const directory = mkdtempSync(join(tmpdir(), "couch-groups-"));
  const path = join(directory, "couch.sqlite");
  const store = openStore(path);
  try {
    for (const id of [phone, tv, otherTv]) store.pair(id);
    store.saveGroup(downstairs);
    store.saveGroup({
      id: "all",
      name: "All",
      outputs: on(phone, tv, otherTv),
    });
    const older = openDatabase(path);
    older.query("DELETE FROM devices WHERE id = ?").run(tv);
    older.close();
    store.pair(admin);
    assert.deepEqual(store.groups(), [
      { id: "all", name: "All", outputs: on(phone, otherTv) },
    ]);
    const left = store.groups()[0]?.outputs ?? [];
    store.saveGroup({ id: "all", outputs: [...left, ...on(admin)] });
    assert.deepEqual(store.groups()[0]?.outputs, on(phone, otherTv, admin));
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

void test("a device that comes with another ID stays in its groups", () => {
  const store = openStore(":memory:");
  try {
    const token = store.pair(phone, "Phone");
    store.identify(null, "h".repeat(43));
    store.saveGroup({ ...downstairs, outputs: on("h".repeat(43), phone) });
    store.identify(token, "n".repeat(43));
    store.identify(null, "o".repeat(43));
    assert.deepEqual(
      store.groups()[0]?.outputs,
      on("o".repeat(43), "n".repeat(43))
    );
  } finally {
    store.close();
  }
});
