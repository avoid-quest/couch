import { afterAll, expect, spyOn, test } from "bun:test";
import fs, { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { linuxBluetooth } from "../src/server/bluetooth-linux";

const box = "AA:BB:CC:DD:EE:01",
  headset = "AA:BB:CC:DD:EE:02";
const directory = mkdtempSync(join(tmpdir(), "couch-bluetooth-"));
const program = join(directory, "bluetoothctl"),
  asked = join(directory, "asked"),
  connected = join(directory, "connected");

const computer = {
  show: 'echo "Controller 00:11:22:33:44:55 (public)"; echo "	Powered: yes"',
  devices: `echo "Device ${box} Kitchen box"; echo "Device ${headset} Headset"`,
  "devices Paired": `echo "Device ${box} Kitchen box"`,
  "devices Trusted": `echo "Device ${box} Kitchen box"`,
  "devices Connected": `cat "${connected}"`,
};
function bluetooth(answers: Record<string, string> = {}) {
  const cases = Object.entries({ ...computer, ...answers }).map(
    ([question, answer]) => `"${question}") ${answer} ;;`
  );
  writeFileSync(connected, "");
  writeFileSync(asked, "");
  writeFileSync(
    program,
    `#!/bin/sh\necho "$*" >> "${asked}"\ncase "$*" in\n${cases.join("\n")}\n*) echo "Invalid command"; exit 1 ;;\nesac\n`,
    { mode: 0o755 }
  );
  return linuxBluetooth(program);
}
const read = { op: "read", owner: "phone" } as const;
const connect = { op: "connect", owner: "phone", device: box } as const;
const settled = async (linux: ReturnType<typeof bluetooth>) => {
  for (let tries = 0; tries < 200; tries++) {
    const state = await linux.request(read);
    if (state.operation?.status !== "running") return state;
    await Bun.sleep(10);
  }
  throw new Error("Bluetooth is still busy.");
};

const switches = spyOn(fs, "readdirSync").mockReturnValue([]);
afterAll(() => {
  switches.mockRestore();
  rmSync(directory, { recursive: true });
});

test("a speaker that takes its time shows as connecting until it is connected", async () => {
  const linux = bluetooth({
    [`connect ${box}`]: `sleep 0.3; cp "${directory}/box" "${connected}"; echo "Connection successful"`,
  });
  writeFileSync(join(directory, "box"), `Device ${box} Kitchen box\n`);
  const first = await linux.request(connect);
  expect(first.operation).toMatchObject({
    device: box,
    kind: "connect",
    status: "running",
    message: null,
  });
  expect(first.devices.some((device) => device.connected)).toBe(false);
  await expect(linux.request({ ...connect, device: headset })).rejects.toThrow(
    "Bluetooth is busy. Stop what it's doing first."
  );
  const then = await settled(linux);
  expect(then.operation?.status).toBe("finished");
  expect(then.devices).toEqual([
    {
      address: box,
      name: "Kitchen box",
      paired: true,
      trusted: true,
      connected: true,
    },
    {
      address: headset,
      name: "Headset",
      paired: false,
      trusted: false,
      connected: false,
    },
  ]);
});

test("a speaker that goes as it connects ends with Bluetooth's own reason, and can be tried again", async () => {
  const linux = bluetooth({
    [`connect ${box}`]:
      'echo "Attempting to connect"; echo "Failed to connect: org.bluez.Error.Failed"; exit 1',
  });
  await linux.request(connect);
  const { operation, devices } = await settled(linux);
  expect(operation).toMatchObject({
    status: "error",
    message: "Failed to connect: org.bluez.Error.Failed",
  });
  expect(devices.some((device) => device.connected)).toBe(false);
  await linux.request(connect);
  await settled(linux);
  const tries = readFileSync(asked, "utf8").match(/^connect/gmu);
  expect(tries).toHaveLength(2);
});

test("a new speaker is paired, trusted and connected, and stops at the first that fails", async () => {
  const pair = { op: "pair", owner: "phone", device: headset } as const;
  const steps = () =>
    readFileSync(asked, "utf8")
      .split("\n")
      .filter((line) => line.includes(headset));
  const linux = bluetooth({
    [`--agent NoInputNoOutput pair ${headset}`]: "echo Pairing successful",
    [`trust ${headset}`]: "echo trust succeeded",
    [`connect ${headset}`]: "echo Connection successful",
  });
  await linux.request(pair);
  const done = await settled(linux);
  expect(done.operation?.status).toBe("finished");
  expect(steps()).toEqual([
    `--agent NoInputNoOutput pair ${headset}`,
    `trust ${headset}`,
    `connect ${headset}`,
  ]);
  const refusing = bluetooth({
    [`--agent NoInputNoOutput pair ${headset}`]:
      'echo "Failed to pair: org.bluez.Error.AuthenticationFailed"',
  });
  await refusing.request(pair);
  const failed = await settled(refusing);
  expect(failed.operation).toMatchObject({
    status: "error",
    message: "Failed to pair: org.bluez.Error.AuthenticationFailed",
  });
  expect(steps()).toHaveLength(1);
});

test("only who began it stops it, and the program goes with it", async () => {
  const linux = bluetooth({
    [`connect ${box}`]: `echo $$ > "${directory}/pid"; exec sleep 20`,
  });
  await linux.request(connect);
  await linux.request({ op: "cancel", owner: "somebody else" });
  const running = await linux.request(read);
  expect(running.operation?.status).toBe("running");
  const stopped = await linux.request({ op: "cancel", owner: "phone" });
  expect(stopped.operation).toMatchObject({
    status: "cancelled",
    message: "Bluetooth stopped.",
  });
  const pid = Number(readFileSync(join(directory, "pid"), "utf8"));
  const isGone = () => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  };
  for (let tries = 0; tries < 200 && !isGone(); tries++) await Bun.sleep(10);
  expect(isGone()).toBe(true);
});

test("odd answers from bluetoothctl leave out only what can't be read", async () => {
  const many = Array.from(
    { length: 130 },
    (_, index) =>
      `Device AA:BB:CC:DD:EF:${index.toString(16).toUpperCase().padStart(2, "0")} ${"n".repeat(200)}`
  );
  writeFileSync(
    join(directory, "odd"),
    [
      "Waiting to connect to bluetoothd...",
      "[NEW] Device AA:BB:CC:DD:EE:03 Half a line",
      `Device ${box}`,
      "Device not an address",
      "",
      ...many,
    ].join("\n")
  );
  const linux = bluetooth({
    devices: `cat "${directory}/odd"`,
    "devices Paired": "true",
    "devices Trusted": "true",
  });
  const { adapter, devices } = await linux.request(read);
  expect(adapter).toBe("available");
  expect(devices).toHaveLength(128);
  expect(devices[0]).toEqual({
    address: box,
    name: box,
    paired: false,
    trusted: false,
    connected: false,
  });
  expect(devices[1]?.name).toHaveLength(160);
});

test("a computer without Bluetooth, with it off, blocked or broken says which", async () => {
  const adapterFor = async (show: string) => {
    const state = await bluetooth({ show }).request(read);
    return state.adapter;
  };
  expect(await adapterFor('echo "No default controller available"')).toBe(
    "absent"
  );
  expect(await adapterFor('echo "	Powered: no"')).toBe("off");
  expect(
    await adapterFor('echo "	Powered: no"; echo "	PowerState: off-blocked"')
  ).toBe("blocked");
  const missing = linuxBluetooth(join(directory, "nothing"));
  await expect(missing.request(read)).rejects.toThrow(
    "Bluetooth isn't running. Check that bluez is installed on this computer."
  );
});

test("an older bluetoothctl that only lists every device is asked about each paired one", async () => {
  const tooMany = 'echo "Too many arguments"; exit 1';
  const linux = bluetooth({
    "devices Paired": tooMany,
    "devices Trusted": tooMany,
    "devices Connected": tooMany,
    "paired-devices": `echo "Device ${box} Kitchen box"; echo "Device ${headset} Headset"`,
    [`info ${box}`]:
      'echo "	Paired: yes"; echo "	Trusted: yes"; echo "	Connected: yes"',
    [`info ${headset}`]:
      'echo "	Paired: yes"; echo "	Trusted: no"; echo "	Connected: no"',
  });
  const { adapter, devices } = await linux.request(read);
  expect(adapter).toBe("available");
  expect(devices).toEqual([
    {
      address: box,
      name: "Kitchen box",
      paired: true,
      trusted: true,
      connected: true,
    },
    {
      address: headset,
      name: "Headset",
      paired: true,
      trusted: false,
      connected: false,
    },
  ]);
});
