// The probe's own Vitest settings. The product's test runs never read this folder: its files end in `.laws.ts`, not `.test.ts`.
import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

export default mergeConfig(base, {
  test: {
    root: import.meta.dirname,
    include: ["**/*.laws.ts"],
    changed: false,
    reporters: ["default"],
    server: { deps: { inline: ["@demlik/tea"] } },
  },
});
