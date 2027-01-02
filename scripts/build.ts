import { build as viteBuild } from "vite";

import { version } from "../package.json";
import { buildApp, buildCore, coreBundle } from "./core";

const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"])
  .stdout.toString()
  .trim();
const dirty =
  Bun.spawnSync(["git", "status", "--porcelain"]).stdout.toString().trim() !==
  "";
const buildInfo = JSON.stringify({
  version,
  revision: /^[a-f0-9]{40}$/u.test(revision) ? revision : null,
  dirty,
  dataFormat: 1,
  packaged: false,
});
await Bun.write("build/build-info.json", buildInfo);

await viteBuild();
await buildCore(buildInfo);
await buildApp();
process.stdout.write(
  `Built the frontend into dist, Core into ${coreBundle} and the app into build/main.mjs\n`
);
