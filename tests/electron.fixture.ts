import electron from "electron";

const path: unknown = electron;
if (typeof path !== "string")
  throw new Error("Run this outside Electron: it starts Electron itself.");

export const electronPath = path;
