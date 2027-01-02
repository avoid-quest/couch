import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { open, readFile, readdir } from "node:fs/promises";
import process from "node:process";
import { promisify } from "node:util";

import { environment, observe, physical, record } from "./evidence.js";
import { redact } from "./redact.js";

const json = process.argv[2] === "--json";
const [data, setup = "unknown"] = process.argv.slice(json ? 3 : 2);
if (!data) {
  process.stderr.write(
    "Usage: diagnose.js [--json] <data dir> <setup state>\n"
  );
  process.exit(2);
}
const root = process.env.COUCH_DIAGNOSE_ROOT ?? "";
const limit = 3_000;

const children = new Set();
const exec = promisify(execFile);
const problem = (stderr) =>
  stderr
    .split("\n")
    .findLast((line) => /^\[?\w*Error\b/u.test(line))
    ?.replace(/^\[(?<text>.*)\](?: \{)?$/u, "$<text>") ||
  stderr.trim().split("\n").at(-1);
const run = async (command, args, options = {}) => {
  const running = exec(command, args, {
    timeout: limit + 500,
    killSignal: "SIGKILL",
    maxBuffer: 256 * 1024,
    ...options,
  });
  children.add(running.child);
  try {
    const { stdout } = await running;
    return stdout;
  } catch (error) {
    if (typeof error.code === "number" && options.anyExit) return error.stdout;
    throw new Error(
      redact(problem(error.stderr) || `${command} did not run`, 200),
      { cause: error }
    );
  }
};
async function text(path, bytes = 64 * 1024, end = false) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stats = await file.stat(),
      { size } = stats;
    if (!stats.isFile()) throw new Error("Not a regular file.");
    const length = Math.min(size, bytes),
      buffer = Buffer.alloc(length);
    const { bytesRead } = await file.read(
      buffer,
      0,
      length,
      end ? size - length : 0
    );
    const value = buffer.subarray(0, bytesRead).toString("utf8");
    return end && size > length ? value.slice(value.indexOf("\n") + 1) : value;
  } finally {
    await file.close();
  }
}
const jsonFile = async (path) => {
  const value = await text(path);
  try {
    return JSON.parse(value);
  } catch {
    throw new Error("The record is not valid JSON.");
  }
};
const word = (value, pattern = /^[\w.+~:@-]{1,80}$/u) =>
  typeof value === "string" && pattern.test(value) ? value : null;
const time = (value) => {
  const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(at) ? null : new Date(at).toISOString();
};
const properties = (output) =>
  Object.fromEntries(
    output
      .trim()
      .split("\n")
      .map((line) => line.split(/=(?<value>.*)/su).slice(0, 2))
  );

const service = observe(limit, async () => {
  const value = properties(
    await run("systemctl", [
      "--user",
      "show",
      "couch-tv.service",
      "--property=ActiveState,SubState,MainPID,NRestarts,Result,ExecMainStartTimestamp",
    ])
  );
  return {
    active: word(value.ActiveState),
    sub: word(value.SubState),
    pid: Number(value.MainPID) || null,
    restarts: Number(value.NRestarts) || 0,
    result: word(value.Result),
    since: value.ExecMainStartTimestamp?.slice(0, 40) || null,
  };
});
const pid = service.then((result) =>
  result.status === "observed" ? (result.value.pid ?? 0) : null
);
const observeMain = async (timeout, read) => {
  const main = await pid;
  return observe(timeout, () => read(main));
};

async function processIdentity(id) {
  const stat = await readFile(`/proc/${id}/stat`, "utf8");
  const processStart = Number(
    stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]
  );
  const boot = await readFile("/proc/sys/kernel/random/boot_id", "utf8");
  const bootId = boot.trim();
  return Number.isSafeInteger(processStart) && bootId
    ? { bootId, processStart }
    : null;
}

async function helpers(directory) {
  const status = await jsonFile(`${directory}/status.json`);
  if (status.schema !== 1) throw new Error("Unknown helper status format.");
  const names = ["ffmpeg", "mpv"];
  const selected = Object.fromEntries(
    names
      .filter((name) => status.selected?.[name])
      .map((name) => {
        const helper = status.selected[name];
        return [
          name,
          {
            origin: ["system", "managed"].includes(helper.origin)
              ? helper.origin
              : null,
            version: redact(helper.version ?? "", 80) || null,
            sha256: word(helper.sha256, /^[\da-f]{64}$/u),
            verifiedAt: time(helper.verifiedAt),
            latest: word(helper.latest),
          },
        ];
      })
  );
  const managed = Object.fromEntries(
    names
      .filter((name) => status.managed?.[name])
      .map((name) => [
        name,
        Object.entries(status.managed[name])
          .slice(0, 8)
          .map(([version, copy]) => ({
            version: word(version),
            installedAt: time(copy?.installedAt),
          })),
      ])
  );
  return { selected, managed };
}

async function display() {
  const cards = await readdir(`${root}/sys/class/drm`).catch(() => []);
  const connectors = await Promise.all(
    cards
      .filter((name) => /^card\d+-/u.test(name))
      .map(async (name) => {
        const read = (file) =>
          readFile(`${root}/sys/class/drm/${name}/${file}`, "utf8").then(
            (value) => value.trim(),
            () => null
          );
        const status = await read("status");
        const enabled = await read("enabled");
        const modes = await read("modes");
        return {
          connector: name.replace(/^card\d+-/u, ""),
          status: word(status),
          enabled: word(enabled),
          preferred: word(modes?.split("\n")[0]),
        };
      })
  );
  const session = properties(
    await run("systemctl", ["--user", "show-environment"]).catch(() => "")
  );
  const screens = !session.DISPLAY
    ? null
    : await run("xrandr", ["--current"], {
        env: {
          PATH: process.env.PATH,
          DISPLAY: session.DISPLAY,
          ...(session.XAUTHORITY ? { XAUTHORITY: session.XAUTHORITY } : {}),
        },
      }).then(
        (output) => [
          ...output
            .matchAll(
              /^(?<name>\S+) connected(?<primary> primary)? (?<mode>\d+x\d+)\+\d+\+\d+.*\n(?<modes>(?:\s+.*\n?)*)/gmu
            )
            .map(({ groups: { name, primary, mode, modes } }) => ({
              output: name,
              primary: !!primary,
              mode,
              refresh:
                Number(/(?<rate>[\d.]+)\*/u.exec(modes)?.groups.rate) || null,
            })),
        ],
        (error) => ({ unavailable: error.message })
      );
  return {
    connectors,
    screens: screens ?? { unavailable: "No graphical session" },
  };
}

async function log(path) {
  const iso = "(\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z)";
  const heading = async (file) => {
    const start = await text(file, 4096);
    return new RegExp(
      `^${iso} main info: Couch (\\S+) run (\\S+) pid \\d+ log (\\d+)$`,
      "u"
    ).exec(start.split("\n")[0]);
  };
  const header = await heading(path);
  const earlier =
    header &&
    Number(header[4]) > 1 &&
    (await heading(`${path}.1`).catch(() => null));
  const current =
    !!earlier &&
    earlier[3] === header[3] &&
    Number(earlier[4]) === Number(header[4]) - 1;
  const before = current ? await text(`${path}.1`, 256 * 1024, true) : null;
  const latest = await text(path, 256 * 1024, true);
  const tail = [...(before?.split("\n") ?? []), ...latest.split("\n")];
  const delivery = tail
    .map((line) =>
      new RegExp(
        `^${iso} playback [\\da-f]+ (Direct|Synced) on (.*)$`,
        "u"
      ).exec(line)
    )
    .filter(Boolean)
    .at(-1);
  const playerErrors = tail
    .map((line) =>
      new RegExp(`^${iso} player error \\S+ .*?host=([\\w.-]+):`, "u").exec(
        line
      )
    )
    .filter(Boolean);
  const errors = tail
    .map((line) =>
      new RegExp(`^${iso} (main|renderer|update) error: (.*)$`, "u").exec(line)
    )
    .filter(Boolean)
    .slice(-5);
  return {
    run: header
      ? {
          at: header[1],
          version: word(header[2]),
          run: word(header[3]),
          file: Number(header[4]),
        }
      : null,
    rotated: current,
    delivery: delivery
      ? {
          at: delivery[1],
          route: delivery[2],
          buffered: delivery[3].includes(" (buffered)"),
          unavailable: delivery[3].includes(" (unavailable)"),
        }
      : null,
    playerErrors: {
      count: playerErrors.length,
      hosts: [...new Set(playerErrors.map((match) => match[2]))].slice(-5),
      last: playerErrors.at(-1)?.[1] ?? null,
    },
    errors: errors.map(([, at, component, message]) => ({
      at,
      component,
      message: redact(message, 300),
    })),
  };
}

const observations = {
  environment: observe(limit, () => environment(root)),
  package: observe(limit, async () => {
    // oxlint-disable-next-line no-template-curly-in-string -- dpkg-query puts the version there
    const version = await run("dpkg-query", ["-W", "-f=${Version}", "couch"]);
    return { version: word(version.trim()) };
  }),
  service,
  health: observeMain(10_000, async (main) => {
    if (!main) throw new Error("The TV service has no Couch process.");
    const output = await run(
      process.execPath,
      [
        new URL("./check-health.js", import.meta.url).pathname,
        String(main),
        data,
      ],
      { timeout: 10_500, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } }
    ).then(
      (stdout) => JSON.parse(stdout),
      (error) => ({ error: error.message })
    );
    return output.error
      ? { ok: false, error: output.error }
      : { ok: true, mode: word(output.mode), core: !!output.corePid };
  }),
  window: observeMain(limit, async (main) => {
    const status = await jsonFile(`${data}/renderer-status.json`);
    const running = main ? await processIdentity(main).catch(() => null) : null;
    return {
      state: word(status.state),
      page: word(status.page),
      navigation: Number.isInteger(status.navigation)
        ? status.navigation
        : null,
      reason: status.reason ? redact(status.reason, 80) : null,
      run: word(status.run),
      version: word(status.version),
      startedAt: time(status.startedAt),
      at: time(status.at),
      current:
        main === null
          ? null
          : !main || status.pid !== main
            ? false
            : !running ||
                typeof status.bootId !== "string" ||
                !Number.isSafeInteger(status.processStart)
              ? null
              : status.bootId === running.bootId &&
                status.processStart === running.processStart,
    };
  }),
  mode: observe(limit, async () => {
    const choice = await jsonFile(`${data}/operating-mode.json`);
    return {
      mode: ["local", "remote"].includes(choice.mode) ? choice.mode : null,
      tvPresentation: choice.tvPresentation === true,
    };
  }),
  helpers: observe(limit, () => helpers(`${data}/helpers`)),
  update: observe(limit, async () => {
    const status = properties(
      await text(`${root}/var/lib/couch-update/status`, 4096)
    );
    return {
      at: time(status.at),
      mode: word(status.mode),
      version: word(status.version),
      outcome: word(status.outcome),
      error: status.error ? redact(status.error, 200) : null,
      failed: word(status.failed),
      rollback: word(status.rollback),
      setup: word(status.setup),
    };
  }),
  timer: observe(limit, async () => {
    const state = await run("systemctl", ["is-enabled", "couch-update.timer"], {
      anyExit: true,
    });
    return { state: word(state.trim()) };
  }),
  display: observe(limit, display),
  audio: observe(limit, async () => {
    const [sink, sinks] = await Promise.all([
      run("pactl", ["get-default-sink"]),
      run("pactl", ["list", "short", "sinks"]),
    ]);
    return {
      defaultSink: redact(sink.trim(), 120),
      sinks: sinks
        .trim()
        .split("\n")
        .filter(Boolean)
        .slice(0, 16)
        .map((line) => {
          const fields = line.split("\t");
          return { name: redact(fields[1] ?? "", 120), state: word(fields[4]) };
        }),
    };
  }),
  log: observe(limit, () => log(`${data}/logs/couch.log`)),
};

const results = Object.fromEntries(
  await Promise.all(
    Object.entries(observations).map(async ([name, promise]) => [
      name,
      await promise,
    ])
  )
);
const observed = (name) =>
  results[name].status === "observed" ? results[name].value : null;
const window = observed("window");
const report = record("diagnose", {
  setup: ["complete", "pending", "none"].includes(setup) ? setup : "unknown",
  runtime: {
    electron: process.versions.electron ?? null,
    chrome: process.versions.chrome ?? null,
    node: process.versions.node,
  },
  summary: {
    service: observed("service")?.active ?? "unknown",
    core: !observed("health")
      ? "unknown"
      : observed("health").ok
        ? observed("health").core
          ? "healthy"
          : "not-run"
        : "failed",
    window:
      !window || window.current === null
        ? "unknown"
        : !window.current
          ? "stale"
          : window.state === "failed" && window.page === "remote"
            ? "remote-failed"
            : (window.state ?? "unknown"),
  },
  observations: results,
  measured: [],
  untested: physical,
});

const lines = [],
  print = (line) => lines.push(line);
if (json) print(JSON.stringify(report, null, 2));
else {
  const line = (label, name, describe) => {
    const result = results[name];
    print(
      `${label}: ${result.status === "observed" ? describe(result.value) : result.status === "timeout" ? `timed out after ${result.ms} ms` : `unavailable (${result.reason})`}`
    );
  };
  print(
    "Couch TV diagnosis. Passive: nothing was played, captured, installed or changed."
  );
  line(
    "Package",
    "package",
    (value) =>
      `couch ${value.version ?? "unknown"}; Electron ${report.runtime.electron ?? "unknown"}, Node ${report.runtime.node}`
  );
  line(
    "System",
    "environment",
    (value) =>
      `${value.os.name ?? "unknown OS"}, kernel ${value.kernel}, ${value.arch}, ${value.cpu.model ?? "CPU"} × ${value.cpu.count}, ${value.memoryMiB} MiB, GPU ${value.gpus.map((gpu) => `${gpu.vendor}:${gpu.device} ${gpu.driver ?? ""}`.trim()).join(", ") || "none found"}`
  );
  print(`Setup: ${report.setup}`);
  line(
    "Service",
    "service",
    (value) =>
      `${value.active} (${value.sub}), ${value.restarts} restarts${value.since ? `, since ${value.since}` : ""}`
  );
  line("Core", "health", (value) =>
    value.ok
      ? value.core
        ? "healthy"
        : "not run here (Another Couch mode)"
      : `failed: ${value.error}`
  );
  line("Window", "window", (value) =>
    value.current === null
      ? `unknown: can't tell whether the running Couch wrote it (last report: ${value.state} at ${value.at})`
      : !value.current
        ? `no report from a running Couch (last: ${value.state} at ${value.at})`
        : value.state === "failed" && value.page === "remote"
          ? `couldn't load another Couch (${value.reason}); the local app is running`
          : value.state === "page-loaded"
            ? `${value.page === "remote" ? "another Couch's" : "this Couch's"} page loaded, but its app hasn't reported mounting (it failed to start, or that Couch predates the report)`
            : `${value.state}, ${value.page === "remote" ? "another Couch's" : "this Couch's"} page${value.reason ? ` (${value.reason})` : ""}, Couch ${value.version}`
  );
  line("Mode", "mode", (value) =>
    value.mode === "remote"
      ? "Another Couch"
      : value.mode === "local"
        ? "This computer"
        : "not chosen"
  );
  line("Helpers", "helpers", (value) =>
    Object.entries(value.selected)
      .map(([name, helper]) => `${name} ${helper.version} (${helper.origin})`)
      .join("; ")
  );
  line(
    "Display",
    "display",
    (value) =>
      [
        ...value.connectors.map(
          (connector) => `${connector.connector} ${connector.status}`
        ),
        ...(Array.isArray(value.screens)
          ? value.screens.map(
              (screen) =>
                `${screen.output} ${screen.mode}${screen.refresh ? ` ${screen.refresh} Hz` : ""}${screen.primary ? " primary" : ""}`
            )
          : [`X screen ${value.screens.unavailable}`]),
      ].join("; ") || "no connectors"
  );
  line(
    "Audio",
    "audio",
    (value) =>
      `default ${value.defaultSink}${value.sinks.length ? `; sinks ${value.sinks.map((sink) => `${sink.name} ${sink.state}`).join(", ")}` : ""}`
  );
  line(
    "Updates",
    "update",
    (value) =>
      `last ${value.mode} run ${value.outcome}${value.version ? ` ${value.version}` : ""} at ${value.at}${value.error ? `: ${value.error}` : ""}`
  );
  line("Update timer", "timer", (value) => value.state);
  line("Log", "log", (value) =>
    [
      value.run
        ? `run ${value.run.run}, Couch ${value.run.version}`
        : "no run header",
      value.delivery
        ? `last delivery ${value.delivery.route}${value.delivery.buffered ? " (buffered)" : ""}${value.delivery.unavailable ? " (unavailable)" : ""} at ${value.delivery.at}`
        : "no delivery",
      `${value.playerErrors.count} player errors${value.playerErrors.hosts.length ? ` (${value.playerErrors.hosts.join(", ")})` : ""}`,
      ...value.errors.map(
        (error) => `${error.at} ${error.component}: ${error.message}`
      ),
    ].join("; ")
  );
  print(`Not tested: ${physical.join(", ")}.`);
}
for (const child of children) child.kill("SIGKILL");
process.stdout.on("error", () => process.exit(0));
process.stdout.write(`${lines.join("\n")}\n`, () => process.exit(0));
