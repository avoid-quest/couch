import manifest from "../package.json" with { type: "json" };

// Sentry's CLI reports its own usage unless this is set, as `telemetry: false` does for its Vite plugin.
process.env.SENTRY_CLI_NO_TELEMETRY = "1";

// Embed only the public key for the runtime being built. Installed apps have no .env file.
export function sentryDefines(runtime: "desktop" | "core" | "client", environment: string) {
  const channel =
    environment === "production" && /-preview\.\d+$/.test(manifest.version)
      ? "preview"
      : environment;
  return {
    COUCH_SENTRY_DSN: JSON.stringify(
      process.env[`COUCH_SENTRY_${runtime.toUpperCase()}_DSN`] ?? "",
    ),
    COUCH_SENTRY_ENVIRONMENT: JSON.stringify(process.env.SENTRY_ENVIRONMENT || channel),
  };
}

export const uploadSourceMaps = Boolean(process.env.SENTRY_ORG && process.env.SENTRY_AUTH_TOKEN);
