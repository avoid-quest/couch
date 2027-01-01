import { createFileRoute } from "@tanstack/react-router";

import { ApproveTv } from "../../sections/shell/ApproveTv";

export const Route = createFileRoute("/pair/tv")({ component: ApproveTv });
