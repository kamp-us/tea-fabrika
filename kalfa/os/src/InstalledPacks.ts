import type { Pack } from "./Project.ts";

/** The packs a built kalfa holds. `build-mini.ts` puts them in this module's place, so a checkout holds none. */
export const packs: readonly Pack[] = [];
