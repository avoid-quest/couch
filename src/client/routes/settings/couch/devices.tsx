import { createFileRoute } from "@tanstack/react-router";

import { DevicesPage } from "../../../sections/settings/CouchPages";

function DevicesRoute() {
  const { pair } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <DevicesPage
      pairing={pair === true}
      onPairingShown={() => void navigate({ search: {}, replace: true })}
    />
  );
}

export const Route = createFileRoute("/settings/couch/devices")({
  validateSearch: (search): { pair?: true } =>
    search.pair === true ? { pair: true } : {},
  component: DevicesRoute,
});
