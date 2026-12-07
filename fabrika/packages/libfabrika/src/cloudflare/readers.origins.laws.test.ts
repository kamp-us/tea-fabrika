// P12, fabrika/. T753 L3 for every origin kind but flag (env and file today), over every entry path.
// The law and its kind list are in readers.test-support.ts; readers.laws.test.ts runs snapshot and flag.
import { corruptions } from "./readers.test-support.ts";

corruptions("origins");
