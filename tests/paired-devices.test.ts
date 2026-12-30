import { expect, setSystemTime, test } from "bun:test";
import { openStore } from "../src/server/store";

test("what changes a paired device is read back at once", () => {
  const store = openStore(":memory:"),
    phone = "p".repeat(43),
    tablet = "t".repeat(43),
    renewed = "n".repeat(43);
  const first = store.pair(phone, "Phone");
  expect(store.device(phone)).toMatchObject({ name: "Phone", role: "administrator" });
  const token = store.pair(tablet, "Tablet");
  expect(store.devices().map(({ name }) => name)).toEqual(["Phone", "Tablet"]);

  store.renameDevice(tablet, "Kitchen");
  store.setDeviceRole(tablet, "administrator");
  expect(store.deviceForToken(token)).toMatchObject({ name: "Kitchen", role: "administrator" });
  store.saveDeviceSound(tablet, { volume: 40 });
  store.saveDeviceSound(tablet, { muted: true });
  expect(store.deviceSound(tablet)).toEqual({ volume: 40, muted: true });
  store.saveDeviceTv(tablet, true);
  expect(store.deviceTv(tablet)).toBe(true);
  expect(store.identify(token, renewed)).toBe(true);
  expect(store.deviceForToken(token)?.id).toBe(renewed);
  expect(store.device(tablet)).toBeNull();

  const again = store.pair(phone, "Phone");
  expect(store.deviceForToken(first)).toBeNull();
  expect(store.deviceForToken(again)?.role).toBe("controller");
  store.revokeDevice(renewed);
  expect(store.deviceForToken(token)).toBeNull();
  expect(store.administratorExists()).toBe(false);
  store.close();
});

test("a paired device was last seen when it last asked, to the minute", () => {
  const store = openStore(":memory:"),
    phone = "p".repeat(43),
    paired = Date.now();
  try {
    setSystemTime(paired);
    store.pair(phone, "Phone");
    setSystemTime(paired + 30_000);
    store.touchDevice(phone);
    expect(store.device(phone)?.lastSeenAt).toBe(paired);
    setSystemTime(paired + 61_000);
    store.touchDevice(phone);
    expect(store.device(phone)?.lastSeenAt).toBe(paired + 61_000);
  } finally {
    setSystemTime();
    store.close();
  }
});

test("every write to the paired devices goes through writeDevices, which drops what's in memory", async () => {
  const server = `${import.meta.dir}/../src/server`;
  for await (const file of new Bun.Glob("**/*.ts").scan(server))
    expect(
      (await Bun.file(`${server}/${file}`).text()).match(
        /(?<!writeDevices\(\s*)["`](UPDATE|INSERT INTO|DELETE FROM) devices\b/g,
      ),
      file,
    ).toBeNull();
});
