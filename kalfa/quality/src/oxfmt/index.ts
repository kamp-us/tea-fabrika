// The shared oxfmt settings. A repo's own `oxfmt.config.ts` spreads them and adds the paths only it has, since this
// module names no package and no path (0098). Oxfmt on its own defaults (spec 3649): 100 columns, 2 spaces, semicolons,
// trailing commas, LF and sorted package.json, with Markdown, YAML, TOML and CSS formatted too. Added: sorted imports,
// and what to skip by convention, never by a package's path.
import { defineConfig } from "oxfmt";

export default defineConfig({
  sortImports: true,
  ignorePatterns: [
    // Vendored code, kept as its authors wrote it.
    "**/vendor/**",
    // Inputs a test reads as they are.
    "**/fixtures/**",
    // Field rows: what an experiment run or a tool writes, such as code-graph's ledgers.
    "**/experiments/results/**",
    "*-ledger.json",
  ],
});
