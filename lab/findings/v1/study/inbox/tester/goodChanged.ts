/** The known-good build inbox with the withheld change. It opens a folder that `good.ts` saved. See `core.ts`. */
import { make } from "./core.ts";

export const open = make({ changed: true });
