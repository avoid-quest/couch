import { execFile } from "node:child_process";
import { promisify } from "node:util";

export async function systemCommand(file: string, args: string[]) {
  const { stdout } = await promisify(execFile)(file, args, {
    encoding: "utf8",
    timeout: 3000,
    maxBuffer: 64 * 1024,
    windowsHide: true,
  });
  return stdout;
}
