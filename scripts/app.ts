import electron from "electron";

const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
const executable: unknown = electron;
if (typeof executable !== "string") throw new Error("Electron is missing.");
const child = Bun.spawn([executable, ".", ...process.argv.slice(2)], {
  env,
  stdio: ["inherit", "inherit", "inherit"],
});
process.exit(await child.exited);
