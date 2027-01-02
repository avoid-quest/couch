import * as Sentry from "@sentry/electron/main";
import { app } from "electron";

import {
  sentryDsn,
  sentryOptions,
  setReportingEnabled,
} from "../src/shared/sentry";
import { reportAppErrors } from "./diagnostics";

reportAppErrors((component, message) =>
  Sentry.captureMessage(message, { level: "error", tags: { component } })
);

export const flushReports = () => Sentry.flush(2000);

function startDesktopMonitoring() {
  const dsn = process.env.COUCH_SENTRY_DESKTOP_DSN ?? sentryDsn;
  if (!dsn) return;
  const features = app.commandLine.getSwitchValue("enable-features");
  Sentry.init({
    ...sentryOptions,
    dsn,
    transport: Sentry.makeElectronTransport,
    ipcMode: Sentry.IPCMode.Classic,
    integrations: (defaults) => [
      ...defaults.filter(
        (i) =>
          ![
            "PreloadInjection",
            "ElectronNet",
            "NodeFetch",
            "SentryMinidump",
            "AdditionalContext",
            "GpuContext",
            "MainProcessSession",
          ].includes(i.name)
      ),
      Sentry.nodeContextIntegration({
        device: false,
        culture: false,
        cloudResource: false,
      }),
      Sentry.dedupeIntegration(),
    ],
  });
  if (features)
    app.commandLine.appendSwitch(
      "enable-features",
      `${features},${app.commandLine.getSwitchValue("enable-features")}`
    );
  if (app.isReady()) return;
  const startup = Sentry.startInactiveSpan({
    name: "Couch desktop ready",
    op: "app.start",
  });
  app.once("ready", () => {
    startup.end();
    Sentry.logger.info("Couch desktop ready");
  });
}

export function setDesktopReporting(enabled: boolean) {
  setReportingEnabled(Sentry.getClient(), enabled, startDesktopMonitoring);
}
