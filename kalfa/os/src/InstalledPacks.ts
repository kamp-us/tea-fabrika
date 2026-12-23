import type { Config, Pack } from "./Project.ts";

/** The packs a built kalfa holds. `build-mini.ts` puts them in this module's place, so a checkout holds none. */
export const packs: readonly Pack[] = [];
/** The project's own config program that a built kalfa holds, put here in the same way. */
export const config: Config | undefined = undefined as Config | undefined;
