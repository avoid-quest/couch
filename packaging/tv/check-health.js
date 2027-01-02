import { readFile, readdir, readlink, stat } from "node:fs/promises";
import process from "node:process";
const [pid, data] = process.argv.slice(2);
const app = process.execPath;
if (!/^[1-9][0-9]*$/u.test(pid ?? ""))
  throw new Error("The TV service has no Couch process.");
const couch = await stat(`/proc/${pid}`);
const self = await stat("/proc/self");
if (couch.uid !== self.uid || (await readlink(`/proc/${pid}/exe`)) !== app)
  throw new Error("The service is not running the installed Couch.");
const threads = await readdir(`/proc/${pid}/task`);
const started = await Promise.all(
  threads.map((thread) =>
    readFile(`/proc/${pid}/task/${thread}/children`, "utf8").catch(() => "")
  )
);
const children = started.join(" ").trim().split(/\s+/u);
const services = await Promise.all(
  children.filter(Boolean).map(async (candidate) => {
    try {
      if ((await readlink(`/proc/${candidate}/exe`)) !== app) return null;
      const command = await readFile(`/proc/${candidate}/cmdline`, "utf8");
      return command.includes("node.mojom.NodeService") ? candidate : null;
    } catch {
      return null;
    }
  })
);
const child = services.find(Boolean);
const mode = await readFile(`${data}/operating-mode.json`, "utf8").then(
  (text) => JSON.parse(text).mode ?? null,
  () => null
);
if (!child && mode === "remote") {
  process.stdout.write(`${JSON.stringify({ mode, appPid: Number(pid) })}\n`);
  process.exit(0);
}
if (!child) throw new Error("Couch Core has not started.");
const open = await readdir(`/proc/${child}/fd`);
const descriptors = open.map((fd) => `/proc/${child}/fd/${fd}`);
const database = await stat(`${data}/couch.sqlite`);
const files = await Promise.all(
  descriptors.map((fd) =>
    readlink(fd)
      .then((target) => (target.endsWith("/couch.sqlite") ? stat(fd) : null))
      .catch(() => null)
  )
);
if (
  !files.some((file) => file?.dev === database.dev && file.ino === database.ino)
)
  throw new Error("Couch Core is using another data directory.");
const sockets = new Set(
  await Promise.all(
    descriptors.map(async (fd) => {
      try {
        const target = await readlink(fd);
        return /^socket:\[(?<inode>\d+)\]$/u.exec(target)?.groups.inode;
      } catch {
        return null;
      }
    })
  )
);
const connections = await readFile(`/proc/${child}/net/tcp`, "utf8");
const listeners = connections
  .trim()
  .split("\n")
  .slice(1)
  .map((line) => line.trim().split(/\s+/u))
  .filter(
    (fields) =>
      fields[3] === "0A" &&
      fields[1].startsWith("0100007F:") &&
      sockets.has(fields[9])
  );
if (!listeners.length) throw new Error("Couch Core has no loopback listener.");
const finished = new AbortController();
const signal = AbortSignal.any([finished.signal, AbortSignal.timeout(3000)]);
try {
  await Promise.any(
    listeners.map(async (listener) => {
      const origin = `http://127.0.0.1:${Number.parseInt(listener[1].split(":")[1], 16)}`;
      const response = await fetch(`${origin}/api/health`, {
        signal,
        redirect: "error",
      });
      const health = response.ok && (await response.json());
      if (health?.ok !== true) throw new Error("Not a healthy Core API.");
    })
  );
} catch {
  throw new Error("Couch Core is unhealthy.");
} finally {
  finished.abort();
}
process.stdout.write(
  `${JSON.stringify({
    mode: mode ?? "local",
    appPid: Number(pid),
    corePid: Number(child),
  })}\n`
);
