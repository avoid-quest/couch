import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import type { ResolvedUpdateFileInfo } from "electron-updater";

import { build } from "../package.json";

test("Node loads the afterPack hook as electron-builder does", () => {
  const builder = dirname(
    createRequire(
      Bun.resolveSync("electron-builder/package.json", import.meta.dir)
    ).resolve("app-builder-lib/package.json")
  );
  const script = `require(${JSON.stringify(join(builder, "helpers/dynamic-import.js"))}).dynamicImportMaybe(${JSON.stringify(resolve(build.afterPack))}).then(hook => process.exit(typeof (hook.default ?? hook) === "function" ? 0 : 2))`;
  const result = Bun.spawnSync(["node", "-e", script], { stderr: "pipe" });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});

test("Mac update metadata merges architectures and the updater selects the matching zip", async () => {
  const require = createRequire(
    Bun.resolveSync("electron-builder/package.json", import.meta.dir)
  );
  const builder = dirname(require.resolve("app-builder-lib/package.json"));
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- The builder keeps this to itself, so it has no type.
  const updateInfo: {
    writeUpdateInfoFiles: (tasks: object[], packager: object) => Promise<void>;
  } = require(join(builder, "out/publish/updateInfoBuilder.js"));
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- This is the builder's own copy, found by its address, so it has no type.
  const yaml: {
    load: (text: string) => { files: { sha512: string; url: string }[] };
  } = createRequire(join(builder, "package.json"))("js-yaml");
  const { MacUpdater } = await import("electron-updater/out/MacUpdater.js");
  class MacFiles extends MacUpdater {
    static forArch(files: ResolvedUpdateFileInfo[], isArm: boolean) {
      return MacUpdater.filterFilesForArch(files, isArm);
    }
  }
  const { findFile } =
    await import("electron-updater/out/providers/Provider.js");
  const directory = await mkdtemp(join(tmpdir(), "couch-mac-feed-"));
  try {
    for (const [channel, version] of [
      ["latest", "1.0.0"],
      ["preview", "1.1.0-preview.1"],
    ]) {
      const file = join(directory, `${channel}-mac.yml`);
      const expected = ["x64", "arm64"].flatMap((arch) =>
        ["dmg", "zip"].map((ext) => `Couch-${version}-${arch}.${ext}`)
      );
      const tasks = expected.map((url, index) => ({
        file,
        arch: index < 2 ? 1 : 3,
        publishConfiguration: {
          provider: "github",
          owner: "avoid-quest",
          repo: "couch",
          channel,
        },
        info: {
          version,
          files: [{ url, sha512: `hash-${index}`, size: index + 100 }],
          path: url,
          sha512: `hash-${index}`,
        },
      }));
      await updateInfo.writeUpdateInfoFiles(tasks, {
        emitArtifactCreated: () => Promise.resolve(),
      });
      const info = yaml.load(await readFile(file, "utf8"));
      expect(info.files.map((entry) => entry.url).toSorted()).toEqual(
        expected.toSorted()
      );
      const files = info.files.map((entry) => ({
        url: new URL(entry.url, "https://example.com/"),
        info: entry,
      }));
      for (const [arm, arch] of [
        [false, "x64"],
        [true, "arm64"],
      ] as const) {
        const selected = findFile(MacFiles.forArch(files, arm), "zip", [
          "pkg",
          "dmg",
        ]);
        expect(selected?.url.pathname).toBe(`/Couch-${version}-${arch}.zip`);
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
