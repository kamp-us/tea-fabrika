// The shared laws of Repository, group no-working-copy, on the in-memory adapter at 100 runs (SharedLaws.test-support.ts).
import { MEMORY, memorySubject } from "./MemorySeed.test-support.ts";
import { part } from "./SharedLaws.test-support.ts";

part("memory", memorySubject, MEMORY, import.meta.filename);
