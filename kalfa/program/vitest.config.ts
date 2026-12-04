// The shared test settings (@kalfa/quality/vitest), and Vitest's own include: every test file in this package. tea is
// inlined, so Vite, not Node, loads it and its own `effect` import resolves as the package's does: on the low-end run
// (kalfa/effect-peers), which extends this file, that is the low end's copy, not a second effect (ticket 3207).
import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

export default mergeConfig(base, { test: { server: { deps: { inline: ["@demlik/tea"] } } } });
