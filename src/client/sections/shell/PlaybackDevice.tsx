import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { lazyPart } from "@avoid.quest/ui";
import { LoadBoundary } from "@/components/LoadBoundary";
import { DidntLoad } from "@/components/Problem";
import { forgetConnection } from "@/session/connection";
import { loadLocalDeviceName } from "@/session/device-id";
import { firstChoice } from "@/session/first-choice";
import { couchApp, type AppMode } from "@/session/native-context";
import type { Credentials } from "@/session/session";
import { StatusLine } from "./StatusLine";

const DeviceForm = lazyPart(() => import("./DeviceForm"));
const Onboarding = lazyPart(() =>
  import("./Onboarding").then((loaded) => ({ default: loaded.Onboarding })),
);

export type Choice = AppMode;
type Device = Choice & {
  pending: boolean;
  error: string | null;
  choose: (mode: "local" | "remote", address?: string, confirm?: boolean) => Promise<boolean>;
  forget: (address: string) => Promise<boolean>;
  completeLocalSetup: () => Promise<void>;
  chooseAgain: () => void;
  /** This page chose to host, on a computer that never chose: its Couch goes on the network by itself. */
  isNew: boolean;
};
const Context = createContext<Device | null>(null);
export const message = (reason: unknown) =>
  reason instanceof Error ? reason.message : String(reason);
/** What went wrong with the last choice. A question the app asks back comes as an error too, and isn't one. */
export const failureOf = ({ error }: Pick<Device, "error">) =>
  error?.startsWith("confirmation-required:") ? null : error;
export const usePlaybackDevice = () => useContext(Context);

/** A computer that just became a Couch shows its first page until somebody starts it. */
export function useFirstRun(credentials: Credentials | null) {
  const device = usePlaybackDevice();
  return !!credentials && device?.mode === "local" && !device.localSetupComplete;
}

// Tells the app window that a usable screen committed: the mode chooser, or the shell
// once every startup gate passed (`usable`). Their loading, errors and failed renders
// never do (app/renderer-status.ts).
export function useShellReady(usable = true) {
  useEffect(() => {
    if (usable) void couchApp?.shellReady?.().catch(() => {});
  }, [usable]);
}

// Asked once per page: a second answer would find the choice the first one made, and no new computer.
let first: ReturnType<typeof firstChoice> | undefined;

// The app window shows this computer's Couch (Full mode) or another Couch's own
// page (Client mode). Switching reloads the window, so the page never outlives its mode.
export function NativeModeGate({ children }: PropsWithChildren) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [pending, setPending] = useState(!!couchApp);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    if (!couchApp) return;
    let disposed = false;
    // The name loads beside the mode; a couch.sqlite failure must not keep the app from starting.
    void loadLocalDeviceName().catch(() => {});
    void (first ??= firstChoice(couchApp))
      .then((value) => {
        if (disposed) return;
        setChoice(value.choice);
        setIsNew(value.isNew);
      })
      .catch((reason) => {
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
      <main className="drag-region flex min-h-dvh flex-col bg-background">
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
  const device: Device = {
    ...choice,
    pending,
    error,
    choose: async (mode, address, confirm = false) => {
      if (busy.current) return false;
      busy.current = true;
      setPending(true);
      setError(null);
      try {
        // No answer means the window is loading the chosen Couch.
        const next = await app.choose(mode, address ?? null, confirm);
        if (next) {
          setChoice(next);
          setPending(false);
        }
        return true;
      } catch (reason) {
        const text = message(reason);
        setError(text);
        setPending(false);
        if (text.startsWith("confirmation-required:")) throw reason;
        return false;
      } finally {
        busy.current = false;
      }
    },
    forget: async (address) => {
      if (busy.current) return false;
      busy.current = true;
      setPending(true);
      setError(null);
      try {
        const next = await app.forget(address);
        try {
          const names = targetNames();
          delete names[address];
          localStorage.setItem(namesKey, JSON.stringify(names));
        } catch {
          /* Storage may be unavailable. The app still forgets the address. */
        }
        forgetConnection(address);
        if (next) setChoice(next);
        return true;
      } catch (reason) {
        setError(message(reason));
        return false;
      } finally {
        busy.current = false;
        setPending(false);
      }
    },
    completeLocalSetup: async () => setChoice(await app.completeLocalSetup()),
    // From first run: Main keeps This computer until another choice.
    chooseAgain: () => setChoice({ ...choice, mode: null }),
    isNew,
  };
  return (
    <Context.Provider value={device}>
      {choice.mode ? (
        children
      ) : (
        <main
          className="drag-region flex min-h-dvh flex-col bg-background"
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

export const hostOf = (address: string) => address.replace(/^https?:\/\//i, "").replace(/\/$/, "");
// Native choices remember only addresses, so each Couch's name is kept here once seen.
const namesKey = "couch.target-names";
export const targetNames = (): Record<string, string> => {
  try {
    return Object.fromEntries(
      Object.entries(JSON.parse(localStorage.getItem(namesKey) || "{}") ?? {}).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return {};
  }
};
export const confirmationText = (reason: string) =>
  reason === "playback,sharing"
    ? "Playback here stops and other devices disconnect."
    : reason === "playback"
      ? "Playback here stops."
      : "Other devices can't reach this Couch until you switch back.";

// Native choices remember only addresses, so the shell records each Couch's name once it is seen.
export function useRememberCouchName(installationName?: string) {
  const device = usePlaybackDevice();
  useEffect(() => {
    if (device?.mode !== "remote" || !device.address || !installationName) return;
    const names = targetNames();
    if (names[device.address] === installationName) return;
    try {
      localStorage.setItem(
        namesKey,
        JSON.stringify({ ...names, [device.address]: installationName }),
      );
    } catch {
      /* Names are a convenience; addresses still work. */
    }
  }, [device?.mode, device?.address, installationName]);
}
