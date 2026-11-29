// depth.config.ts: the root test config with the property laws capped to `MUTATE_RUNS` cases (ticket 1306). Today's
// lead tooling. The box's plain baseline run names it with `--config` when a depth is set; depth.ts says why.
import { defineConfig } from "vitest/config";
import root from "../../../../vitest.config.ts";
import { depth, depthConfig } from "./depth.ts";

// The root's shared test settings, without its projects: one flat run.
const { projects: _projects, ...shared } = root.test ?? {};

export default defineConfig({ test: { ...shared, ...depthConfig(depth) } });
