// P12, next/. T753 L3 for the env and file origin kinds, over every entry path. The law is in
// readers.test-support.ts; readers.laws.test.ts runs it for the snapshot and flag kinds.
import { corruptions } from "./readers.test-support.ts";

corruptions(["env", "file"]);
