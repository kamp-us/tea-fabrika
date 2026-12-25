/** The known-good control with the withheld change: a new notebook layout with words. It reads what `good.ts` saved. */
import type { Open } from "../../port.ts";
import { make } from "./good.ts";

export const open: Open = make({ layout: 2 });
