// The shared oxfmt settings. A repo's own `oxfmt.config.ts` spreads them and adds the paths only it has, since this
// module names no package and no path (0098). Today's settings, kept as they were in `.oxfmtrc.json`: 2 spaces, 120
// columns and spaces inside braces, with semicolons, trailing commas and sorted imports. Oxfmt also formats Markdown,
// YAML, TOML, HTML and more on its own; only code, JSON and CSS are formatted here, so the rest stay out by name.
import { defineConfig } from "oxfmt";

export default defineConfig({
  useTabs: false,
  tabWidth: 2,
  printWidth: 120,
  bracketSpacing: true,
  trailingComma: "all",
  arrowParens: "always",
  sortPackageJson: false,
  embeddedLanguageFormatting: "off",
  sortImports: {
    partitionByNewline: true,
    newlinesBetween: false,
    ignoreCase: true,
  },
  overrides: [
    {
      // JSON keeps its own settings, as it always did: spaces inside braces, no trailing comma.
      files: ["**/*.json", "**/*.jsonc"],
      options: { bracketSpacing: true, trailingComma: "none" },
    },
  ],
  ignorePatterns: [
    // Inputs a test reads as they are, and the rows an experiment run writes.
    "**/fixtures/**",
    "**/experiments/results/**",
    // Every format but code, JSON and CSS.
    "**/*.md",
    "**/*.mdx",
    "**/*.yaml",
    "**/*.yml",
    "**/*.toml",
    "**/*.html",
    "**/*.vue",
    "**/*.svelte",
    "**/*.astro",
    "**/*.scss",
    "**/*.less",
    "**/*.hbs",
    "**/*.handlebars",
    "**/*.json5",
  ],
});
