// The low-end run (src/Run.ts): this folder's own tests and the publish-bound kalfa packages' unit tests on this
// folder's effect. It passes with no tests only where the shared base runs the changed tests alone (a turbo run below
// full depth), as every package's run does. Turbo runs it as one task per project (turbo.json): `test` runs this
// folder's own, and each `low-end:<package>` script one package's, so a change reruns only the packages it reaches.
import { base } from "@kalfa/quality/vitest";
import { defineConfig, mergeConfig } from "vitest/config";

import { listed, manifest, run } from "./src/Run.ts";

export default mergeConfig(base, defineConfig({ test: run(listed(manifest())) }));
