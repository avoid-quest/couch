import { expect, test, spyOn } from "bun:test";

import * as Sentry from "@sentry/node";

import {
  appDiagnostic,
  logAppError,
  reportAppErrors,
} from "../app/diagnostics";
import { redact } from "../packaging/tv/redact.js";
import { logCrash, logPlaybackError } from "../src/server/playback-log";
import { sentryOptions } from "../src/shared/sentry";
import { present } from "./values.fixture";

test("Sentry spans keep route timings without the device address or pairing link", () => {
  const link =
    "https://living-room.example:4100/pair/tv?token=private#pair=123456";
  const attributes: Record<string, unknown> = {
    "url.full": link,
    "url.query": "token=private",
    "url.fragment": "pair=123456",
    "server.address": "living-room.example",
    "network.local.address": "192.0.2.1",
    "client.port": 4242,
    "user_agent.original": "another device",
    "http.response.status_code": 200,
  };
  const span = sentryOptions.beforeSendSpan({ name: link, attributes });
  expect(span.name).toBe("/pair/tv");
  expect(span.attributes).toEqual({
    "url.full": "/pair/tv",
    "http.response.status_code": 200,
  });
});

test("Sentry timings discard private path segments and keep recognized Couch routes", () => {
  const span = sentryOptions.beforeSendSpan({
    name: "GET /api/synthetic-private-title",
    attributes: {
      "url.full": "https://media.example/films/private.m3u8?signature=secret",
      "url.path": "/pair/tv/123456",
      "sentry.segment.name": "GET /api/health",
    },
  });
  expect(span.name).toBe("GET [Filtered]");
  expect(span.attributes).toEqual({
    "url.full": "[Filtered]",
    "url.path": "[Filtered]",
    "sentry.segment.name": "GET /api/health",
  });
});

test("app evidence keeps only hosts for complete URL tokens, including embedded separators", () => {
  for (const separator of ["", "\n", "\u2028"]) {
    for (const quote of ["", "'"]) {
      const line = appDiagnostic(
        "main",
        "error",
        `Input refused ${quote}https://synthetic-user:synthetic-password@media.example/movie's/private?sig=synthetic${separator}suffix${quote}`
      );
      expect(line).toContain("media.example");
      for (const value of [
        "https://",
        "synthetic",
        "movie",
        "private",
        "sig=",
        "suffix",
      ])
        expect(line).not.toContain(value);
      expect(line).not.toMatch(/[\p{Cc}\u2028\u2029]/u);
    }
  }
});

test("app evidence redacts explicit credentials and filesystem paths", () => {
  for (const value of [
    "Authorization: Bearer synthetic-secret",
    "Cookie: session=synthetic-secret",
    "Bearer synthetic-secret",
    "password='synthetic secret'",
    'token="synthetic secret"',
    "api_key=synthetic-secret",
    "sig=synthetic-secret",
    "/Users/synthetic/private.txt",
    "C:\\Users\\synthetic\\private.txt",
    "\\\\server\\synthetic\\private.txt",
    "./synthetic/private.txt",
    "file:///Users/synthetic/private.txt",
    "data:text/plain,synthetic-secret",
    "blob:https://media.example/synthetic-secret",
  ]) {
    const line = appDiagnostic("update", "error", `Input refused ${value}`);
    expect(line).toContain("Input refused");
    expect(line).not.toContain("synthetic");
    expect(line).not.toContain("private.txt");
  }
});

test("updater cache messages redact unquoted paths containing spaces", () => {
  for (const path of [
    "/Users/review name/synthetic-update.zip",
    "C:\\Users\\review name\\synthetic-update.exe",
  ]) {
    const line = appDiagnostic(
      "update",
      "info",
      `Update has already been downloaded to ${path}).`
    );
    expect(line).not.toMatch(/review|name|synthetic-update/u);
  }
});

test("app evidence consumes quoted paths and embedded controls before flattening", () => {
  for (const separator of [" ", "'", '"', "\n", "\u2028"]) {
    for (const path of [
      `/Users/review/private${separator}synthetic-file.txt`,
      `C:\\Users\\review${separator}synthetic-file.txt`,
    ]) {
      for (const quote of ["'", '"']) {
        const line = appDiagnostic(
          "renderer",
          "error",
          `ENOENT: open ${quote}${path}${quote}; refused https://user:pass@media.example/private?sig=synthetic`
        );
        expect(line).toContain("media.example");
        expect(line).not.toMatch(/synthetic|private|review|user:pass/u);
      }
    }
  }
});

test("app evidence redacts JSON credential keys and escaped HTTP error descriptions", () => {
  for (const key of [
    "token",
    "password",
    "secret",
    "api_key",
    "sig",
    "credentials",
  ]) {
    for (const value of [
      "synthetic-credential",
      'synthetic-before"synthetic-after',
      "synthetic-before\\synthetic-after",
    ]) {
      const json = JSON.stringify({ [key]: value, status: 401 });
      for (const message of [
        json,
        JSON.stringify(json),
        `{'${key}':'synthetic credential'}`,
      ]) {
        expect(
          appDiagnostic("update", "error", `Response: ${message}`)
        ).not.toContain("synthetic");
      }
    }
  }
});

test("prefixed credential keys and PINs, quoted values with spaces, home paths and hardware addresses are redacted", () => {
  for (const message of [
    '{"token":"synthetic"}',
    'password="two synthetic words"',
    "access_token=synthetic",
    "x-api-key: synthetic",
    "client_secret='synthetic value'",
    "open ~/synthetic/x",
    "\x1b[31m/home/synthetic/file",
    "\x1b[2K/home/synthetic/file",
    "error\x1b[31m/home/synthetic/file",
    "error\x1b[0mC:\\Users\\synthetic",
    '{"pin":"synthetic","pairing_pin":"synthetic"}',
    'pin="synthetic 1"',
    "pin: synthetic",
    '"pins": {"host":"synthetic"}',
    "sink bluez_output.AA_BB_CC_DD_EE_F0.1",
  ]) {
    const line = redact(`Failed: ${message}`);
    expect(line).not.toContain("synthetic");
    expect(line).not.toContain("AA_BB");
  }
});

test("Main reports its own errors to Sentry redacted, and leaves the page's to the page", () => {
  const reports: string[] = [];
  reportAppErrors((component, message) =>
    reports.push(`${component}: ${message}`)
  );
  const quiet = spyOn(console, "error").mockImplementation(() => {});
  try {
    logAppError(
      "update",
      "Couldn't download https://cdn.example/couch.zip?token=synthetic"
    );
    logAppError("renderer", "host=localhost: Uncaught Error: synthetic");
  } finally {
    quiet.mockRestore();
    reportAppErrors(undefined);
  }
  expect(reports).toEqual(["update: Couldn't download cdn.example"]);
});

test("Sentry reports drop device and Couch network addresses but keep media hosts", () => {
  const cases: [string, string][] = [
    [
      "Couldn't reach Couch host=10.10.2.96: refused by [fe80::1] for video-edge.example",
      "Couldn't reach Couch host=[address]: refused by [address] for video-edge.example",
    ],
    [
      "connect ECONNREFUSED fd12:3456::7:8096, EHOSTUNREACH fe80::1c2b:3a4d%en0",
      "connect ECONNREFUSED [address], EHOSTUNREACH [address]",
    ],
    [
      "connect ECONNREFUSED 2a02:1210:5c3e:9a00:1c2b:3aff:fe4d:5e6f:8096 via fd12:3456:aa:bb:cc:dd:ee:ff",
      "connect ECONNREFUSED [address] via [address]",
    ],
    [
      "[in#0/hls @ 0x7f8b] Error opening input [0:a] at 12:34:56, type video/mp4",
      "[in#0/hls @ 0x7f8b] Error opening input [0:a] at 12:34:56, type video/mp4",
    ],
    [
      "Decoder [aac] failed: open '/Users/someone/x.mp4'",
      "Decoder [aac] failed: open [path]",
    ],
    [
      "connect ECONNREFUSED fe80::1:32400 or ::1:56065 or ::ffff:192.168.1.20:32400",
      "connect ECONNREFUSED [address] or [address] or [address]:32400",
    ],
    [
      "connect ECONNREFUSED fe80::aa:bb:cc:dd:ee:01:32400",
      "connect ECONNREFUSED [address]",
    ],
    [
      "Error opening input file C:/Users/someone/Videos/a.mkv.",
      "Error opening input file [path]",
    ],
    [
      "Error opening input file file:/Users/someone/a.mp4.",
      "Error opening input file file:[path]",
    ],
    ["open '/Users/someone/Movies/Cut short (2024)/a.mk", "open '[path]"],
    ["HTTP/1.1 403 for video/mp4", "HTTP/1.1 403 for video/mp4"],
    ["video\x1b[0m/mp4 is unsupported", "video/mp4 is unsupported"],
  ];
  for (const [message, reported] of cases)
    expect(sentryOptions.beforeSend({ message }).message).toBe(reported);
});

test("a reported playback failure names neither the device nor a network address", async () => {
  const sent: string[] = [];
  Sentry.init({
    ...sentryOptions,
    dsn: "https://public@sentry.example/1",
    defaultIntegrations: false,
    transport: () => ({
      send: (envelope) =>
        Promise.try(() => {
          sent.push(JSON.stringify(envelope));
          return {};
        }),
      flush: () => Promise.resolve(true),
    }),
  });
  const quiet = spyOn(console, "log").mockImplementation(() => {});
  try {
    logPlaybackError(
      "playback-1",
      "on Living room TV",
      "web:http://192.168.1.27/stream?sig=private-signature",
      "Alice's iPad can't play this format. Refused by http://192.168.1.27/stream?sig=private-signature"
    );
    logPlaybackError(
      "playback-1",
      "on Couch",
      undefined,
      "Couch couldn't prepare this picture."
    );
    await Sentry.flush(1000);
  } finally {
    quiet.mockRestore();
    await Sentry.close();
  }
  expect(sent).toHaveLength(2);
  expect(sent[0]).toContain(
    "This device can't play this format. Refused by [address]"
  );
  expect(sent[1]).toContain("Couch couldn't prepare this picture.");
  expect(sent[0]).not.toMatch(/Living room|Alice|192\.168|private-signature/u);
});

test("an error nobody expected says by file and line where it arose, and names nobody", () => {
  const error = new Error(
    "spawn C:\\Users\\Anna Lee\\Couch\\ffmpeg.exe EMFILE"
  );
  error.stack = [
    `Error: ${error.message}`,
    "    at advance (file:///C:/Users/Anna%20Lee/Couch/audio-worker.mjs:12:34)",
    "    at tick (C:\\Users\\Anna\\Couch\\main.js:56:78)",
    "    at C:\\Users\\Anna Lee\\Couch\\main.js:90:12",
    "    at start (/home/anna/couch/build/main.mjs:3:4)",
  ].join("\n");
  const logged: string[] = [];
  const failure = spyOn(console, "error").mockImplementation(
    (...parts) => void logged.push(parts.join(" "))
  );
  try {
    logCrash("Synced sound", error);
  } finally {
    failure.mockRestore();
  }
  expect(logged[0]).not.toMatch(/anna|lee/iu);
  expect(logged[0]).toMatch(
    /advance.*audio-worker\.mjs:12:34.*main\.js:56:78.*main\.mjs:3:4/u
  );
});

test("error reporting keeps the Chromium features that Couch turned on", async () => {
  const bundle = await Bun.build({
    entrypoints: ["app/sentry.ts"],
    target: "node",
    format: "cjs",
    external: ["electron"],
  });
  if (!bundle.success)
    throw new AggregateError(bundle.logs, "The app's Sentry did not build.");
  const script = `
    const { EventEmitter } = require("node:events");
    process.versions.electron = "45.0.0";
    const switches = new Map([["enable-features", "CouchFeature"]]);
    const app = Object.assign(new EventEmitter(), {
      name: "Couch",
      getName: () => "Couch",
      getVersion: () => "0.0.0",
      getAppPath: () => process.cwd(),
      isReady: () => false,
      whenReady: () => new Promise(() => {}),
      commandLine: {
        getSwitchValue: (name) => switches.get(name) ?? "",
        appendSwitch: (name, value) => switches.set(name, value),
      },
    });
    const electron = {
      app,
      autoUpdater: new EventEmitter(),
      ipcMain: Object.assign(new EventEmitter(), { handle() {} }),
      powerMonitor: new EventEmitter(),
      screen: new EventEmitter(),
    };
    const module = { exports: {} };
    new Function("module", "exports", "require", await Bun.stdin.text())(
      module, module.exports, (name) => (name === "electron" ? electron : require(name)),
    );
    module.exports.setDesktopReporting(true);
    console.log(switches.get("enable-features"));
    process.exit(0);
  `;
  const child = Bun.spawnSync([process.execPath, "-e", script], {
    env: {
      ...process.env,
      COUCH_SENTRY_DESKTOP_DSN: "https://key@localhost/1",
    },
    stdin: Buffer.from(await present(bundle.outputs[0]).text()),
  });
  expect(child.stdout.toString().trim()).toBe(
    "CouchFeature,DocumentPolicyIncludeJSCallStacksInCrashReports"
  );
});
