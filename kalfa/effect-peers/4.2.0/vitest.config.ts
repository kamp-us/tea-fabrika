// The low-end run (src/Run.ts): this folder's own tests and the publish-bound kalfa packages' unit tests on this
// folder's effect. It never passes with no tests.
import { base } from "@kalfa/quality/vitest";
import { defineConfig, mergeConfig } from "vitest/config";
import { listed, manifest, run } from "./src/Run.ts";

export default mergeConfig(base, defineConfig({ test: run(listed(manifest())) }));
