import { DidntLoad } from "@/components/Problem";

/** In place of Couch on a first visit whose connection broke before this device had its id. */
export function StartFailed() {
  return (
    <main className="grid min-h-dvh place-content-center p-6">
      <DidntLoad
        page
        title="Couch didn't load"
        error="Check that you're on the same Wi-Fi."
        onRetry={() => window.location.reload()}
      />
    </main>
  );
}
