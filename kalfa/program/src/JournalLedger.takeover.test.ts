// O4, O8 and O9 on the journal on the ledger over a memory ledger: a takeover as the registry sees it. The laws are in Takeover.test-support.ts.
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Layer } from "effect";

import * as JournalLedger from "./JournalLedger.ts";
import { takeoverOnRegistry } from "./Takeover.test-support.ts";

takeoverOnRegistry("ledger", () => JournalLedger.layer().pipe(Layer.provide(MemoryLedger.layer())));
