// Runs the probe's own tests with one change in `lib.ts`, made in memory. MUTANT names it. No file is changed: the tests' own writes are cut too.
import { mergeConfig } from "vitest/config";

import base from "../../../vitest.config.ts";
import { mutants } from "./mutants.ts";

const name = process.env["MUTANT"] ?? "";
export default mergeConfig(base, {
  // The shared settings keep transformed files on disk, by a key that does not know the change. Off here, or every change reads as green.
  test: { experimental: { fsModuleCache: false } },
  plugins: [{
    name: "mutant",
    enforce: "pre",
    transform(code: string, id: string) {
      if (id.endsWith("setup-probe-a/lib.ts")) {
        const change = mutants[name];
        if (change === undefined) return undefined;
        const [from, to] = change;
        if (code.split(from).length !== 2) throw new Error("the change does not fit once: " + name);
        return code.replace(from, () => to);
      }
      if (/setup-probe-a\/\w+\.test\.ts$/u.test(id)) return code.replaceAll("writeFileSync(", "((..._: unknown[]) => undefined)(");
      return undefined;
    },
  }],
});
