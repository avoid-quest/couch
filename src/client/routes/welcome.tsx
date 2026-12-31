import { createFileRoute } from "@tanstack/react-router";
import { WelcomePage } from "../sections/shell/WelcomePage";

// A device's first page once it is paired (PairForm, TvPairing).
export const Route = createFileRoute("/welcome")({ component: WelcomePage });
