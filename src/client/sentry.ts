import * as Sentry from "@sentry/react";

import {
  sentryDsn,
  sentryOptions,
  setReportingEnabled,
} from "../shared/sentry";
import { isReportingEnabled, subscribeReporting } from "./error-reporting";
import { logFailure } from "./log";
import { router } from "./router";

function startClientMonitoring() {
  if (!sentryDsn) return;
  Sentry.init({
    ...sentryOptions,
    dsn: sentryDsn,
    transportOptions: { fetchOptions: { referrerPolicy: "no-referrer" } },
    integrations: (defaults) => [
      Sentry.rewriteFramesIntegration({ root: `${location.origin}/` }),
      ...defaults.filter(
        (i) => i.name !== "BrowserSession" && i.name !== "CultureContext"
      ),
      Sentry.tanstackRouterBrowserTracingIntegration(router, {
        traceFetch: false,
        traceXHR: false,
      }),
    ],
    ignoreSpans: [{ op: /^resource\./u }],
    tracePropagationTargets: [],
  });
  Sentry.logger.info("Couch client started");
}

function updateReporting() {
  setReportingEnabled(
    Sentry.getClient(),
    isReportingEnabled(),
    startClientMonitoring
  );
}
subscribeReporting(updateReporting);
updateReporting();

export const reportReactError = Sentry.reactErrorHandler(logFailure);
