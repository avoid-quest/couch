import { dirname } from "node:path";

import { plugin } from "bun";

plugin({
  name: "addresses as Vite gives them",
  setup(build) {
    build.onResolve(
      { filter: /\?(?:worker&)?url$/u },
      ({ path, importer }) => ({
        path: Bun.resolveSync(path.replace(/\?.*$/u, ""), dirname(importer)),
        namespace: "address",
      })
    );
    build.onLoad({ filter: /./u, namespace: "address" }, ({ path }) => ({
      contents: `export default ${JSON.stringify(path)}`,
      loader: "js",
    }));
  },
});
