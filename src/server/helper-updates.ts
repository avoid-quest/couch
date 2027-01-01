import type { HelperUpdate, HelperUpdates } from "../shared/helper-updates";
import { messageOf } from "../shared/message-of";
import { helpers, readStatus } from "./helper-status";
import { helpersToUpdate, updateHelper, type Helper } from "./helpers";

export function createHelperUpdates(directory: string) {
  let state: HelperUpdates = { status: "idle", checkedAt: null, items: [] };
  let running: Promise<void> | null = null;
  const snapshot = () => structuredClone(state);
  const pending = (name: Helper): HelperUpdate => ({
    name,
    version: null,
    origin: null,
    status: "checking",
    error: null,
  });

  async function read(): Promise<HelperUpdates> {
    if (state.status !== "idle") return snapshot();
    const { selected } = await readStatus(directory);
    const items = helpers.flatMap((name): HelperUpdate[] => {
      const choice = selected[name];
      if (!choice) return [];
      const behind =
        choice.latest &&
        (choice.origin === "system" ||
          choice.version.localeCompare(choice.latest, "en", {
            numeric: true,
          }) < 0);
      return [
        {
          name,
          version: choice.version,
          origin: choice.origin,
          error: behind
            ? `The latest ${name} (${choice.latest}) was not selected.`
            : null,
          status: behind
            ? "error"
            : name === "mpv" && choice.origin === "system"
              ? "system"
              : choice.latest
                ? "current"
                : "compatible",
        },
      ];
    });
    return state.status === "idle" ? { ...snapshot(), items } : snapshot();
  }

  function check(): Promise<HelperUpdates> {
    if (running) return Promise.resolve(snapshot());
    state = {
      ...state,
      status: "checking",
      items: [pending("ffmpeg")],
    };
    running = (async () => {
      const names = await helpersToUpdate(directory);
      state.items = names.map(pending);
      await Promise.all(
        names.map(async (name, index) => {
          state.items[index] = await updateHelper(directory, name);
        })
      );
    })()
      .catch((error: unknown) => {
        state.items = state.items.map((item) =>
          item.status === "checking"
            ? { ...item, status: "error", error: messageOf(error) }
            : item
        );
      })
      .finally(() => {
        state.status = "done";
        state.checkedAt = Date.now();
        running = null;
      });
    return Promise.resolve(snapshot());
  }

  return { read, check, close: () => running ?? Promise.resolve() };
}
