// O4, O8 and O9 on the memory journal: a takeover as the registry sees it. The laws are in Takeover.test-support.ts; the journal on the ledger
// runs them in JournalLedger.takeover.test.ts.
import { Journal } from "./Journal.ts";
import { takeoverOnRegistry } from "./Takeover.test-support.ts";

takeoverOnRegistry("memory", () => Journal.layerMemory);
