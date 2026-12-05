/**
 * The root entry point of `@kalfa/ledger`: the shapes every user of the Ledger types against.
 *
 * **Details**
 *
 * It gives the ids, the entries, the settings, the errors, the Ledger service and the `RemoteLedger` (the Ledger without the transaction), each under its own
 * name, `followByWaiting`, which a provider written outside the package follows with, and the stamps' and the admissions' modules. The memory ledger is
 * `@kalfa/ledger/memory`. The laws every provider passes live in the package's own tests.
 */
export * from "./Entry.ts";

export * from "./EntryId.ts";

export * from "./Errors.ts";

export * from "./Ledger.ts";

export { followByWaiting } from "./internal/follow.ts";

export * from "./Settings.ts";

export * as LedgerMiddleware from "./LedgerMiddleware.ts";

export * as LedgerAdmission from "./LedgerAdmission.ts";
