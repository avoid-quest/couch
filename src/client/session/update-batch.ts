import { oneOf } from "../../shared/one-of";
import { isUpdateVersion, type UpdateState } from "../../shared/updates";
import { errorText } from "../error-text";
import { fieldsOf } from "../fields-of";

const itemStatuses = ["waiting", "installing", "updated", "failed"] as const;
const helperStatuses = [
  "waiting",
  "checking",
  "updated",
  "skipped",
  "failed",
] as const;
export type UpdateBatch = {
  items: Array<{
    id: string;
    name: string;
    version: string;
    status: (typeof itemStatuses)[number];
    error?: string;
    startedAt?: number;
  }>;
  helperError?: string;
  helpers: (typeof helperStatuses)[number];
  helperStartedAt?: number;
  helperCheckedAt?: number | null;
  createdAt: number;
  interrupt?: boolean;
};

export const batchLifetime = 30 * 60 * 1_000;
export const restartTimeout = 5 * 60 * 1_000;
const rank = (id: string) => (id === "app" ? 2 : id === "host" ? 1 : 0);

export function createUpdateBatch(
  targets: Array<{ id: string; name: string; state?: UpdateState }>,
  ids: string[],
  helpers: boolean,
  interrupt = false,
  now = Date.now()
): UpdateBatch {
  const selected = new Set(ids);
  for (const id of selected) {
    const target = targets.find((target) => target.id === id);
    if (
      !target?.state ||
      target.state.status !== "ready" ||
      !target.state.available
    )
      throw new Error(
        `${target?.name ?? "The selected app"} isn't ready to update. Check for updates again.`
      );
  }
  return {
    createdAt: now,
    interrupt,
    helpers: helpers ? "waiting" : "updated",
    items: targets
      .flatMap(({ id, name, state }): UpdateBatch["items"] =>
        selected.delete(id) && state?.status === "ready" && state.available
          ? [{ id, name, version: state.available, status: "waiting" }]
          : []
      )
      .toSorted((a, b) => rank(a.id) - rank(b.id)),
  };
}

export const updateBatchKey = (
  origin: string,
  installation: string,
  viewer: string
) => `couch.update-batch:${JSON.stringify([origin, installation, viewer])}`;
const helpersFinished = (batch: UpdateBatch) =>
  batch.helpers === "updated" || batch.helpers === "skipped";
export const batchActive = (batch: UpdateBatch | null) =>
  !!batch &&
  batch.helpers !== "failed" &&
  !batch.items.some((item) => item.status === "failed") &&
  (!helpersFinished(batch) ||
    batch.items.some(
      (item) => item.status === "waiting" || item.status === "installing"
    ));

type BatchItem = UpdateBatch["items"][number];
const isItemStatus = oneOf(itemStatuses);
const isHelperStatus = oneOf(helperStatuses);
const isMissingOr = (type: string, value: unknown) =>
  value === undefined || typeof value === type;
const isMissingOrTime = (value: unknown) =>
  value === undefined || Number.isFinite(value);

function isBatchItem(value: unknown): value is BatchItem {
  const { id, name, version, status, error, startedAt } = fieldsOf(value);
  return (
    typeof id === "string" &&
    id.length > 0 &&
    id.length <= 100 &&
    typeof name === "string" &&
    name.length <= 200 &&
    isUpdateVersion(version) &&
    isItemStatus(status) &&
    isMissingOr("string", error) &&
    isMissingOrTime(startedAt) &&
    (status !== "installing" || startedAt !== undefined)
  );
}

function isUpdateBatch(value: unknown): value is UpdateBatch {
  const batch = fieldsOf(value);
  return (
    Number.isFinite(batch.createdAt) &&
    isHelperStatus(batch.helpers) &&
    isMissingOr("boolean", batch.interrupt) &&
    isMissingOr("string", batch.helperError) &&
    isMissingOrTime(batch.helperStartedAt) &&
    (batch.helperCheckedAt === null ||
      isMissingOrTime(batch.helperCheckedAt)) &&
    (batch.helpers !== "checking" || batch.helperStartedAt !== undefined) &&
    Array.isArray(batch.items) &&
    batch.items.length <= 128 &&
    batch.items.every(isBatchItem)
  );
}

export function restoreUpdateBatch(
  text: string | null,
  now = Date.now()
): UpdateBatch | null {
  try {
    const batch: unknown = JSON.parse(text ?? "null");
    if (!isUpdateBatch(batch) || batch.createdAt > now) return null;
    const ids = batch.items.map((item) => item.id);
    const ranks = ids.map(rank);
    if (
      new Set(ids).size < ids.length ||
      ranks.some((own, index) => own < (ranks[index - 1] ?? 0)) ||
      (now - batch.createdAt > batchLifetime && batchActive(batch))
    )
      return null;
    return batch;
  } catch {
    return null;
  }
}

export function saveUpdateBatch(
  storage: Pick<Storage, "setItem" | "getItem">,
  key: string,
  batch: UpdateBatch
) {
  try {
    const text = JSON.stringify(batch);
    storage.setItem(key, text);
    if (storage.getItem(key) !== text)
      throw new Error("This browser didn't keep the update.");
  } catch {
    throw new Error(
      "This browser can't keep track of the update. Allow this page to store data first."
    );
  }
}

type BatchActions = {
  save(batch: UpdateBatch): void;
  changed(batch: UpdateBatch): void;
  helpers(resume: boolean, startedAt: number): Promise<void>;
  install(item: BatchItem, interrupt: boolean): Promise<void>;
  confirm(item: BatchItem): Promise<void>;
  signal: AbortSignal;
  now?: () => number;
};

export async function runUpdateBatch(
  initial: UpdateBatch,
  actions: BatchActions
) {
  let batch = initial;
  let active: string | undefined;
  const now = actions.now ?? Date.now;
  const save = (next: UpdateBatch) => {
    actions.signal.throwIfAborted();
    actions.save(next);
    batch = next;
    actions.changed(batch);
  };
  const itemState = (id: string, patch: Partial<BatchItem>) => ({
    ...batch,
    items: batch.items.map((item) =>
      item.id === id ? { ...item, ...patch } : item
    ),
  });
  const fresh = () => {
    if (now() - batch.createdAt > batchLifetime)
      throw new Error(
        "The update took too long. Look at the apps that are left, then try again."
      );
  };
  if (!batchActive(batch)) return;
  try {
    if (!helpersFinished(batch)) {
      fresh();
      const resume = batch.helpers === "checking";
      const helperStartedAt = batch.helperStartedAt ?? now();
      save({ ...batch, helpers: "checking", helperStartedAt });
      await actions.helpers(resume, helperStartedAt);
      save({ ...batch, helpers: "updated", helperError: undefined });
    }
    for (const planned of batch.items) {
      if (planned.status === "updated") continue;
      if (planned.status === "failed") return;
      active = planned.id;
      let item = planned;
      if (item.status === "waiting") {
        fresh();
        item = {
          ...item,
          status: "installing",
          startedAt: now(),
          error: undefined,
        };
        save(itemState(item.id, item));
        // oxlint-disable-next-line no-await-in-loop -- One app after another: each has to be back before the next one goes.
        await actions.install(item, batch.interrupt === true);
      }
      actions.signal.throwIfAborted();
      // oxlint-disable-next-line no-await-in-loop -- One app after another: each has to be back before the next one goes.
      await actions.confirm(item);
      save(itemState(planned.id, { status: "updated", error: undefined }));
    }
  } catch (error) {
    if (actions.signal.aborted) return;
    const failed = active
      ? itemState(active, { status: "failed", error: errorText(error) })
      : { ...batch, helpers: "failed" as const, helperError: errorText(error) };
    try {
      actions.save(failed);
    } catch {}
    actions.changed(failed);
    return error;
  }
}
