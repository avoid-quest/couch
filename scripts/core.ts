import { watch } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import createSentrySDK from "sentry";

import { sentryDefines, uploadSourceMaps } from "./sentry";

export const coreBundle = "build/core.mjs";
const workerBundle = "build/audio-worker.mjs";

async function bunBundleText(
  result: Bun.BuildOutput,
  output: string,
  project: string
) {
  const [code] = result.outputs;
  if (!code) throw new Error(`${output} came out empty`);
  const bundle = await code.text();
  const map = result.outputs.find((file) => file.kind === "sourcemap");
  if (!map) return bundle;
  const directory = await mkdtemp(join(tmpdir(), "couch-sourcemaps-"));
  try {
    const file = join(directory, basename(output));
    await Bun.write(file, bundle);
    await Bun.write(`${file}.map`, map);
    await createSentrySDK({ project }).sourcemap.upload({ directory });
    return await Bun.file(file).text();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function coreBundleText(
  entry: string,
  output: string,
  identity: string | undefined
) {
  const result = await Bun.build({
    entrypoints: [entry],
    target: "node",
    format: "esm",
    naming: basename(output),
    sourcemap:
      identity && output === coreBundle && uploadSourceMaps ? "linked" : "none",
    define: {
      ...sentryDefines("core", identity ? "production" : "development"),
      ...(identity ? { COUCH_BUILD_INFO: identity } : {}),
    },
  });
  if (!result.success)
    throw new AggregateError(result.logs, `${entry} build failed`);
  return bunBundleText(result, output, "couch-core");
}

const isBuilt = async (output: string, bundle: string) =>
  bundle === (await readFile(output, "utf8").catch(() => null));

export async function buildCore(identity?: string) {
  const [worker, core] = await Promise.all([
    coreBundleText("src/server/audio-worker.ts", workerBundle, identity),
    coreBundleText("src/main.ts", coreBundle, identity),
  ]);
  const isWorkerBuilt = await isBuilt(workerBundle, worker);
  if (!isWorkerBuilt) await Bun.write(workerBundle, worker);
  if (!isWorkerBuilt || !(await isBuilt(coreBundle, core)))
    await Bun.write(coreBundle, core);
}

async function buildAppPart(
  entry: string,
  format: "esm" | "cjs",
  output: string
) {
  const result = await Bun.build({
    entrypoints: [entry],
    target: "node",
    format,
    naming: basename(output),
    sourcemap: entry === "app/main.ts" && uploadSourceMaps ? "linked" : "none",
    external: ["electron"],
    define: sentryDefines("desktop", "production"),
  });
  if (!result.success)
    throw new AggregateError(result.logs, `${entry} build failed`);
  await Bun.write(output, await bunBundleText(result, output, "couch-desktop"));
}

export const buildApp = () =>
  Promise.all([
    buildAppPart("app/main.ts", "esm", "build/main.mjs"),
    buildAppPart(
      "app/native-input-process.ts",
      "esm",
      "build/native-input.mjs"
    ),
    buildAppPart("app/preload.ts", "cjs", "build/preload.cjs"),
  ]);

async function rebuild() {
  try {
    await buildCore();
  } catch (error) {
    process.stderr.write(`${Bun.inspect(error)}\n`);
  }
}

export function watchCore() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch("src", { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => void rebuild(), 100);
  });
}

if (import.meta.main) {
  await buildCore();
  if (process.argv.includes("--watch")) {
    watchCore();
    const node = Bun.spawn(["node", "--watch", coreBundle], {
      stdio: ["inherit", "inherit", "inherit"],
    });
    process.exit(await node.exited);
  }
}
