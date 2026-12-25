/** The known-good control with the withheld change made. It opens what `good.ts` saved. */
import type { Open } from "../../port.ts";
import { make } from "./core.ts";

export const open: Open = make({ change: true });
