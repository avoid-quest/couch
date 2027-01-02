import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { promisify } from "node:util";

import { Predicate } from "effect";
import { SecureRandom } from "effect/crypto";

import type {
  BluetoothAction,
  BluetoothOperation,
  BluetoothState,
} from "../shared/bluetooth";
import { messageOf } from "../shared/message-of";

const limit = 60_000;
const exec = promisify(execFile);
const answerOf = (error: unknown) =>
  Predicate.hasProperty(error, "stdout") ? String(error.stdout) : "";
const wasKilled = (error: unknown) =>
  Predicate.hasProperty(error, "killed") && error.killed === true;

async function run(
  program: string,
  args: string[],
  timeout: number,
  signal?: AbortSignal
) {
  const { stdout, error } = await exec(program, args, {
    env: { ...process.env, LC_ALL: "C" },
    encoding: "utf8",
    timeout,
    signal,
    maxBuffer: 1024 * 1024,
    killSignal: "SIGKILL",
  }).then(
    (answer) => ({ stdout: answer.stdout, error: undefined }),
    (reason: unknown) => ({ stdout: answerOf(reason), error: reason })
  );
  const failure =
    /^.*(?:Failed|not available|No default controller|Too many arguments).*$/mu
      .exec(stdout)?.[0]
      ?.trim();
  if (error === undefined && !failure) return stdout;
  throw new Error(
    failure ??
      (wasKilled(error)
        ? "Bluetooth didn't answer. Try again."
        : "Bluetooth isn't running. Check that bluez is installed on this computer.")
  );
}
const devices = async (program: string, ...question: string[]) => {
  const list = await run(program, question, 4_000);
  return new Set(
    list
      .matchAll(/^Device (?<address>(?:[0-9A-F]{2}:){5}[0-9A-F]{2})/gmu)
      .map(({ groups: { address = "" } = {} }) => address)
  );
};
const oneByOne = async (program: string) => {
  const paired = await devices(program, "paired-devices");
  const trusted = new Set<string>(),
    connected = new Set<string>();
  await Promise.all(
    [...paired].map(async (address) => {
      const about = await run(program, ["info", address], 4_000).catch(
        () => ""
      );
      if (/^\s*Trusted: yes/mu.test(about)) trusted.add(address);
      if (/^\s*Connected: yes/mu.test(about)) connected.add(address);
    })
  );
  return [paired, trusted, connected] as const;
};
const known = async (program: string) => {
  try {
    return await Promise.all([
      devices(program, "devices", "Paired"),
      devices(program, "devices", "Trusted"),
      devices(program, "devices", "Connected"),
    ]);
  } catch (error) {
    if (!/Too many arguments/u.test(messageOf(error))) throw error;
    return oneByOne(program);
  }
};
const blocked = () => {
  try {
    return readdirSync("/sys/class/rfkill").some(
      (name) =>
        readFileSync(`/sys/class/rfkill/${name}/type`, "utf8").trim() ===
          "bluetooth" &&
        ["soft", "hard"].some(
          (kind) =>
            readFileSync(`/sys/class/rfkill/${name}/${kind}`, "utf8").trim() ===
            "1"
        )
    );
  } catch {
    return false;
  }
};

const perform = async (
  program: string,
  action: BluetoothAction,
  signal: AbortSignal
) => {
  const { device = "" } = action;
  if (action.op === "power")
    await run(program, ["power", "on"], 10_000, signal);
  else if (action.op === "scan")
    await run(program, ["--timeout", "30", "scan", "on"], 35_000, signal).catch(
      (error: unknown) => {
        if (!signal.aborted) throw error;
      }
    );
  else if (action.op === "pair") {
    await run(
      program,
      ["--agent", "NoInputNoOutput", "pair", device],
      limit,
      signal
    );
    await run(program, ["trust", device], 10_000, signal);
    await run(program, ["connect", device], limit, signal);
  } else if (action.op === "connect" || action.op === "reconnect")
    await run(program, ["connect", device], limit, signal);
  else if (action.op === "disconnect")
    await run(program, ["disconnect", device], 10_000, signal);
  else if (action.op === "forget")
    await run(program, ["remove", device], 10_000, signal);
  else throw new Error("Unknown Bluetooth action.");
};

export function linuxBluetooth(program = "/usr/bin/bluetoothctl") {
  let owner = "";
  let operation: BluetoothOperation | null = null;
  let abort: AbortController | null = null;
  const settle = (
    id: string,
    status: BluetoothOperation["status"],
    message: string | null
  ) => {
    if (operation?.id === id && operation.status === "running")
      operation = { ...operation, status, message };
  };
  const operate = async (
    id: string,
    action: BluetoothAction,
    signal: AbortSignal
  ) => {
    try {
      await perform(program, action, signal);
      settle(id, "finished", null);
    } catch (error) {
      settle(
        id,
        "error",
        signal.aborted ? "Bluetooth stopped." : messageOf(error)
      );
    }
  };
  const inventory = async (): Promise<BluetoothState> => {
    const controller = await run(program, ["show"], 4_000).catch(
      (error: unknown) => {
        if (/No default controller/u.test(messageOf(error))) return null;
        throw error;
      }
    );
    if (!controller) return { adapter: "absent", devices: [], operation };
    const [all, [paired, trusted, connected]] = await Promise.all([
      run(program, ["devices"], 4_000),
      known(program),
    ]);
    return {
      adapter:
        blocked() || /PowerState: off-blocked/u.test(controller)
          ? "blocked"
          : /Powered: yes/u.test(controller)
            ? "available"
            : "off",
      devices: [
        ...all.matchAll(
          /^Device (?<address>(?:[0-9A-F]{2}:){5}[0-9A-F]{2}) ?(?<name>.*)$/gmu
        ),
      ]
        .slice(0, 128)
        .map(({ groups: { address = "", name } = {} }) => ({
          address,
          name: (name || address).slice(0, 160),
          paired: paired.has(address),
          trusted: trusted.has(address),
          connected: connected.has(address),
        })),
      operation,
    };
  };
  return {
    async request(action: BluetoothAction): Promise<BluetoothState> {
      if (!action.owner || action.owner.length > 128)
        throw new Error("Invalid Bluetooth owner.");
      if (action.op === "cancel") {
        if (
          owner === action.owner &&
          (!action.token || operation?.id === action.token)
        ) {
          abort?.abort();
          if (operation)
            settle(operation.id, "cancelled", "Bluetooth stopped.");
        }
      } else if (action.op !== "read") {
        if (operation?.status === "running")
          throw new Error("Bluetooth is busy. Stop what it's doing first.");
        const id = action.token ?? SecureRandom.uuidV4Unsafe();
        const controller = new AbortController();
        owner = action.owner;
        abort = controller;
        operation = {
          id,
          device: action.device ?? null,
          kind: action.op,
          status: "running",
          endsAt: Date.now() + limit,
          message: null,
        };
        void operate(id, action, controller.signal);
      }
      return inventory();
    },
    close() {
      abort?.abort();
    },
  };
}
