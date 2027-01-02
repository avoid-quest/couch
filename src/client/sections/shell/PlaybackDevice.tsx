import { lazyPart } from "@avoid.quest/ui";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";

import { LoadBoundary } from "@/components/LoadBoundary";
import { DidntLoad } from "@/components/Problem";
import { fieldsOf } from "@/fields-of";
import { ignore } from "@/ignore";
import { forgetConnection } from "@/session/connection";
import { loadLocalDeviceName } from "@/session/device-id";
import { firstChoice } from "@/session/first-choice";
import { couchApp, type AppMode } from "@/session/native-context";
import type { Credentials } from "@/session/session";

import { StatusLine } from "./StatusLine";

const DeviceForm = lazyPart(() => import("./DeviceForm"));
const Onboarding = lazyPart(() =>
  import("./Onboarding").then((loaded) => ({ default: loaded.Onboarding }))
);

export type Choice = AppMode;
type Device = Choice & {
  pending: boolean;
  error: string | null;
  choose: (
    mode: "local" | "remote",
    address?: string,
    confirm?: boolean
  ) => Promise<boolean>;
  forget: (address: string) => Promise<boolean>;
  completeLocalSetup: () => Promise<void>;
  chooseAgain: () => void;
  isNew: boolean;
};
const Context = createContext<Device | null>(null);
export const message = (reason: unknown) =>
  reason instanceof Error ? reason.message : String(reason);
export const failureOf = ({ error }: Pick<Device, "error">) =>
  error?.startsWith("confirmation-required:") ? null : error;
export const usePlaybackDevice = () => useContext(Context);

export function useFirstRun(credentials: Credentials | null) {
  const device = usePlaybackDevice();
  return (
    !!credentials && device?.mode === "local" && !device.localSetupComplete
  );
}

export function useShellReady(usable = true) {
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The app shows its window once the page can be used.
  useEffect(() => {
    if (usable) void couchApp?.shellReady?.().catch(ignore);
  }, [usable]);
}

const namesKey = "couch.target-names";
export const targetNames = (): Record<string, string> => {
  try {
    return Object.fromEntries(
      Object.entries(
        fieldsOf(JSON.parse(localStorage.getItem(namesKey) || "{}"))
      ).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string"
      )
    );
  } catch {
    return {};
  }
};
function forgetName(address: string) {
  try {
    const names = targetNames();
    delete names[address];
    localStorage.setItem(namesKey, JSON.stringify(names));
  } catch {}
}

let first: ReturnType<typeof firstChoice> | undefined;

export function NativeModeGate({ children }: PropsWithChildren) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [pending, setPending] = useState(!!couchApp);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The app knows which Couch this computer chose, and answers later.
  useEffect(() => {
    if (!couchApp) return;
    let disposed = false;
    void loadLocalDeviceName().catch(ignore);
    void (first ??= firstChoice(couchApp))
      .then((value) => {
        if (disposed) return;
        setChoice(value.choice);
        setIsNew(value.isNew);
      })
      .catch((reason: unknown) => {
        if (!disposed) setError(message(reason));
      })
      .finally(() => {
        if (!disposed) setPending(false);
      });
    return () => {
      disposed = true;
    };
  }, []);
  if (!couchApp) return children;
  const app = couchApp;
  if (!choice)
    return (
      <main className="drag-region bg-background flex min-h-dvh flex-col">
        <LoadBoundary page title="Couch didn't start">
          <Onboarding title="Couch">
            {error ? (
              <DidntLoad
                title="Couch didn't start"
                error={error}
                onRetry={() => location.reload()}
              />
            ) : (
              <StatusLine busy>Loading…</StatusLine>
            )}
          </Onboarding>
        </LoadBoundary>
      </main>
    );
  const attempt = (work: () => Promise<void>) => {
    if (busy.current) return Promise.resolve(false);
    busy.current = true;
    setPending(true);
    setError(null);
    return work()
      .then(
        () => true,
        (reason: unknown) => {
          const text = message(reason);
          setError(text);
          setPending(false);
          if (text.startsWith("confirmation-required:"))
            throw new Error(text, { cause: reason });
          return false;
        }
      )
      .finally(() => {
        busy.current = false;
      });
  };
  const device: Device = {
    ...choice,
    pending,
    error,
    choose: (mode, address, confirm = false) =>
      attempt(async () => {
        const next = await app.choose(mode, address ?? null, confirm);
        if (!next) return;
        setChoice(next);
        setPending(false);
      }),
    forget: (address) =>
      attempt(async () => {
        const next = await app.forget(address);
        forgetName(address);
        forgetConnection(address);
        if (next) setChoice(next);
        setPending(false);
      }),
    completeLocalSetup: async () => setChoice(await app.completeLocalSetup()),
    chooseAgain: () => setChoice({ ...choice, mode: null }),
    isNew,
  };
  return (
    <Context.Provider value={device}>
      {choice.mode ? (
        children
      ) : (
        <main
          className="drag-region bg-background flex min-h-dvh flex-col"
          data-tv-navigation-scope
        >
          <LoadBoundary page title="Couch didn't load">
            <Onboarding title="Where is your Couch?">
              <DeviceForm />
            </Onboarding>
          </LoadBoundary>
        </main>
      )}
    </Context.Provider>
  );
}

export const hostOf = (address: string) =>
  address.replace(/^https?:\/\//iu, "").replace(/\/$/u, "");
export const confirmationText = (reason: string) =>
  reason === "playback,sharing"
    ? "Playback here stops and other devices disconnect."
    : reason === "playback"
      ? "Playback here stops."
      : "Other devices can't reach this Couch until you switch back.";

export function useRememberCouchName(installationName?: string) {
  const device = usePlaybackDevice();
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser's storage keeps the name of each Couch for the next start.
  useEffect(() => {
    if (device?.mode !== "remote" || !device.address || !installationName)
      return;
    const names = targetNames();
    if (names[device.address] === installationName) return;
    try {
      localStorage.setItem(
        namesKey,
        JSON.stringify({ ...names, [device.address]: installationName })
      );
    } catch {}
  }, [device?.mode, device?.address, installationName]);
}
