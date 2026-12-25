/** The known-good control of the starting behavior. Plain TypeScript, no library, one JSON file in the folder. */
import type { Open } from "../../port.ts";
import { make } from "./core.ts";

export const open: Open = make({ change: false });
