import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { strToU8, zipSync } from "fflate";

import { readStatus } from "../src/server/helper-status";
import { createHelperUpdates } from "../src/server/helper-updates";
import {
  checkHelper,
  helper,
  startHelpers,
  useHelper,
  type Helper,
} from "../src/server/helpers";
import { present, statusOf } from "./values.fixture";

const options = { skip: process.platform !== "linux", timeout: 10_000 };
const program = (version: string) => `#!/bin/sh\nprintf '%s\\n' '${version}'\n`;

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "couch-helper-updates-"));
  const bin = join(directory, "bin"),
    helpers = join(directory, "helpers");
  const original = {
    PATH: process.env.PATH,
    COUCH_DATA_DIR: process.env.COUCH_DATA_DIR,
    SSL_CERT_FILE: process.env.SSL_CERT_FILE,
  };
  const timers: ReturnType<typeof setInterval>[] = [],
    interval = globalThis.setInterval;
  t.mock.method(
    globalThis,
    "setInterval",
    (...args: Parameters<typeof setInterval>) => {
      const timer = interval(...args);
      timers.push(timer);
      return timer;
    }
  );
  const updates = createHelperUpdates(helpers);
  t.after(async () => {
    await updates.close();
    for (const timer of timers) clearInterval(timer);
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(directory, { recursive: true, force: true });
  });
  mkdirSync(bin);
  process.env.PATH = bin;
  process.env.COUCH_DATA_DIR = directory;
  t.mock.method(console, "error", () => {});

  const executable = (path: string, version: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, program(version), { mode: 0o755 });
    return path;
  };
  const system = (name: Helper, version: string) =>
    executable(join(bin, name), version);
  const cached = (name: Helper, version: string, output = version) =>
    executable(join(helpers, name, version, name), output);
  system("ffmpeg", "ffmpeg version 7.0");

  const releases = new Map<
    Helper,
    { version: string; data: Uint8Array<ArrayBuffer>; sha256: string }
  >();
  const state = {
    requests: [] as string[],
    offline: false,
    downloadError: false,
  };
  const release = (version: string, failure?: "checksum" | "run") => {
    const binary = strToU8(
      failure === "run"
        ? "#!/bin/sh\nexit 1\n"
        : program(`ffmpeg version ${version}`)
    );
    const data = zipSync({ ffmpeg: binary });
    releases.set("ffmpeg", {
      version,
      data,
      sha256:
        failure === "checksum"
          ? "0".repeat(64)
          : createHash("sha256").update(data).digest("hex"),
    });
  };
  t.mock.method(globalThis, "fetch", (url: string) =>
    Promise.try(() => {
      state.requests.push(url);
      if (state.offline) throw new Error("Network unavailable");
      const build = releases.get("ffmpeg");
      assert.ok(build, `Unexpected release request: ${url}`);
      if (url.endsWith(".sha256")) return new Response(build.sha256);
      if (url.includes("/redirect/latest/")) {
        const response = new Response(null, {
          status: 302,
          headers: {
            location: `https://ffmpeg.martin-riedl.de/build_${build.version}/ffmpeg.zip`,
          },
        });
        Object.defineProperty(response, "url", { value: url });
        return response;
      }
      if (state.downloadError) return new Response(null, { status: 503 });
      return new Response(build.data);
    })
  );
  const start = async () => {
    startHelpers(helpers);
    await helper("ffmpeg");
    state.requests = [];
  };
  const check = async () => {
    await updates.check();
    await updates.close();
    const { items } = await updates.read();
    return items;
  };
  return {
    directory,
    bin,
    helpers,
    updates,
    system,
    cached,
    release,
    state,
    start,
    check,
  };
}

void test(
  "reads are passive, and checks without Core helper setup cannot write to an implicit directory",
  options,
  async (t) => {
    const f = fixture(t);
    assert.deepEqual(await f.updates.read(), {
      status: "idle",
      checkedAt: null,
      items: [],
    });
    assert.equal(existsSync(f.helpers), false);
    assert.equal(await statusOf(f.updates.check()), "checking");
    await f.updates.close();
    const result = await f.updates.read();
    assert.equal(result.status, "done");
    assert.ok(result.checkedAt);
    assert.equal(result.items.length, 1);
    for (const item of result.items) {
      assert.equal(item.status, "error");
      assert.match(present(item.error), /have not been started/u);
      assert.equal(item.version, null);
    }
    assert.deepEqual(f.state.requests, []);
    assert.equal(existsSync(f.helpers), false);
  }
);

void test(
  "only manual checks refresh compatible managed FFmpeg, retaining copies in use",
  options,
  async (t) => {
    const f = fixture(t);
    rmSync(join(f.bin, "ffmpeg"));
    const older = f.cached("ffmpeg", "7.0", "ffmpeg version 7.0");
    f.release("8.0");
    await f.start();
    await checkHelper("ffmpeg");
    assert.deepEqual(
      f.state.requests,
      [],
      "startup and daily selection only check compatibility"
    );
    const using = await useHelper("ffmpeg");
    t.after(() => using.release());
    const items = await f.check();
    assert.deepEqual(
      items.map((item) => [item.version, item.status, item.origin]),
      [["8.0", "updated", "managed"]]
    );
    assert.ok(
      existsSync(older),
      "an update keeps the executable a running extraction uses"
    );
    const { selected } = await readStatus(f.helpers);
    assert.ok(selected.ffmpeg?.sha256);
    using.release();
    const all = await f.check();
    assert.deepEqual(
      all.map((item) => item.status),
      ["current"]
    );
    assert.equal(
      existsSync(older),
      false,
      "a later check prunes the released copy"
    );
  }
);

for (const failure of ["download", "checksum", "run"] as const)
  void test(
    `a ${failure} failure retains a working helper and reports the error`,
    options,
    async (t) => {
      const f = fixture(t);
      rmSync(join(f.bin, "ffmpeg"));
      const working = f.cached("ffmpeg", "7.0", "ffmpeg version 7.0");
      await f.start();
      f.release("8.0", failure === "download" ? undefined : failure);
      f.state.downloadError = failure === "download";
      const [item] = await f.check();
      assert.equal(item?.status, "error");
      assert.equal(item?.version, "7.0");
      assert.equal(item?.origin, "managed");
      assert.match(
        item?.error ?? "",
        failure === "download"
          ? /503/u
          : failure === "checksum"
            ? /SHA-256/u
            : /doesn't run/u
      );
      assert.equal(await helper("ffmpeg"), working);
      assert.equal(existsSync(join(f.helpers, "ffmpeg", "8.0")), false);
      const passive = createHelperUpdates(f.helpers);
      const before = readFileSync(join(f.helpers, "status.json"), "utf8"),
        requests = f.state.requests.length;
      const { items } = await passive.read();
      assert.equal(
        items.find((each) => each.name === "ffmpeg")?.status,
        "error",
        "passive status does not call an older fallback current"
      );
      assert.equal(
        readFileSync(join(f.helpers, "status.json"), "utf8"),
        before
      );
      assert.equal(f.state.requests.length, requests);
    }
  );

void test(
  "offline release checks keep the newer managed copy but do not report it current",
  options,
  async (t) => {
    const f = fixture(t);
    rmSync(join(f.bin, "ffmpeg"));
    const cached = f.cached("ffmpeg", "9.0", "ffmpeg version 9.0");
    await f.start();
    f.state.offline = true;
    const [item] = await f.check();
    assert.deepEqual(item, {
      name: "ffmpeg",
      version: "9.0",
      origin: "managed",
      status: "error",
      error: "Network unavailable",
    });
    assert.equal(await helper("ffmpeg"), cached);
  }
);

void test(
  "newer managed copies are not downgraded to the offered release",
  options,
  async (t) => {
    const f = fixture(t);
    rmSync(join(f.bin, "ffmpeg"));
    f.cached("ffmpeg", "9.0", "ffmpeg version 9.0");
    f.release("8.0");
    await f.start();
    const items = await f.check();
    assert.deepEqual(
      items.find((item) => item.name === "ffmpeg"),
      {
        name: "ffmpeg",
        version: "9.0",
        origin: "managed",
        status: "current",
        error: null,
      }
    );
    assert.equal(
      f.state.requests.some((url) => url.includes("/download/")),
      false
    );
  }
);

void test(
  "installed Linux mpv stays system-managed, while an old one reports a required package update",
  options,
  async (t) => {
    const f = fixture(t);
    const mpv = f.system("mpv", "mpv 0.40.0");
    await f.start();
    const all = await f.check();
    assert.deepEqual(
      all.find((item) => item.name === "mpv"),
      {
        name: "mpv",
        version: "mpv 0.40.0",
        origin: "system",
        status: "system",
        error: null,
      }
    );
    f.system("mpv", "mpv 0.34.0");
    const items = await f.check();
    const item = items.find(({ name }) => name === "mpv");
    assert.equal(item?.status, "error");
    assert.match(item?.error ?? "", /Install the mpv package/u);
    assert.equal(readFileSync(mpv, "utf8"), program("mpv 0.34.0"));
    assert.equal(existsSync(join(f.helpers, "mpv")), false);
    assert.deepEqual(
      f.state.requests,
      [],
      "a compatible system FFmpeg and mpv need no release check"
    );
  }
);

void test(
  "an interrupted download or status write is discarded and repaired",
  options,
  async (t) => {
    const f = fixture(t);
    rmSync(join(f.bin, "ffmpeg"));
    const kept = f.cached("ffmpeg", "7.0", "ffmpeg version 7.0");
    f.cached("ffmpeg", "8.0.partial", "ffmpeg version 8.0");
    writeFileSync(
      join(f.helpers, "status.json"),
      '{"schema":1,"selected":{"ffm'
    );
    await f.start();
    assert.equal(await helper("ffmpeg"), kept);
    assert.deepEqual(readdirSync(join(f.helpers, "ffmpeg")), ["7.0"]);
    const { selected } = await readStatus(f.helpers);
    assert.equal(selected.ffmpeg?.version, "7.0");
  }
);

void test(
  "a managed copy that no longer runs is discarded and replaced at startup",
  options,
  async (t) => {
    const f = fixture(t);
    rmSync(join(f.bin, "ffmpeg"));
    writeFileSync(f.cached("ffmpeg", "9.0"), "#!/bin/sh\nexit 1\n");
    f.release("8.0");
    await f.start();
    assert.equal(
      await helper("ffmpeg"),
      join(f.helpers, "ffmpeg", "8.0", "ffmpeg")
    );
    assert.deepEqual(readdirSync(join(f.helpers, "ffmpeg")), ["8.0"]);
  }
);

void test(
  "Couch removes what it kept for yt-dlp and never checks or downloads it",
  options,
  async (t) => {
    const f = fixture(t);
    const leftovers = ["yt-dlp", "hold.json", "pins"].map((entry) =>
      join(f.helpers, entry)
    );
    mkdirSync(join(present(leftovers[0]), "2026.09.01"), { recursive: true });
    mkdirSync(present(leftovers[2]), { recursive: true });
    writeFileSync(present(leftovers[1]), "{}");
    startHelpers(f.helpers);
    await helper("ffmpeg");
    const items = await f.check();
    assert.ok(items.some((item) => item.name === "ffmpeg"));
    assert.ok(
      !items.map((item): string => item.name).includes("yt-dlp"),
      "the updater lists no yt-dlp"
    );
    const deadline = Date.now() + 5_000;
    while (leftovers.some(existsSync) && Date.now() < deadline) await sleep(10);
    assert.deepEqual(leftovers.filter(existsSync), []);
    assert.deepEqual(f.state.requests, [], "nothing is checked or downloaded");
  }
);
