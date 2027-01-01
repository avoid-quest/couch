import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, sep } from "node:path";

import { version } from "../package.json";
import { appUpdateName, type AppManifest } from "../src/shared/updates";

const preview = /-preview\.\d+$/u.test(version);
const options = preview
  ? [
      "-c.productName=Couch Preview",
      "-c.publish.channel=preview",
      "-c.mac.icon=packaging/icons/preview/icon.icns",
      "-c.win.icon=packaging/icons/preview/icon.ico",
      "-c.linux.icon=packaging/icons/preview/icon.png",
      "-c.extraMetadata.icon=packaging/icons/preview/icon.png",
    ]
  : [];
const builder = Bun.spawn(
  [
    "electron-builder",
    "--publish",
    "never",
    ...options,
    ...process.argv.slice(2),
  ],
  { stdio: ["inherit", "inherit", "inherit"] }
);
const code = await builder.exited;
async function appUpdate() {
  const unpacked = ".artifacts/app/win-unpacked";
  const exe = `${preview ? "Couch Preview" : "Couch"}.exe`;
  const asar = "resources/app.asar";
  const hash = async (file: string) =>
    createHash("sha256")
      .update(await readFile(join(unpacked, file)))
      .digest("hex");
  const files: AppManifest["files"] = {};
  for (const entry of await readdir(unpacked, { recursive: true })) {
    const file = entry.split(sep).join("/");
    if (file === exe || file === asar) continue;
    // oxlint-disable-next-line no-await-in-loop -- holds one file in memory at a time
    const about = await stat(join(unpacked, file));
    if (!about.isFile()) continue;
    // oxlint-disable-next-line no-await-in-loop -- holds one file in memory at a time
    files[file] = await hash(file);
  }
  const { size } = await stat(join(unpacked, asar));
  const manifest: AppManifest = {
    version,
    asar: {
      sha256: await hash(asar),
      size,
    },
    files,
  };
  const name = join(".artifacts/app", appUpdateName(version));
  await Bun.write(`${name}.asar`, Bun.file(join(unpacked, asar)));
  await Bun.write(`${name}.json`, JSON.stringify(manifest, null, 2));
}

if (code === 0 && process.argv.includes("--win")) await appUpdate();
process.exit(code);
