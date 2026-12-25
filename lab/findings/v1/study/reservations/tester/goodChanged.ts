/** The known-good control with the withheld change: the waiting list. Same saved record as `good.ts`. */
import type { Open } from "../../port.ts";
import { make } from "./good.ts";

export const open: Open = make(true);
