import { Button } from "@/components/ui/button";
import { TRY_AGAIN } from "@/copy";

/** In place of Couch on a first visit whose connection broke before this device had its id. */
export function StartFailed() {
  return (
    <main
      role="alert"
      className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center"
    >
      <p>Couch couldn't load. Check the connection and try again.</p>
      <Button onClick={() => window.location.reload()}>{TRY_AGAIN}</Button>
    </main>
  );
}
