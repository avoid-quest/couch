import { createFileRoute } from "@tanstack/react-router";

import { WelcomePage } from "../sections/shell/WelcomePage";

export const Route = createFileRoute("/welcome")({ component: WelcomePage });
