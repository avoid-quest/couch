import electron from "electron";

const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
const child = Bun.spawn(
  [electron as unknown as string, ".", ...process.argv.slice(2)],
  {
    env,
    stdio: ["inherit", "inherit", "inherit"],
  }
);
process.exit(await child.exited);
