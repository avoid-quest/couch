import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { present, firstOf, jsonIn } from "./values.fixture";

const diagnose = resolve("packaging/tv/diagnose.js");
const options = { skip: process.platform !== "linux", timeout: 20_000 };
const secrets = [
  "SECRET",
  "AA_BB_CC_DD_EE_FF",
  "secret-host",
  "/opt/couch-helpers",
  "Living Room",
  "Kitchen",
  "683927",
  "329786",
  "123456",
  "471205",
];
const now = Date.now();

const leaks = {
  update: `Couch 0.3.2 is unhealthy: {"token":"SECRET-JSON"} password="two SECRET words" access_token=SECRET-ACCESS {"pin":"683927","pairing_pin":"329786"} pin="123456"`,
  stderr: `dpkg-query: {"password": "SECRET with spaces"} pin: 471205 client_secret='SECRET quoted' \x1b[31m/home/SECRET-USER/x`,
};
const path = process.env.PATH;

type Observed = {
  audio: { defaultSink: string; sinks: { state: string }[] };
  display: { connectors: unknown; screens: unknown };
  environment: { gpus: unknown; os: unknown };
  health: { error: string; ok: boolean };
  helpers: {
    managed: { mpv: unknown[] };
    selected: { ffmpeg: { origin: string }; mpv: unknown };
  };
  log: {
    delivery: unknown;
    errors: unknown[];
    playerErrors: unknown;
    run: unknown;
  };
  mode: unknown;
  package: unknown;
  service: unknown;
  timer: unknown;
  update: { error: string; outcome: string };
  window: unknown;
};
type Report = {
  kind: string;
  measured: unknown;
  observations: {
    [Name in keyof Observed]: {
      reason?: string;
      status: string;
      value: Observed[Name];
    };
  };
  runtime: { node: string };
  schema: string;
  setup: string;
  summary: unknown;
  untested: string[];
};
type Scenario = { hang?: boolean; leaks?: boolean };

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const put = (target: string, text: string) => {
  mkdirSync(join(target, ".."), { recursive: true });
  writeFileSync(target, text);
};
async function report(scenario: Scenario = {}, json = true) {
  const directory = mkdtempSync(join(tmpdir(), "couch-diagnose-"));
  const root = join(directory, "root"),
    data = join(directory, "data"),
    bin = join(directory, "bin");
  const service = spawn("sleep", ["60"], { stdio: "ignore" });
  const stat = readFileSync(`/proc/${service.pid}/stat`, "utf8");
  const owner = {
    pid: present(service.pid),
    bootId: readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(),
    processStart: Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]),
  };
  try {
    put(
      join(root, "etc/os-release"),
      'ID=debian\nVERSION_ID="13"\nPRETTY_NAME="Debian GNU/Linux 13 (trixie)"\n'
    );
    put(
      join(root, "var/lib/couch-update/status"),
      `at=2026-10-19T04:12:00Z\nmode=auto\nversion=0.3.2\noutcome=rolled-back\nerror=${scenario.leaks ? leaks.update : "Couch 0.3.2 is unhealthy: https://updates.example/x?token=SECRET-UPDATE /var/lib/SECRET-PATH"}\nfailed=0.3.2\nrollback=\nsetup=\n`
    );
    put(join(root, "sys/class/drm/card0/device/vendor"), "0x8086\n");
    put(join(root, "sys/class/drm/card0/device/device"), "0x9bc4\n");
    mkdirSync(join(root, "sys/bus/pci/drivers/i915"), { recursive: true });
    symlinkSync(
      join(root, "sys/bus/pci/drivers/i915"),
      join(root, "sys/class/drm/card0/device/driver")
    );
    put(join(root, "sys/class/drm/card0-HDMI-A-1/status"), "connected\n");
    put(join(root, "sys/class/drm/card0-HDMI-A-1/enabled"), "enabled\n");
    put(
      join(root, "sys/class/drm/card0-HDMI-A-1/modes"),
      "3840x2160\n1920x1080\n"
    );
    put(join(data, "couch.sqlite"), "SECRET-DATABASE");
    put(join(data, "tls/key.pem"), "SECRET-PRIVATE-KEY");
    put(
      join(data, "operating-mode.json"),
      scenario.leaks
        ? '{"mode": "remote", "pins": {"h": SECRET-PIN}}'
        : JSON.stringify({
            mode: "remote",
            address: "https://secret-host.lan:4100",
            pins: { "secret-host.lan": "SECRET-PIN" },
            tvPresentation: true,
          })
    );
    put(
      join(data, "renderer-status.json"),
      JSON.stringify({
        run: "run-1",
        version: "0.3.1",
        ...owner,
        navigation: 1,
        startedAt: new Date(now - 60_000).toISOString(),
        state: "ready",
        page: "local",
        at: new Date(now).toISOString(),
        extra: "SECRET-EXTRA",
      })
    );
    put(
      join(data, "helpers/status.json"),
      JSON.stringify({
        schema: 1,
        selected: {
          mpv: {
            origin: "managed",
            version: "v0.40.0",
            path: "/opt/couch-helpers/mpv",
            sha256: "a".repeat(64),
            verifiedAt: "2026-10-19T03:00:00Z",
            latest: "v0.41.0",
            token: "SECRET-HELPER",
          },
          ffmpeg: {
            origin: "system",
            version:
              "ffmpeg version 7.1.1-1+b1 Copyright https://ffmpeg.example/?sig=SECRET-SIG",
            path: "/usr/bin/ffmpeg",
            sha256: null,
            verifiedAt: "2026-10-19T03:00:00Z",
            latest: null,
          },
        },
        managed: {
          mpv: {
            "v0.40.0": {
              sha256: "a".repeat(64),
              installedAt: "2026-10-01T00:00:00Z",
            },
            "v0.41.0": { sha256: null, installedAt: null },
          },
        },
      })
    );
    mkdirSync(join(data, "logs"));
    if (scenario.hang) execFileSync("mkfifo", [join(data, "logs/couch.log")]);
    else
      put(
        join(data, "logs/couch.log"),
        [
          "2026-10-19T20:00:00.000Z main info: Couch 0.3.1 run run-1 pid 4242 log 2",
          "2026-10-19T20:00:01.000Z device online Living Room",
          "COUCH_HOST_TOKEN=SECRET-RAW Authorization: Bearer SECRET-BEARER",
          "2026-10-19T20:01:00.000Z playback abcd1234 Synced on Living Room (buffered), Kitchen",
          "2026-10-19T20:02:00.000Z player error abcd1234 on Living Room host=media.example: 403 at https://media.example/a.m3u8?sig=SECRET-SIGNED",
          "2026-10-19T20:03:00.000Z main error: Couldn't reach Couch host=other-couch.lan: token=SECRET-MAIN /home/SECRET-USER/x",
        ].join("\n") + "\n"
      );
    mkdirSync(bin);
    const command = (name: string, body: string) =>
      writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    command(
      "dpkg-query",
      scenario.leaks
        ? `printf '%b\\n' ${JSON.stringify(leaks.stderr)} >&2; exit 1`
        : "echo -n 0.3.1"
    );
    command(
      "systemctl",
      `case "$*" in
      "--user show couch-tv.service"*) printf 'ActiveState=active\\nSubState=running\\nMainPID=${owner.pid}\\nNRestarts=1\\nResult=success\\nExecMainStartTimestamp=Sun 2026-10-19 20:00:00 UTC\\n' ;;
      "--user show-environment") printf 'DISPLAY=:0\\nXAUTHORITY=/var/lib/couch/.Xauthority\\nCOUCH_HOST_TOKEN=SECRET-SESSION-ENV\\n' ;;
      "is-enabled couch-update.timer") echo masked; exit 1 ;;
    esac`
    );
    command(
      "xrandr",
      '[[ $DISPLAY = :0 && -z $COUCH_HOST_TOKEN ]] || exit 1\nprintf "HDMI-A-1 connected primary 1920x1080+0+0 (normal) 1600mm x 900mm\\n   3840x2160     60.00 +\\n   1920x1080     60.00*   50.00\\neDP-1 disconnected (normal)\\n"'
    );
    command(
      "pactl",
      scenario.hang
        ? `echo $$ >> ${JSON.stringify(join(directory, "pids"))}; exec sleep 30`
        : 'case "$1" in get-default-sink) echo bluez_output.AA_BB_CC_DD_EE_FF.1 ;; list) printf "1\\tbluez_output.AA_BB_CC_DD_EE_FF.1\\tPipeWire\\ts16le 2ch 48000Hz\\tRUNNING\\n2\\talsa_output.pci-0000_00_1f.3.hdmi-stereo\\tPipeWire\\ts32le 2ch 48000Hz\\tSUSPENDED\\n" ;; esac'
    );
    const started = Date.now();
    const child = spawn(
      process.execPath,
      [diagnose, ...(json ? ["--json"] : []), data, "complete"],
      {
        env: {
          ...process.env,
          PATH: `${bin}:${path}`,
          COUCH_DIAGNOSE_ROOT: root,
          COUCH_HOST_TOKEN: "SECRET-ENV-TOKEN",
          COUCH_ADMIN_RECOVERY_CODE: "SECRET-RECOVERY",
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const code = await firstOf(once(child, "close"));
    assert.equal(code, 0, stderr);
    for (const secret of secrets)
      assert.ok(
        !stdout.includes(secret) && !stderr.includes(secret),
        `The report must not contain ${secret}:\n${stdout}\n${stderr}`
      );
    const running = existsSync(join(directory, "pids"))
      ? readFileSync(join(directory, "pids"), "utf8")
          .trim()
          .split("\n")
          .map(Number)
          .filter(alive)
      : [];
    for (const pid of running) process.kill(pid, "SIGKILL");
    return {
      stdout,
      elapsed: Date.now() - started,
      running,
      owner,
    };
  } finally {
    service.kill("SIGKILL");
    rmSync(directory, { recursive: true, force: true });
  }
}

void test(
  "a report names the installed tuple and observations, and leaves every secret out",
  options,
  async () => {
    const { stdout, owner } = await report();
    const result = jsonIn<Report>(stdout);
    const observed = <Name extends keyof Observed>(name: Name) => {
      assert.equal(
        result.observations[name].status,
        "observed",
        `${name}: ${JSON.stringify(result.observations[name])}`
      );
      return result.observations[name].value;
    };
    assert.equal(result.schema, "couch-evidence/1");
    assert.equal(result.kind, "diagnose");
    assert.equal(result.setup, "complete");
    assert.equal(result.runtime.node, process.versions.node);
    assert.deepEqual(observed("package"), { version: "0.3.1" });
    assert.deepEqual(observed("environment").os, {
      id: "debian",
      version: "13",
      name: "Debian GNU/Linux 13 (trixie)",
    });
    assert.deepEqual(observed("environment").gpus, [
      { vendor: "8086", device: "9bc4", driver: "i915" },
    ]);
    assert.deepEqual(observed("service"), {
      active: "active",
      sub: "running",
      pid: owner.pid,
      restarts: 1,
      result: "success",
      since: "Sun 2026-10-19 20:00:00 UTC",
    });
    assert.equal(
      observed("health").ok,
      false,
      "The service's process here is not Couch"
    );
    assert.match(
      observed("health").error,
      /^Error: /u,
      "The check's error, not Node's version line"
    );
    assert.deepEqual(observed("mode"), {
      mode: "remote",
      tvPresentation: true,
    });
    assert.deepEqual(observed("window"), {
      state: "ready",
      page: "local",
      navigation: 1,
      reason: null,
      run: "run-1",
      version: "0.3.1",
      startedAt: new Date(now - 60_000).toISOString(),
      at: new Date(now).toISOString(),
      current: true,
    });
    const helpers = observed("helpers");
    assert.deepEqual(helpers.selected.mpv, {
      origin: "managed",
      version: "v0.40.0",
      sha256: "a".repeat(64),
      verifiedAt: "2026-10-19T03:00:00.000Z",
      latest: "v0.41.0",
    });
    assert.equal(helpers.selected.ffmpeg.origin, "system");
    assert.deepEqual(helpers.managed.mpv[0], {
      version: "v0.40.0",
      installedAt: "2026-10-01T00:00:00.000Z",
    });
    const update = observed("update");
    assert.equal(update.outcome, "rolled-back");
    assert.match(update.error, /updates\.example/u);
    assert.deepEqual(observed("timer"), { state: "masked" });
    assert.deepEqual(observed("display").connectors, [
      {
        connector: "HDMI-A-1",
        status: "connected",
        enabled: "enabled",
        preferred: "3840x2160",
      },
    ]);
    assert.deepEqual(observed("display").screens, [
      { output: "HDMI-A-1", primary: true, mode: "1920x1080", refresh: 60 },
    ]);
    assert.equal(observed("audio").defaultSink, "bluez_output.[address].1");
    assert.deepEqual(
      observed("audio").sinks.map((sink) => sink.state),
      ["RUNNING", "SUSPENDED"]
    );
    const log = observed("log");
    assert.deepEqual(log.run, {
      at: "2026-10-19T20:00:00.000Z",
      version: "0.3.1",
      run: "run-1",
      file: 2,
    });
    assert.deepEqual(log.delivery, {
      at: "2026-10-19T20:01:00.000Z",
      route: "Synced",
      buffered: true,
      unavailable: false,
    });
    assert.deepEqual(log.playerErrors, {
      count: 1,
      hosts: ["media.example"],
      last: "2026-10-19T20:02:00.000Z",
    });
    assert.equal(log.errors.length, 1);
    assert.deepEqual(result.summary, {
      service: "active",
      core: "failed",
      window: "ready",
    });
    assert.deepEqual(result.measured, []);
    assert.ok(
      result.untested.includes("audible output") &&
        result.untested.includes("physical remote input")
    );
  }
);

void test(
  "one hung observation times out alone without holding up the report",
  options,
  async () => {
    const { stdout, elapsed, running } = await report({ hang: true });
    const result = jsonIn<Report>(stdout);
    assert.equal(result.observations.audio.status, "timeout");
    assert.equal(result.observations.log.status, "unavailable");
    for (const name of [
      "package",
      "service",
      "window",
      "helpers",
      "update",
      "display",
      "environment",
    ] as const)
      assert.equal(result.observations[name].status, "observed", name);
    assert.ok(elapsed < 10_000, `The report took ${elapsed} ms`);
    assert.deepEqual(
      running,
      [],
      "A timed-out command must not outlive the report"
    );
  }
);

void test(
  "credentials in failures, damaged records and command errors never reach either report",
  options,
  async () => {
    const told = await report({ leaks: true });
    const result = jsonIn<Report>(told.stdout);
    assert.equal(result.observations.package.status, "unavailable");
    assert.match(
      present(result.observations.package.reason),
      /^dpkg-query: \{"\[credentials\]\} \[credentials\] \[credentials\] +\[path\]$/u
    );
    assert.match(
      result.observations.update.value.error,
      /^Couch 0\.3\.2 is unhealthy: /u
    );
    assert.equal(
      (result.observations.update.value.error.match(/\[credentials\]/gu) ?? [])
        .length,
      6,
      result.observations.update.value.error
    );
    assert.deepEqual(result.observations.mode, {
      ...result.observations.mode,
      status: "unavailable",
      reason: "The record is not valid JSON.",
    });
    const { stdout } = await report({ leaks: true }, false);
    assert.match(
      stdout,
      /^Package: unavailable \(dpkg-query: \{"\[credentials\]\} \[credentials\]/mu
    );
    assert.match(
      stdout,
      /^Updates: last auto run rolled-back 0\.3\.2 at .*: Couch 0\.3\.2 is unhealthy: /mu
    );
  }
);
