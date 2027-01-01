import { createFileRoute } from "@tanstack/react-router";

import { TvAndSoundPage } from "../../../sections/settings/CouchPages";

export const Route = createFileRoute("/settings/couch/tv")({
  component: TvAndSoundPage,
});
