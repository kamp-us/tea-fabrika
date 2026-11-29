/**
 * The root entry point of `@kalfa/ledger`: the shapes every user of the Ledger types against.
 *
 * **Details**
 *
 * It gives the ids, the entries, the settings, the errors, the Ledger service and the RemoteLedger, which is the Ledger without a transaction, each under its own name. The memory ledger is
 * `@kalfa/ledger/memory` and the laws every provider passes are `@kalfa/ledger/test`.
 */
export * from "./Entry.ts";

export * from "./EntryId.ts";

export * from "./Errors.ts";

export * from "./Ledger.ts";

export * from "./Settings.ts";
